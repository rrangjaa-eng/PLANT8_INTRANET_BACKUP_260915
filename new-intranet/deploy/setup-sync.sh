#!/usr/bin/env bash
# Cloud Shell에서 실행: 옛 인트라넷 DB를 15분마다 새 Cloud SQL로 옮기는 주기 동기화를 만든다.
# AWS 설정(RDS·보안 그룹·DB 계정)은 바꾸지 않는다. EC2에는 cron 하나만 설치한다(붙여넣기 한 번).
#   bash deploy/setup-sync.sh <PROJECT_ID>
# 먼저 setup-gcp.sh로 DB와 서비스가 만들어져 있어야 한다. 여러 번 돌려도 된다(돌릴 때마다 EC2 키가 새로 바뀌므로
# EC2 명령도 다시 붙여 넣어야 한다). 넘어가는 날 끄기: bash deploy/stop-sync.sh <PROJECT_ID>
#
# 흐름: EC2 cron(매 0·15·30·45분) 덤프 → 바뀐 경우만 버킷 sync/에 업로드
#       → Cloud Scheduler(매 5·20·35·50분) → Cloud Run 작업 plant8-intranet-sync가 가져오기·해시 갱신·지문 대조
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; INSTANCE="${INSTANCE:-plant8-intranet-db}"
DB=PLANT8_INTRANET; DB_USER=intranet
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
JOB=plant8-intranet-sync
EC2_SA="intranet-ec2-sync@${PROJECT_ID}.iam.gserviceaccount.com"
JOB_SA="intranet-sync-job@${PROJECT_ID}.iam.gserviceaccount.com"
SIGN_SA="intranet-uploader@${PROJECT_ID}.iam.gserviceaccount.com"
HERE="$(cd "$(dirname "$0")" && pwd)"; APP_DIR="$(dirname "$HERE")"
ME="$(gcloud config get-value account 2>/dev/null)"
step() { echo; echo "■ $*"; }

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud sql instances describe "$INSTANCE" >/dev/null 2>&1 || { echo "Cloud SQL($INSTANCE)이 없습니다. 먼저 setup-gcp.sh를 실행하세요."; exit 1; }

step "1/6 API·버킷 보관 기간(동기화 덤프 2일, 설치 스크립트 1일 뒤 자동 삭제)"
gcloud services enable cloudscheduler.googleapis.com run.googleapis.com iam.googleapis.com iamcredentials.googleapis.com >/dev/null
cat > /tmp/lifecycle.json <<'JSON'
{"rule": [
  {"action": {"type": "Delete"}, "condition": {"age": 2, "matchesPrefix": ["sync/"]}},
  {"action": {"type": "Delete"}, "condition": {"age": 1, "matchesPrefix": ["install/", "ec2-dump-upload_"]}}
]}
JSON
gcloud storage buckets update "$BUCKET" --lifecycle-file=/tmp/lifecycle.json >/dev/null

