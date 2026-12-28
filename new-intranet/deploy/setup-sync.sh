#!/usr/bin/env bash
# Cloud Shell에서 실행: 예전 인트라넷 DB에서 "바뀐 것만" 15분마다 새 Cloud SQL에 반영하는 자동 가져오기를 만든다.
# 새 인트라넷에서 입력한 자료와 구버전(cafe24) 자료는 지우지 않는다(scripts/syncMerge.ts).
# AWS 설정(RDS·보안 그룹·DB 계정)은 바꾸지 않는다. EC2에는 cron 하나만 설치한다(붙여넣기 한 번).
#   bash deploy/setup-sync.sh <PROJECT_ID>              # 처음 만들기·다시 만들기
#   bash deploy/setup-sync.sh <PROJECT_ID> --job-only   # 작업만 지금 웹과 같은 버전으로 다시 올리기(EC2는 그대로)
#   bash deploy/setup-sync.sh <PROJECT_ID> --role-only  # 작업 계정 권한만 좁히기(예전 Cloud SQL 관리자 권한을 뗌, EC2는 그대로)
# 먼저 setup-gcp.sh로 DB와 서비스가 만들어져 있어야 한다. 여러 번 돌려도 된다. 업로드 토큰은 처음 한 번만 만들고 그대로 쓰므로
# 다시 돌려도 EC2는 그대로 둔다(토큰을 바꿀 때만 ROTATE_TOKEN=1 bash deploy/setup-sync.sh <PROJECT_ID>, 그때는 EC2 명령도 다시 붙여 넣는다). 끄기: bash deploy/stop-sync.sh <PROJECT_ID>, 넘어가는 날: bash deploy/cutover.sh <PROJECT_ID>
#
# 흐름: EC2 cron(매 0·15·30·45분) 덤프 → 바뀐 경우만 받는 곳(Cloud Run 서비스 plant8-intranet-sync-upload)에 토큰으로 업로드
#       → 받는 곳이 버킷 sync/에 새 파일로 저장(이 조직은 서비스 계정 키·HMAC 키 생성을 막아 두어 EC2에 키를 줄 수 없음)
#       → Cloud Scheduler(매 5·20·35·50분) → Cloud Run 작업 plant8-intranet-sync가 받기·지문 대조·바뀐 것만 반영
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# 지역·이름·작업 배포 옵션은 deploy/config.env·deploy/common.sh 한 곳
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
# 계정·비밀 이름(EC2_SA·SIGN_SA·JOB_SA·SECRET_*)도 common.sh 가 config.env 에서 읽는다
HERE="$(cd "$(dirname "$0")" && pwd)"
ME="$(gcloud config get-value account 2>/dev/null)"
step() { echo; echo "■ $*"; }

gcloud config set project "$PROJECT_ID" >/dev/null
gexists gcloud sql instances describe "$INSTANCE" || { echo "Cloud SQL($INSTANCE)이 없습니다. 먼저 setup-gcp.sh를 실행하세요."; exit 1; }

