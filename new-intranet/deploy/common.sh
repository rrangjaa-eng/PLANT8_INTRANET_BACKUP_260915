# deploy/*.sh와 GitHub 자동 배포가 함께 쓰는 값·배포 명령(G4-15). 직접 실행하지 않고 `. deploy/common.sh`로 읽는다.
# 값은 deploy/config.env 한 곳에 있다. 스크립트에 넘긴 PROJECT_ID가 설정과 다르면 멈춘다(다른 프로젝트에 반쯤 배포되지 않게).
_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_cfg() { sed -n "s/^$1=\\([^[:space:]]*\\)\$/\\1/p" "$_COMMON_DIR/config.env"; }
for _k in REGION INSTANCE SERVICE JOB UPLOAD_SVC AR_REPO DB DB_USER DEPLOY_SA_NAME WIF_POOL WIF_PROVIDER JOB_SA_NAME JOB_ROLE EC2_SA_NAME SIGN_SA_NAME SECRET_DB_PASS SECRET_SESSION SECRET_UPLOAD_TOKEN; do
  _v="$(_cfg "$_k")"; [ -n "$_v" ] || { echo "deploy/config.env에 $_k 값이 없습니다." >&2; exit 1; }
  printf -v "$_k" '%s' "$_v"
done
if [ -n "${PROJECT_ID:-}" ] && [ "$PROJECT_ID" != "$(_cfg PROJECT_ID)" ]; then
  echo "넘긴 프로젝트($PROJECT_ID)가 deploy/config.env의 PROJECT_ID($(_cfg PROJECT_ID))와 다릅니다. 아무것도 바꾸지 않고 멈춥니다." >&2; exit 1
fi
PROJECT_ID="$(_cfg PROJECT_ID)"
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
sa_email() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$PROJECT_ID"; }
JOB_SA="$(sa_email "$JOB_SA_NAME")"; DEPLOY_SA="$(sa_email "$DEPLOY_SA_NAME")"
EC2_SA="$(sa_email "$EC2_SA_NAME")"; SIGN_SA="$(sa_email "$SIGN_SA_NAME")"

# 웹 서비스 배포. 뒤에 붙인 인자로 소스·이미지와 그때만 다른 것(--no-traffic 등)을 준다.
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
deploy_service() {
  gcloud run deploy "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --update-secrets="SESSION_SECRET=${SECRET_SESSION}:latest,DB_PASSWORD=${SECRET_DB_PASS}:latest" \
    --min-instances=0 --max-instances=2 --memory=512Mi --quiet "$@"
}
# 15분 자동 가져오기 작업 배포. 뒤에 --source 또는 --image
deploy_job() {
  gcloud run jobs deploy "$JOB" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-job.cjs \
    --set-cloudsql-instances="$CONN" \
    --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:latest" \
    --service-account="$JOB_SA" --max-retries=0 --task-timeout=60m --memory=512Mi --quiet "$@"
}

# 있는가 묻기(X-13): `gcloud ... describe` 를 돌려 있으면 0, 정말 없으면(NOT_FOUND) 1을 돌려준다.
# 권한·네트워크처럼 조회 자체가 실패하면 「없음」으로 넘겨짚지 않고 멈춘다(없다고 보고 새로 만들면 토큰이 바뀌거나 운영 DB를 덮는다).
#   예) if gexists gcloud secrets describe intranet-sync-upload-token; then ...
# 자동 배포(.github/workflows/deploy-intranet.yml)의 작업 조회도 같은 규칙이다.
gexists() {
  local out
  if out="$("$@" 2>&1 >/dev/null)"; then return 0; fi
  # 권한 오류는 「없거나 권한이 없습니다」처럼 없음 문구를 함께 담기도 하므로 먼저 걸러 멈춘다
  if ! printf '%s' "$out" | grep -qiE "PERMISSION_DENIED|permission|forbidden|unauthenticated"; then
    if printf '%s' "$out" | grep -qiE "NOT_FOUND|could not be found|cannot find|does not exist"; then return 1; fi
  fi
  printf '%s\n' "$out" >&2
  echo "확인하지 못했습니다: $*  (권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)" >&2
  exit 1
}
