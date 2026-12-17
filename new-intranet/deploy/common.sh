# deploy/*.sh와 GitHub 자동 배포가 함께 쓰는 값·배포 명령(G4-15). 직접 실행하지 않고 `. deploy/common.sh`로 읽는다.
# 값은 deploy/config.env 한 곳에 있다. 스크립트에 넘긴 PROJECT_ID가 설정과 다르면 멈춘다(다른 프로젝트에 반쯤 배포되지 않게).
_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_cfg() { sed -n "s/^$1=\\([^[:space:]]*\\)\$/\\1/p" "$_COMMON_DIR/config.env"; }
for _k in REGION INSTANCE SERVICE JOB UPLOAD_SVC AR_REPO DB DB_USER; do
  _v="$(_cfg "$_k")"; [ -n "$_v" ] || { echo "deploy/config.env에 $_k 값이 없습니다." >&2; exit 1; }
  printf -v "$_k" '%s' "$_v"
done
if [ -n "${PROJECT_ID:-}" ] && [ "$PROJECT_ID" != "$(_cfg PROJECT_ID)" ]; then
  echo "넘긴 프로젝트($PROJECT_ID)가 deploy/config.env의 PROJECT_ID($(_cfg PROJECT_ID))와 다릅니다. 아무것도 바꾸지 않고 멈춥니다." >&2; exit 1
fi
PROJECT_ID="$(_cfg PROJECT_ID)"
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
JOB_SA="intranet-sync-job@${PROJECT_ID}.iam.gserviceaccount.com"

# 웹 서비스 배포. 뒤에 붙인 인자로 소스·이미지와 그때만 다른 것(--no-traffic 등)을 준다.
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
deploy_service() {
  gcloud run deploy "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --update-secrets="SESSION_SECRET=intranet-session:latest,DB_PASSWORD=intranet-db-pass:latest" \
    --min-instances=0 --max-instances=2 --memory=512Mi --quiet "$@"
}
# 15분 자동 가져오기 작업 배포. 뒤에 --source 또는 --image
deploy_job() {
  gcloud run jobs deploy "$JOB" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-job.cjs \
    --set-cloudsql-instances="$CONN" \
    --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --set-secrets="DB_PASSWORD=intranet-db-pass:latest" \
    --service-account="$JOB_SA" --max-retries=0 --task-timeout=60m --memory=512Mi --quiet "$@"
}
