# deploy/*.sh와 GitHub 자동 배포가 함께 쓰는 값·배포 명령. 직접 실행하지 않고 `. deploy/common.sh`로 읽는다.
# 값은 deploy/config.env 한 곳에 있다. 스크립트에 넘긴 PROJECT_ID가 설정과 다르면 멈춘다(다른 프로젝트에 반쯤 배포되지 않게).
_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_cfg() { sed -n "s/^$1=\\([^[:space:]]*\\)\$/\\1/p" "$_COMMON_DIR/config.env"; }
for _k in REGION INSTANCE SERVICE JOB UPLOAD_SVC AR_REPO DB DB_USER DB_VERSION DEPLOY_SA_NAME WIF_POOL WIF_PROVIDER JOB_SA_NAME JOB_ROLE EC2_SA_NAME SIGN_SA_NAME SECRET_DB_PASS SECRET_SESSION SECRET_UPLOAD_TOKEN WEB_SA_NAME BACKUP_DAYS PITR_DAYS CODE_REPO PROJECT_NUMBER FILE_BUCKET_SUFFIX FILE_DELETE_DAYS FILE_SOFT_DELETE_DAYS; do
  _v="$(_cfg "$_k")"; [ -n "$_v" ] || { echo "deploy/config.env에 $_k 값이 없습니다." >&2; exit 1; }
  printf -v "$_k" '%s' "$_v"
done
if [ -n "${PROJECT_ID:-}" ] && [ "$PROJECT_ID" != "$(_cfg PROJECT_ID)" ]; then
  echo "넘긴 프로젝트($PROJECT_ID)가 deploy/config.env의 PROJECT_ID($(_cfg PROJECT_ID))와 다릅니다. 아무것도 바꾸지 않고 멈춥니다." >&2; exit 1
fi
PROJECT_ID="$(_cfg PROJECT_ID)"
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
# 첨부 파일 전용 버킷. 웹이 환경 변수 FILE_BUCKET 으로 이 이름을 받는다(deploy_service)
FILE_BUCKET="${PROJECT_ID}-${FILE_BUCKET_SUFFIX}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
sa_email() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$PROJECT_ID"; }
JOB_SA="$(sa_email "$JOB_SA_NAME")"; DEPLOY_SA="$(sa_email "$DEPLOY_SA_NAME")"
EC2_SA="$(sa_email "$EC2_SA_NAME")"; SIGN_SA="$(sa_email "$SIGN_SA_NAME")"
WEB_SA="$(sa_email "$WEB_SA_NAME")"
# 되살리는 동안 직원 화면을 '보기만'으로 막는 표시: 운영 DB 와 같은 인스턴스의 빈 DB 하나(운영 DB 를 지우고 다시 만들어도 남는다).
# 웹(src/lib/cutover.ts savesBlocked)과 가져오기 작업이 이 DB 가 있으면 저장·가져오기를 하지 않는다. 이름 규칙은 src/lib/restoreHold.ts 와 같다
HOLD_DB="${DB}_restoring"
# 올리는 코드의 커밋. 웹·가져오기 작업·받는 곳에 APP_COMMIT 으로 넣어 화면과 「운영이 main 보다 뒤처졌나」 확인이 쓴다.
# 자동 배포는 GitHub 가 받은 커밋, Cloud Shell 손 배포는 받아 둔 코드의 커밋이다
APP_COMMIT="${APP_COMMIT:-$(git -C "$_COMMON_DIR" rev-parse HEAD 2>/dev/null || echo unknown)}"

# 버킷 보관 기간. 옛 비밀번호·계좌가 든 파일이 기한 없이 남지 않게 한다. 그 폴더에 파일을 만드는 스크립트(setup-sync.sh·restore-db.sh)가 만들기 전에 부른다. 폴더마다 날수는 deploy/bucket-folders.json 한 곳에서 읽는다.
# 지우는 대상은 폴더(접두어)로만 정한다: 이름 끝(.sql.gz 등)으로 정하면 같은 끝을 가진 다른 파일까지 지워진다
set_lifecycle() {
jq '{rule: [.folders[] | select(.days != null) | {action: {type: "Delete"}, condition: {age: .days, matchesPrefix: [.prefix]}}]}' \
  "$_COMMON_DIR/bucket-folders.json" > /tmp/lifecycle.json &&
gcloud storage buckets update "$BUCKET" --lifecycle-file=/tmp/lifecycle.json >/dev/null
}