# 가져오기 작업 계정 권한: 작업 계정이 Cloud SQL API로 하는 일은 덤프 가져오기·전환 전 백업·그 진행 확인뿐이다. 관리자 역할(인스턴스 삭제까지 가능) 대신
# 이 네 권한만 담은 전용 역할을 준다. cloudsql.editor에는 가져오기 권한이 없어 쓸 수 없다.
# 접속(소켓)은 cloudsql.client로 한다. 되돌리기: 아래 remove 대신 add-iam-policy-binding ... --role=roles/cloudsql.admin
JOB_PERMS=cloudsql.instances.get,cloudsql.instances.import,cloudsql.backupRuns.create,cloudsql.backupRuns.get
job_role() {
  if gexists gcloud iam roles describe "$JOB_ROLE" --project="$PROJECT_ID"; then
    gcloud iam roles update "$JOB_ROLE" --project="$PROJECT_ID" --permissions="$JOB_PERMS" --stage=GA --quiet >/dev/null
  else
    gcloud iam roles create "$JOB_ROLE" --project="$PROJECT_ID" --title="새 인트라넷 가져오기 작업(Cloud SQL 가져오기·백업만)" \
      --permissions="$JOB_PERMS" --stage=GA >/dev/null
  fi
  for ROLE in "projects/${PROJECT_ID}/roles/${JOB_ROLE}" roles/cloudsql.client; do
    retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$JOB_SA" --role="$ROLE" --condition=None >/dev/null
  done
  # 예전에 준 관리자 역할은 새 역할이 퍼진 뒤에 뗀다(없으면 넘어감). 바로 떼면 그 사이 도는 회차가 권한 없음으로 실패할 수 있다
  if gcloud projects get-iam-policy "$PROJECT_ID" --flatten="bindings[].members" --filter="bindings.role=roles/cloudsql.admin AND bindings.members=serviceAccount:$JOB_SA" --format="value(bindings.role)" 2>/dev/null | grep -q .; then
    echo "  새 권한이 퍼지도록 2분 기다린 뒤 예전 관리자 권한을 뗍니다"; sleep 120
  fi
  gcloud projects remove-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$JOB_SA" --role=roles/cloudsql.admin --all >/dev/null 2>&1 || true
  # 떼지 못했으면(권한 부족 등) 완료라고 하지 않는다
  local LEFT_ADMIN
  if ! LEFT_ADMIN="$(gcloud projects get-iam-policy "$PROJECT_ID" --flatten="bindings[].members" --filter="bindings.role=roles/cloudsql.admin AND bindings.members=serviceAccount:$JOB_SA" --format="value(bindings.role)")"; then
    echo "권한 목록을 읽지 못해 예전 관리자 권한을 뗐는지 확인하지 못했습니다. 프로젝트 소유자 계정으로 다시 실행해 주세요."; exit 1
  fi
  if [ -n "$LEFT_ADMIN" ]; then
    echo "예전 관리자 권한(roles/cloudsql.admin)을 떼지 못했습니다. 프로젝트 소유자 계정으로 다시 실행해 주세요."; exit 1
  fi
}
# 첫 변경 전부터 끝까지 운영 잠금을 쥔다: 작업 권한·작업이 읽는 비밀 판·15분 실행 상태를 비밀 바꾸기·되살리기·자동 배포가 동시에 바꾸지 않게
trap lock_drop EXIT
lock_take setup || exit 1

if [ "${2:-}" = "--role-only" ]; then
  gexists gcloud iam service-accounts describe "$JOB_SA" || { echo "작업 계정이 아직 없습니다. --role-only 없이 먼저 실행하세요."; exit 1; }
  step "가져오기 작업 계정 권한 좁히기"
  job_role
  echo; echo "완료: 다음 회차(매시 5·20·35·50분) 기록이 「확인」으로 남는지 화면(시스템 설정 > 자료 가져오기·전환)에서 확인하세요."
  exit 0
fi

# 작업만 다시 올리기. 따로 빌드하지 않고 지금 웹과 같은 이미지로 올린다: 웹·작업·받는 곳은 한 벌이라 다른 코드로 올리면 다음 배포가 도로 맞춘다. 토큰·EC2 설치는 건드리지 않아 EC2에 다시 붙여 넣을 것이 없다
if [ "${2:-}" = "--job-only" ]; then
  gexists gcloud run jobs describe "$JOB" --region="$REGION" || { echo "작업($JOB)이 아직 없습니다. --job-only 없이 먼저 실행하세요."; exit 1; }
  step "동기화 작업만 웹과 같은 버전으로 다시 올리기"
  use_web_build
  set_lifecycle || echo "  (버킷 보관 기간은 바꾸지 못했습니다. 작업 배포는 계속합니다)"
  deploy_job --image="$WEB_IMAGE"
  follow_web
  echo; echo "완료: 다음 회차(매시 5·20·35·50분)부터 지금 웹과 같은 코드로 돕니다."
  exit 0
fi

step "1/6 API·버킷 보관 기간(폴더마다 며칠 뒤 지울지는 deploy/bucket-folders.json)"
gcloud services enable cloudscheduler.googleapis.com run.googleapis.com iam.googleapis.com iamcredentials.googleapis.com >/dev/null
set_lifecycle