step "2/6 EC2 업로드 전용 계정: 버킷의 sync/ 아래에 새 파일 만들기만 가능(읽기·덮어쓰기·삭제 불가)"
gcloud iam service-accounts describe "$EC2_SA" >/dev/null 2>&1 \
  || gcloud iam service-accounts create intranet-ec2-sync --display-name="옛 EC2 주기 덤프 업로드(sync/ 쓰기 전용)" >/dev/null
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$EC2_SA" --role=roles/storage.objectCreator \
  --condition="expression=resource.name.startsWith(\"projects/_/buckets/${BUCKET_NAME}/objects/sync/\"),title=sync-only" >/dev/null
# 키는 하나만 둔다: 예전 키는 끄고 지운 뒤 새로 만든다
for ID in $(gcloud storage hmac list --service-account="$EC2_SA" --format=json 2>/dev/null \
            | python3 -c 'import json,sys; [print(m.get("accessId") or m.get("access_id")) for m in (k.get("metadata", k) for k in json.load(sys.stdin))]' 2>/dev/null); do
  gcloud storage hmac update "$ID" --deactivate >/dev/null 2>&1 || true
  gcloud storage hmac delete "$ID" >/dev/null 2>&1 || true
done
KEYJSON="$(gcloud storage hmac create "$EC2_SA" --format=json)"
read -r HMAC_ID HMAC_SECRET < <(python3 -c '
import json, sys
j = json.loads(sys.argv[1]); m = j.get("metadata", j)
print(m.get("accessId") or m.get("access_id"), j.get("secret"))' "$KEYJSON")
unset KEYJSON
[ -n "$HMAC_ID" ] && [ "$HMAC_SECRET" != "None" ] || { echo "업로드 키를 만들지 못했습니다."; exit 1; }

step "3/6 동기화 작업 계정 권한"
gcloud iam service-accounts describe "$JOB_SA" >/dev/null 2>&1 \
  || gcloud iam service-accounts create intranet-sync-job --display-name="새 인트라넷 주기 동기화 작업" >/dev/null
for ROLE in roles/cloudsql.admin roles/cloudsql.client; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$JOB_SA" --role="$ROLE" --condition=None >/dev/null
done
gcloud secrets add-iam-policy-binding intranet-db-pass --member="serviceAccount:$JOB_SA" --role=roles/secretmanager.secretAccessor >/dev/null
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$JOB_SA" --role=roles/storage.objectAdmin >/dev/null
SQL_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${SQL_SA}" --role=roles/storage.objectViewer >/dev/null

step "4/6 동기화 작업 배포(빌드 5~10분)"
gcloud run jobs deploy "$JOB" --source "$APP_DIR" --region="$REGION" \
  --command=node --args=dist/sync-job.cjs \
  --set-cloudsql-instances="$CONN" \
  --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
  --set-secrets="DB_PASSWORD=intranet-db-pass:latest" \
  --service-account="$JOB_SA" --max-retries=0 --task-timeout=20m --memory=512Mi --quiet

step "5/6 15분마다 실행(매 5·20·35·50분, EC2 업로드 5분 뒤)"
gcloud run jobs add-iam-policy-binding "$JOB" --region="$REGION" --member="serviceAccount:$JOB_SA" --role=roles/run.invoker >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$JOB_SA" --member="user:$ME" --role=roles/iam.serviceAccountUser >/dev/null 2>&1 || true
SCHED_ARGS=(--location="$REGION" --schedule="5-59/15 * * * *" --time-zone=Asia/Seoul
  --uri="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/${JOB}:run"
  --http-method=POST --oauth-service-account-email="$JOB_SA")
if gcloud scheduler jobs describe "$JOB" --location="$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$JOB" "${SCHED_ARGS[@]}" >/dev/null
  gcloud scheduler jobs resume "$JOB" --location="$REGION" >/dev/null 2>&1 || true
else
  gcloud scheduler jobs create http "$JOB" "${SCHED_ARGS[@]}" >/dev/null
fi

step "6/6 EC2에 붙여 넣을 설치 명령 만들기"
STAMP="$(TZ=Asia/Seoul date +%y%m%d_%H%M)"
OBJ="$BUCKET/install/ec2-sync-install_${STAMP}.sh"
TMP="$(mktemp)"
python3 - "$HERE" "$BUCKET_NAME" "$HMAC_ID" "$HMAC_SECRET" "$TMP" <<'PY'
import sys
here, bucket, hid, hsec, out = sys.argv[1:]
r = lambda p: open(f"{here}/{p}", encoding="utf-8").read().strip()
s = r("ec2-sync-install.sh")
for k, v in {"__BUCKET__": bucket, "__HMAC_ID__": hid, "__HMAC_SECRET__": hsec, "__FP_SQL__": r("fingerprint.sql"),
             "__GCS_PUT__": r("gcs-put.py"), "__SYNC_SH__": r("ec2-sync.sh")}.items():
    s = s.replace(k, v)
open(out, "w", encoding="utf-8").write(s + "\n")
PY
unset HMAC_SECRET
gcloud storage cp "$TMP" "$OBJ" >/dev/null
rm -f "$TMP"
gcloud iam service-accounts add-iam-policy-binding "$SIGN_SA" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator >/dev/null 2>&1 || true
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$SIGN_SA" --role=roles/storage.objectViewer >/dev/null
ERRLOG="$(mktemp)"; GET=""
for i in 1 2 3 4 5 6; do
  GET="$(gcloud storage sign-url "$OBJ" --http-verb=GET --duration=2h --region="$REGION" \
         --impersonate-service-account="$SIGN_SA" --format='value(signed_url)' 2>"$ERRLOG")" && [ -n "$GET" ] && break
  echo "  주소 만들기 재시도 $i/6" >&2; sleep 15; GET=""
done
[ -n "$GET" ] || { echo "주소를 만들지 못했습니다:"; grep -v 'impersonation' "$ERRLOG" | tail -5; exit 1; }
printf '%s\n' "$GET" > "$HOME/.intranet-ec2-url"

NEXT_HINT="EC2에서 '완료'가 나오면 여기서 바로 한 번 돌려 확인(또는 15분 안에 자동 실행):
  gcloud run jobs execute $JOB --region=$REGION --wait
기록 보기: gcloud run jobs executions list --job=$JOB --region=$REGION --limit=5" \
  bash "$HERE/show-ec2-command.sh" "$PROJECT_ID"