# 방금 만든 계정은 1~2분 동안 "없다"고 나올 수 있어 권한 주기를 몇 번 다시 시도한다(설치 스크립트들이 함께 쓴다)
retry() { local i; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do "$@" && return 0; echo "  권한이 퍼지는 중이라 10초 뒤 다시 시도 ($i/12)" >&2; sleep 10; done; return 1; }

# 프로젝트 기본 계정(…-compute@). 웹은 이 계정으로 돌지 않는다. 손 배포(--source)의 빌드만 이 계정으로 돈다
run_default_sa() { printf '%s-compute@developer.gserviceaccount.com' "$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"; }

# 웹 전용 계정 만들기·권한: 웹이 읽는 비밀과 DB 접속만 준다(첨부 파일 버킷 권한은 file_bucket_protect 가 그 버킷에만 준다). 여러 번 돌려도 된다.
# 이미 돌고 있는 서비스가 따로 더 읽는 비밀(손으로 넣은 메일 비밀번호 등)이 있으면 그것도 준다(바꾸자마자 그 비밀을 못 읽어 멈추지 않게)
web_account() {
  gexists gcloud iam service-accounts describe "$WEB_SA" --project="$PROJECT_ID" \
    || gcloud iam service-accounts create "$WEB_SA_NAME" --project="$PROJECT_ID" --display-name="새 인트라넷 웹 서버(비밀 둘·DB·첨부 파일 버킷만)" >/dev/null
  local s list=("$SECRET_DB_PASS" "$SECRET_SESSION")
  if gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION"; then
    while read -r s; do [ -n "$s" ] && list+=("$s"); done < <(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json \
      | jq -r '[.spec.template.spec.containers[].env[]? | .valueFrom.secretKeyRef.name // empty] | unique | .[]')
  fi
  for s in $(printf '%s\n' "${list[@]}" | sort -u); do
    retry gcloud secrets add-iam-policy-binding "$s" --project="$PROJECT_ID" --member="serviceAccount:$WEB_SA" --role=roles/secretmanager.secretAccessor >/dev/null
  done
  retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$WEB_SA" --role=roles/cloudsql.client --condition=None >/dev/null
}

# 웹 서비스 배포. 뒤에 붙인 인자로 소스·이미지와 그때만 다른 것(--no-traffic 등)을 준다.
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
# 실행 계정은 웹 전용 계정 하나. 프로젝트 기본 계정으로 돌면 프로젝트의 모든 비밀(업로드 열쇠 포함)을 읽을 수 있었다
deploy_service() {
  gcloud run deploy "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --service-account="$WEB_SA" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},FILE_BUCKET=${FILE_BUCKET},APP_COMMIT=${APP_COMMIT}" \
    --update-secrets="SESSION_SECRET=${SECRET_SESSION}:latest,DB_PASSWORD=${SECRET_DB_PASS}:latest" \
    --min-instances=0 --max-instances=2 --memory=512Mi --quiet "$@"
}
# 15분 자동 가져오기 작업 배포. 뒤에 --source 또는 --image
deploy_job() {
  gcloud run jobs deploy "$JOB" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-job.cjs \
    --set-cloudsql-instances="$CONN" \
    --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},PITR_DAYS=${PITR_DAYS},CODE_REPO=${CODE_REPO},APP_COMMIT=${APP_COMMIT}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:latest" \
    --service-account="$JOB_SA" --max-retries=0 --task-timeout=60m --memory=512Mi --quiet "$@"
}

# 예전 서버 덤프 받는 곳(업로드 통로) 배포. 처음 만들 때·토큰을 바꿀 때는 setup-sync.sh 가 뒤에 --set-env-vars·--set-secrets 등을 더해 부르고,
# 자동 배포는 이미지와 커밋만 바꾼다(update_upload). 코드가 바뀌어도 받는 곳만 옛 버전으로 남지 않게 둘 다 여기 한 곳을 쓴다
deploy_upload() {
  gcloud run deploy "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-upload.cjs \
    --service-account="$EC2_SA" --allow-unauthenticated --min-instances=0 --max-instances=1 --memory=512Mi --quiet "$@"
}
update_upload() {
  gcloud run services update "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --update-env-vars="APP_COMMIT=${APP_COMMIT}" --quiet "$@"
}