step "2/6 받는 곳 계정: 버킷의 sync/ 아래에 새 파일 만들기만 가능(읽기·덮어쓰기·삭제 불가) + 업로드 토큰"
sa_make "$EC2_SA" "$EC2_SA_NAME" "옛 EC2 주기 덤프 받는 곳(sync/ 쓰기 전용)"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$EC2_SA" --role=roles/storage.objectCreator \
  --condition="expression=resource.name.startsWith(\"projects/_/buckets/${BUCKET_NAME}/objects/sync/\"),title=sync-only" >/dev/null
# 토큰은 처음 한 번만 만들고, 다시 돌릴 때는 지금 쓰는 것을 그대로 쓴다(EC2에 붙여 둔 토큰과 같아야 올리기가 된다).
# 토큰을 바꿀 때만 ROTATE_TOKEN=1 을 붙여 돌리고, 그때는 끝에 나오는 EC2 명령을 다시 붙여 넣는다
# 있는지는 gexists 로 본다: 조회가 잠깐 실패했을 때 「없음」으로 보고 새 토큰을 만들면 EC2 올리기가 멈춘다
TOKEN_EXISTS=0
gexists gcloud secrets describe "$SECRET_UPLOAD_TOKEN" && TOKEN_EXISTS=1
# 새 토큰을 EC2 에 아직 안 붙였다는 표시는 비밀의 꼬리표(ec2-paste)에 남긴다: 도중에 끊기고 그냥 다시 돌려도 붙여 넣으라고 안내하게.
# pending = 새 토큰을 만들었고 받는 곳은 아직 옛 토큰, 숫자 = 받는 곳이 새 토큰을 받기 시작한 때(초). 그 뒤 올라온 것이 있으면 붙인 것이다
PASTE=""
[ "$TOKEN_EXISTS" = 0 ] || PASTE="$(gcloud secrets describe "$SECRET_UPLOAD_TOKEN" --format='value(labels.ec2-paste)')"
pasted() {
  local up; up="$(gcloud storage ls "$BUCKET/sync/*.fp.txt" 2>/dev/null)" || return 1   # 못 보면 붙였다고 넘겨짚지 않는다(다시 붙여 넣어도 해가 없다)
  [[ "$(sed 's#.*/##' <<<"$up" | sort | tail -n 1)" > "$(date -u -d "@$1" +%Y%m%dT%H%M%SZ).fp.txt" ]]
}
if [ "$TOKEN_EXISTS" = 1 ] && [ "${ROTATE_TOKEN:-0}" != 1 ]; then
  if [[ "$PASTE" =~ ^[0-9]+$ ]] && pasted "$PASTE"; then
    gcloud secrets update "$SECRET_UPLOAD_TOKEN" --remove-labels=ec2-paste >/dev/null; PASTE=""
  fi
  if [ -z "$PASTE" ]; then echo "  업로드 토큰: 지금 쓰는 것을 그대로 씀(EC2 다시 붙여 넣을 필요 없음)"
  else echo "  업로드 토큰: 앞서 만든 새것을 그대로 씀. 그 뒤 예전 서버에서 올라온 것이 없어, 끝에 나오는 EC2 명령을 꼭 다시 붙여 넣어야 합니다"; fi
else
  PASTE=pending
  # 표시를 새 토큰보다 먼저 적는다(바로 뒤에 끊겨도 알 수 있게)
  if [ "$TOKEN_EXISTS" = 1 ]; then
    gcloud secrets update "$SECRET_UPLOAD_TOKEN" --update-labels=ec2-paste=pending >/dev/null
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add "$SECRET_UPLOAD_TOKEN" --data-file=- >/dev/null
  else
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$SECRET_UPLOAD_TOKEN" --data-file=- --labels=ec2-paste=pending --replication-policy=automatic >/dev/null
  fi
  echo "  업로드 토큰: 새로 만듦(끝에 나오는 EC2 명령을 꼭 다시 붙여 넣어야 올리기가 다시 됩니다)"
fi
# 받는 곳과 EC2 명령이 같은 판을 쓰게 판 번호로 읽는다. 받는 곳이 「latest」면 다시 올리기 전에 새 토큰으로 바뀌어 예전 서버 올리기가 끊긴다
TOKEN_VER="$(gcloud secrets versions describe latest --secret="$SECRET_UPLOAD_TOKEN" --format='value(name)')"; TOKEN_VER="${TOKEN_VER##*/}"
UPLOAD_TOKEN="$(gcloud secrets versions access "$TOKEN_VER" --secret="$SECRET_UPLOAD_TOKEN")"
[ -n "$UPLOAD_TOKEN" ] || { echo "업로드 토큰을 읽지 못했습니다."; exit 1; }
retry gcloud secrets add-iam-policy-binding "$SECRET_UPLOAD_TOKEN" --member="serviceAccount:$EC2_SA" --role=roles/secretmanager.secretAccessor >/dev/null

step "3/6 동기화 작업 계정 권한"
sa_make "$JOB_SA" "$JOB_SA_NAME" "새 인트라넷 주기 동기화 작업"
job_role
retry gcloud secrets add-iam-policy-binding "$SECRET_DB_PASS" --member="serviceAccount:$JOB_SA" --role=roles/secretmanager.secretAccessor >/dev/null
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$JOB_SA" --role=roles/storage.objectAdmin --condition=None >/dev/null
SQL_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${SQL_SA}" --role=roles/storage.objectViewer --condition=None >/dev/null

# 자동 배포를 먼저 설정해 두었으면 그 계정이 이 작업과 받는 곳을 갱신할 수 있게 한다(없으면 setup-github-deploy.sh 가 준다)
deploy_acts_as "$JOB_SA"
deploy_acts_as "$EC2_SA"

step "4/6 동기화 작업·받는 곳 배포(지금 웹과 같은 이미지)"
use_web_build
deploy_job --image="$WEB_IMAGE"
# 받는 곳: 같은 이미지. EC2는 Google 계정이 없어 공개 주소로 받고, 토큰이 맞을 때만 저장한다
# 배포 옵션은 deploy/common.sh deploy_upload 한 곳(자동 배포는 update_upload 로 이미지만 바꾼다)
deploy_upload --image="$WEB_IMAGE" \
  --set-env-vars="BUCKET=${BUCKET_NAME},TOKEN_SET_AT=$(date +%s),APP_COMMIT=${APP_COMMIT}" --set-secrets="UPLOAD_TOKEN=${SECRET_UPLOAD_TOKEN}:${TOKEN_VER}" >/dev/null
[ "$PASTE" != pending ] || gcloud secrets update "$SECRET_UPLOAD_TOKEN" --update-labels="ec2-paste=$(date +%s)" >/dev/null
UPLOAD_URL="$(gcloud run services describe "$UPLOAD_SVC" --region="$REGION" --format='value(status.url)')"
[ -n "$UPLOAD_URL" ] || { echo "받는 곳 주소를 얻지 못했습니다."; exit 1; }
follow_web
echo "받는 곳: $UPLOAD_URL"

step "5/6 15분마다 실행(매 5·20·35·50분, EC2 업로드 5분 뒤)"
retry gcloud run jobs add-iam-policy-binding "$JOB" --region="$REGION" --member="serviceAccount:$JOB_SA" --role=roles/run.invoker >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$JOB_SA" --member="user:$ME" --role=roles/iam.serviceAccountUser >/dev/null 2>&1 || true
SCHED_OFF=""
SCHED_ARGS=(--location="$REGION" --schedule="5-59/15 * * * *" --time-zone=Asia/Seoul
  --uri="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/${JOB}:run"
  --http-method=POST --oauth-service-account-email="$JOB_SA")
if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION"; then
  gcloud scheduler jobs update http "$JOB" "${SCHED_ARGS[@]}" >/dev/null
  # 꺼져 있던 것은 켜지 않는다: 누군가 일부러 껐거나(까닭은 이 스크립트가 알 수 없다) DB 되살리기가 도중에 멈춰 꺼 둔 것이다(표시 DB 는 deploy/restore-db.sh 가 만든다).
  # 끈 사람이 켤 때까지 그대로 두고, 가져오기가 멈춘 줄 모르고 넘어가지 않게 여기와 맨 끝 안내에 적는다
  SCHED_STATE="$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')"
  if [ "$SCHED_STATE" = PAUSED ]; then
    if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
      SCHED_OFF="DB 되살리기가 끝나지 않아(${HOLD_DB}) 15분 실행을 켜지 않습니다. docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」를 보세요."
    else
      SCHED_OFF="15분 자동 실행은 꺼져 있던 그대로 두었습니다. 끈 까닭이 끝났으면 켜세요: gcloud scheduler jobs resume $JOB --location=$REGION"
    fi
    echo "  $SCHED_OFF"
  fi
else
  gcloud scheduler jobs create http "$JOB" "${SCHED_ARGS[@]}" >/dev/null
fi

step "6/6 EC2에 붙여 넣을 설치 명령 만들기"
if [ -z "$PASTE" ]; then
  echo "  업로드 토큰을 바꾸지 않았으므로 지금 돌고 있는 EC2는 그대로 두세요. 아래 명령은 EC2에 처음 설치하거나 토큰을 바꿨을 때만 붙여 넣습니다."
fi
STAMP="$(TZ=Asia/Seoul date +%y%m%d_%H%M)"
OBJ="$BUCKET/install/ec2-sync-install_${STAMP}.sh"
TMP="$(mktemp)"
python3 - "$HERE" "$UPLOAD_URL" "$UPLOAD_TOKEN" "$TMP" <<'PY'
import sys
here, url, tok, out = sys.argv[1:]
r = lambda p: open(f"{here}/{p}", encoding="utf-8").read().strip()
s = r("ec2-sync-install.sh")
sync = r("ec2-sync.sh").replace("__DUMP_LIB__", r("ec2-dump-lib.sh"))  # 덤프 방법 한 곳
for k, v in {"__UPLOAD_URL__": url, "__UPLOAD_TOKEN__": tok, "__FP_SQL__": r("fingerprint.sql"), "__SYNC_SH__": sync}.items():
    s = s.replace(k, v)
assert "__" not in s.replace("__name__", ""), "빈칸이 남았습니다"
open(out, "w", encoding="utf-8").write(s + "\n")
PY
unset UPLOAD_TOKEN
gcloud storage cp "$TMP" "$OBJ" >/dev/null
rm -f "$TMP"
gcloud iam service-accounts add-iam-policy-binding "$SIGN_SA" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator >/dev/null 2>&1 || true
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$SIGN_SA" --role=roles/storage.objectViewer --condition=None >/dev/null
ERRLOG="$(mktemp)"; GET=""
for i in 1 2 3 4 5 6; do
  GET="$(gcloud storage sign-url "$OBJ" --http-verb=GET --duration=2h --region="$REGION" \
         --impersonate-service-account="$SIGN_SA" --format='value(signed_url)' 2>"$ERRLOG")" && [ -n "$GET" ] && break
  echo "  주소 만들기 재시도 $i/6" >&2; sleep 15; GET=""
done
[ -n "$GET" ] || { echo "주소를 만들지 못했습니다:"; grep -v 'impersonation' "$ERRLOG" | tail -5; exit 1; }
printf '%s\n' "$GET" > "$HOME/.intranet-ec2-url"

AUTO_HINT="(또는 15분 안에 자동 실행)"
[ -z "$SCHED_OFF" ] || AUTO_HINT=". $SCHED_OFF"
NEXT_HINT="EC2에서 '완료'가 나오면 여기서 바로 한 번 돌려 확인${AUTO_HINT}:
  gcloud run jobs execute $JOB --region=$REGION --wait
기록 보기: gcloud run jobs executions list --job=$JOB --region=$REGION --limit=5" \
  bash "$HERE/show-ec2-command.sh" "$PROJECT_ID"