# 있는가 묻기: `gcloud ... describe` 를 돌려 있으면 0, 정말 없으면(NOT_FOUND) 1을 돌려준다.
# 권한·네트워크처럼 조회 자체가 실패하면 「없음」으로 넘겨짚지 않고 멈춘다(없다고 보고 새로 만들면 토큰이 바뀌거나 운영 DB를 덮는다).
#   예) if gexists gcloud secrets describe intranet-sync-upload-token; then ...
# 자동 배포(.github/workflows/deploy-intranet.yml)의 작업 조회도 같은 규칙이다.
gexists() {
  local rc=0
  gtry "$@" || rc=$?
  [ "$rc" = 0 ] && return 0
  [ "$rc" = 2 ] && return 1
  echo "확인하지 못했습니다: $*  (권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)" >&2
  exit 1
}
# gcloud 명령을 돌려 되었으면 0, 대상이 정말 없으면(NOT_FOUND) 2, 그 밖의 실패(권한·네트워크)는 오류를 보이고 1.
# 멈추지(exit) 않는다: 끝날 때 정리(trap)처럼 하나가 실패해도 나머지를 마저 해야 하는 곳이 쓴다(gexists 는 이것으로 판정하고 멈춘다)
gtry() {
  local out
  if out="$("$@" 2>&1 >/dev/null)"; then return 0; fi
  # 버킷이 없을 때 gcloud storage 는 「gs://… not found: 404.」라고만 한다
  # 권한 오류는 「없거나 권한이 없습니다」처럼 없음 문구를 함께 담기도 하므로 먼저 거른다
  if ! printf '%s' "$out" | grep -qiE "PERMISSION_DENIED|permission|forbidden|unauthenticated"; then
    if printf '%s' "$out" | grep -qiE "NOT_FOUND|not found: 404|could not be found|cannot find|does not exist"; then return 2; fi
  fi
  printf '%s\n' "$out" >&2
  return 1
}

# 운영 DB 보호 설정 확인. 자동 배포와 손 배포가 새 버전을 올리기 전에 부른다.
# 하나라도 꺼져 있으면 무엇이 꺼졌는지 적고 1을 돌려준다(배포는 멈추고 운영은 기존 버전 그대로).
# 켜기·고치기는 deploy/setup-safety.sh (db_protect). 설정은 처음 만들 때만 들어가던 것을 매번 본다.
check_db_protection() {
  local j bad=()
  j="$(gcloud sql instances describe "$INSTANCE" --project="$PROJECT_ID" --format=json)" \
    || { echo "DB 설정을 읽지 못했습니다(배포 계정에 Cloud SQL 보기 권한이 있는지: bash deploy/setup-safety.sh)." >&2; return 1; }
  [ "$(jq -r '.settings.deletionProtectionEnabled // false' <<<"$j")" = true ] || bad+=("삭제 보호가 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.enabled // false' <<<"$j")" = true ] || bad+=("자동 백업이 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.binaryLogEnabled // false' <<<"$j")" = true ] || bad+=("시각 지정 되살리기(바이너리 로그)가 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.backupRetentionSettings.retainedBackups // 0' <<<"$j")" -ge "$BACKUP_DAYS" ] \
    || bad+=("백업 보관이 ${BACKUP_DAYS}개보다 적음")
  # 되살리기 스크립트·안내서가 약속한 「최근 ${PITR_DAYS}일 안 아무 시각」이 실제로 되는지(되살릴 날에야 모자란 것을 알지 않게)
  [ "$(jq -r '.settings.backupConfiguration.transactionLogRetentionDays // 0' <<<"$j")" -ge "$PITR_DAYS" ] \
    || bad+=("시각 지정 되살리기 기간이 ${PITR_DAYS}일보다 짧음")
  if [ "${#bad[@]}" -gt 0 ]; then
    printf '운영 DB 보호 설정이 빠져 있어 배포하지 않습니다: %s\n' "${bad[@]}" >&2
    echo "Cloud Shell에서 bash deploy/setup-safety.sh <PROJECT_ID> <경보 받을 메일> 을 돌리면 다시 켭니다." >&2
    return 1
  fi
  echo "운영 DB 보호 설정 확인: 삭제 보호·자동 백업 ${BACKUP_DAYS}개·시각 지정 되살리기 ${PITR_DAYS}일 켜짐"
}
# 운영 DB 보호 설정 켜기. 이미 켜져 있어도 같은 값으로 다시 둔다(DB를 다시 시작하지 않는 설정만)
db_protect() {
  gcloud sql instances patch "$INSTANCE" --project="$PROJECT_ID" --quiet \
    --deletion-protection --retain-backups-on-delete \
    --backup-start-time=18:00 --retained-backups-count="$BACKUP_DAYS" --retained-transaction-log-days="$PITR_DAYS"
}

# 첨부 파일 버킷 설정 읽기(JSON). 자동 배포 계정은 버킷 단위 읽기(legacyBucketReader)만 있어 권한 목록까지 달라는
# `gcloud storage buckets describe` 대신 권한 목록을 뺀 조회(projection=noAcl)를 쓴다
file_bucket_json() {
  local t; t="$(gcloud auth print-access-token)" || return 1
  printf 'Authorization: Bearer %s\n' "$t" | curl -fsS --retry 3 --max-time 30 -H @- \
    "https://storage.googleapis.com/storage/v1/b/${FILE_BUCKET}?projection=noAcl"
}
# 첨부 파일 버킷 확인. 자동 배포와 손 배포가 새 버전을 올리기 전에 부른다(check_db_protection 과 같은 자리).
# 준비가 안 됐으면 무엇이 빠졌는지 적고 1을 돌려준다(배포는 멈추고 운영은 기존 버전 그대로). 만들기·고치기는 deploy/setup-files.sh
check_file_bucket() {
  local j bad=()
  if ! j="$(file_bucket_json)" || [ -z "$j" ]; then
    bad+=("버킷($FILE_BUCKET)이 없거나 설정을 볼 권한이 없음")
  else
    # 버킷 이름은 전 세계가 함께 써서 남이 먼저 만들었을 수 있다. 우리 프로젝트 것인지 본다
    [ "$(jq -r '.projectNumber // empty' <<<"$j")" = "$PROJECT_NUMBER" ] || bad+=("버킷($FILE_BUCKET)이 우리 프로젝트 것이 아님")
    [ "$(jq -r '.iamConfiguration.publicAccessPrevention // empty' <<<"$j")" = enforced ] || bad+=("공개 차단이 꺼져 있음")
    # 꺼져 있으면 파일마다 따로 권한을 줄 수 있어, 버킷 권한만 봐서는 누가 볼 수 있는지 알 수 없다
    [ "$(jq -r '.iamConfiguration.uniformBucketLevelAccess.enabled // false' <<<"$j")" = true ] || bad+=("권한을 버킷 단위로만 주는 설정(균일한 버킷 수준 액세스)이 꺼져 있음")
    # 규칙은 「올린 지 FILE_DELETE_DAYS일 지나면 삭제」 하나뿐이어야 한다(더 일찍 지우는 규칙이 섞여도 멈춘다)
    jq -e --argjson d "$FILE_DELETE_DAYS" '.lifecycle.rule == [{action: {type: "Delete"}, condition: {age: $d}}]' <<<"$j" >/dev/null \
      || bad+=("보관 기간 규칙이 「${FILE_DELETE_DAYS}일 뒤 삭제」 하나가 아님")
    [ "$(jq -r '.softDeletePolicy.retentionDurationSeconds // 0' <<<"$j")" -ge "$((FILE_SOFT_DELETE_DAYS * 86400))" ] \
      || bad+=("지운 파일을 되살릴 수 있는 기간이 ${FILE_SOFT_DELETE_DAYS}일보다 짧음")
  fi
  if [ "${#bad[@]}" -gt 0 ]; then
    printf '첨부 파일 버킷이 준비되지 않아 배포하지 않습니다: %s\n' "${bad[@]}" >&2
    echo "Cloud Shell에서 bash deploy/setup-files.sh ${PROJECT_ID} 를 돌린 뒤 다시 배포하세요. 운영은 기존 버전 그대로입니다." >&2
    return 1
  fi
  echo "첨부 파일 버킷 확인: 공개 차단·버킷 단위 권한·${FILE_DELETE_DAYS}일 뒤 삭제·지운 파일 ${FILE_SOFT_DELETE_DAYS}일 되살리기 켜짐"
}
# 자동 배포 계정이 첨부 파일 버킷의 설정을 볼 수 있게 한다(설정·파일 이름만. 이 권한으로 파일 내용은 못 본다).
# 다만 자동 배포 계정은 웹을 웹 전용 계정으로 띄울 수 있어, 그 길로는 파일 내용에도 간접으로 닿는다.
# 계정과 버킷 가운데 무엇을 먼저 만들든 되게 setup-files.sh 와 setup-github-deploy.sh 가 함께 부른다
file_bucket_deploy_read() {
  retry gcloud storage buckets add-iam-policy-binding "gs://$FILE_BUCKET" --member="serviceAccount:$DEPLOY_SA" --role=roles/storage.legacyBucketReader --condition=None >/dev/null
}
# 첨부 파일 버킷이 우리 프로젝트에 있으면 0, 아직 아무 데도 없으면 1. 남이 그 이름을 쓰고 있거나 묻지 못하면 알리고 멈춘다.
# 버킷 이름은 전 세계가 함께 쓴다. 남의 버킷은 조회하면 「없음」이 아니라 권한 오류(403)가 나오므로 우리 프로젝트의 목록부터 본다
file_bucket_exists() {
  local names out rc=0
  names="$(gcloud storage buckets list --project="$PROJECT_ID" --format='value(name)')" \
    || { echo "우리 프로젝트의 버킷 목록을 읽지 못했습니다(권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)." >&2; exit 1; }
  if grep -qxF -- "$FILE_BUCKET" <<<"$names"; then return 0; fi
  out="$(gtry gcloud storage buckets describe "gs://$FILE_BUCKET" 2>&1)" || rc=$?
  [ "$rc" = 2 ] && return 1
  if [ "$rc" = 0 ] || grep -qiE '403|permission|forbidden' <<<"$out"; then
    echo "버킷 이름($FILE_BUCKET)을 다른 프로젝트가 쓰고 있습니다. deploy/config.env 의 FILE_BUCKET_SUFFIX 를 바꿔야 합니다(개발 담당에게 알려 주세요)." >&2
  else
    printf '%s\n' "$out" >&2
    echo "첨부 파일 버킷($FILE_BUCKET)이 있는지 확인하지 못했습니다(네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)." >&2
  fi
  exit 1
}
# 첨부 파일 버킷 만들기·설정·권한. 여러 번 돌려도 같은 값으로 맞춘다. 웹 전용 계정이 먼저 있어야 한다
file_bucket_protect() {
  file_bucket_exists \
    || gcloud storage buckets create "gs://$FILE_BUCKET" --project="$PROJECT_ID" --location="$REGION" \
         --uniform-bucket-level-access --public-access-prevention --soft-delete-duration="${FILE_SOFT_DELETE_DAYS}d" >/dev/null
  local lc
  lc="$(mktemp)"
  jq -n --argjson d "$FILE_DELETE_DAYS" '{rule: [{action: {type: "Delete"}, condition: {age: $d}}]}' > "$lc"
  gcloud storage buckets update "gs://$FILE_BUCKET" --uniform-bucket-level-access --public-access-prevention \
    --soft-delete-duration="${FILE_SOFT_DELETE_DAYS}d" --lifecycle-file="$lc" >/dev/null
  rm -f "$lc"
  # 웹 전용 계정에는 이 버킷 권한만 준다(프로젝트 전체 권한이 아니라 버킷 단위. 파일 읽기·쓰기·지우기)
  retry gcloud storage buckets add-iam-policy-binding "gs://$FILE_BUCKET" --member="serviceAccount:$WEB_SA" --role=roles/storage.objectUser --condition=None >/dev/null
  if gexists gcloud iam service-accounts describe "$DEPLOY_SA" --project="$PROJECT_ID"; then file_bucket_deploy_read; fi
}
