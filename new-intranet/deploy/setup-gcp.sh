#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 새 GCP 프로젝트에 DB를 만들고 옛 인트라넷 덤프를 올린 뒤 새 인트라넷을 배포한다.
# 덤프 올리기(1~6단계)는 처음 설치할 때 한 번만 한다. 새 인트라넷이 이미 돌고 있으면 멈춘다
# (다시 올리면 새 인트라넷에서 입력한 자료가 사라지고 바꾼 비밀번호가 옛 것으로 돌아간다).
# 앱만 다시 올릴 때는 --deploy-only, 예전 인트라넷 자료로 넘어가는 날은 시스템 설정 > 자료 가져오기·전환에서 전환 예약.
# 정말 처음부터 다시 올려야 하면 REIMPORT=1 을 앞에 붙인다. 이때는 먼저 Cloud SQL 백업을 만든다.
#
#   bash deploy/setup-gcp.sh <PROJECT_ID>                          EC2에서 바로 올린 최신 덤프 사용(prepare-ec2-upload.sh)
#   bash deploy/setup-gcp.sh <PROJECT_ID> <덤프.sql.gz> <지문.txt>  내려받은 파일이나 gs:// 경로 사용
#   bash deploy/setup-gcp.sh <PROJECT_ID> --deploy-only            DB는 그대로 두고 권한·배포(7~8단계)만 다시
#
# 바꿀 수 있는 값(환경 변수): REGION(기본 asia-northeast3) INSTANCE(plant8-intranet-db) SERVICE(plant8-intranet) TIER(db-g1-small)
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; DUMP="${2:-}"; FP="${3:-}"
DEPLOY_ONLY=0
if [ "$DUMP" = "--deploy-only" ]; then DEPLOY_ONLY=1; DUMP=""; fi
REGION="${REGION:-asia-northeast3}"; INSTANCE="${INSTANCE:-plant8-intranet-db}"; SERVICE="${SERVICE:-plant8-intranet}"
TIER="${TIER:-db-g1-small}"; DB=PLANT8_INTRANET; DB_USER=intranet
BUCKET="gs://${PROJECT_ID}-intranet-migrate"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
step() { echo; echo "■ $*"; }

if [ "$DEPLOY_ONLY" = 1 ]; then
  gcloud config set project "$PROJECT_ID" >/dev/null
  echo "DB는 건드리지 않고 7~8단계(권한·배포)만 실행합니다."
else
if [ -z "$DUMP" ]; then
  [ -f "$HOME/.intranet-upload" ] || { echo "EC2에서 올린 덤프 정보가 없습니다. 먼저 deploy/prepare-ec2-upload.sh를 실행하세요."; exit 1; }
  # shellcheck disable=SC1091
  . "$HOME/.intranet-upload"
fi
if [[ "$DUMP" == gs://* ]]; then
  gcloud storage ls "$DUMP" >/dev/null 2>&1 || { echo "버킷에 덤프가 아직 없습니다: $DUMP (EC2에서 '완료'가 나왔는지 확인하세요)"; exit 1; }
  gcloud storage cp "$FP" /tmp/source.fingerprint.txt >/dev/null && FP=/tmp/source.fingerprint.txt
else
  [ -f "$DUMP" ] && gzip -t "$DUMP" || { echo "덤프 파일이 없거나 깨졌습니다: $DUMP"; exit 1; }
fi
[ -f "$FP" ] || { echo "지문 파일이 없습니다: $FP"; exit 1; }
echo "덤프: $DUMP"

step "1/8 프로젝트·결제 확인"
gcloud config set project "$PROJECT_ID" >/dev/null
if gcloud run services describe "$SERVICE" --region="$REGION" >/dev/null 2>&1 && [ "${REIMPORT:-}" != 1 ]; then
  echo "새 인트라넷($SERVICE)이 이미 돌고 있어 멈춥니다. 덤프를 다시 올리면 새 인트라넷에서 입력한 자료가 사라지고"
  echo "바꾼 비밀번호가 옛 것으로 돌아갑니다. 아무것도 바꾸지 않았습니다."
  echo "  앱만 다시 올리기:            bash deploy/setup-gcp.sh $PROJECT_ID --deploy-only"
  echo "  예전 인트라넷 자료로 넘어가기: 시스템 설정 > 자료 가져오기·전환 > 전환 예약"
  echo "  정말 처음부터 다시 올리기:     REIMPORT=1 bash deploy/setup-gcp.sh $PROJECT_ID ...  (먼저 백업을 만듭니다)"
  exit 1
fi
BILLING="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' 2>/dev/null || echo unknown)"
if [ "$BILLING" = "False" ]; then
  echo "이 프로젝트에 결제 계정이 연결되어 있지 않습니다. 콘솔 > 결제에서 연결한 뒤 다시 실행하세요."; exit 1
fi
[ "$BILLING" = "True" ] || echo "결제 연결 여부를 확인하지 못했습니다. 다음 단계에서 막히면 결제 연결부터 확인하세요." 

step "2/8 API 켜기"
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com storage.googleapis.com

step "3/8 Cloud SQL (MySQL 8.0, ${REGION})"
if ! gcloud sql instances describe "$INSTANCE" >/dev/null 2>&1; then
  gcloud sql instances create "$INSTANCE" --database-version=MYSQL_8_0 --region="$REGION" --tier="$TIER" \
    --storage-size=10GB --storage-auto-increase --backup-start-time=18:00 --enable-bin-log \
    --database-flags=character_set_server=utf8mb4,default_time_zone=+09:00
fi
# DB가 이미 있으면 처음 설치가 아니다(앱 서비스만 지워졌거나 조회가 실패한 경우 등). 덮기 전에 멈춘다
if gcloud sql databases describe "$DB" --instance="$INSTANCE" >/dev/null 2>&1; then
  [ "${REIMPORT:-}" = 1 ] || { echo "DB($DB)가 이미 있어 처음 설치로 덮지 않고 멈춥니다. 앱만 올리려면 --deploy-only, 정말 다시 올리려면 REIMPORT=1 을 앞에 붙이세요(먼저 백업을 만듭니다)."; exit 1; }
else
  gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
fi
if ! gcloud secrets describe intranet-db-pass >/dev/null 2>&1; then
  openssl rand -base64 24 | tr -d '\n' | gcloud secrets create intranet-db-pass --data-file=- --replication-policy=automatic
fi
DB_PASS="$(gcloud secrets versions access latest --secret=intranet-db-pass)"
if gcloud sql users list --instance="$INSTANCE" --format='value(name)' | grep -qx "$DB_USER"; then
  gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --password="$DB_PASS" >/dev/null
else
  gcloud sql users create "$DB_USER" --host=% --instance="$INSTANCE" --password="$DB_PASS"
fi
gcloud secrets describe intranet-session >/dev/null 2>&1 \
  || openssl rand -base64 48 | tr -d '\n' | gcloud secrets create intranet-session --data-file=- --replication-policy=automatic

step "4/8 덤프 가져오기 (같은 이름의 옛 표는 덮어씀, 새 표 app_*는 그대로)"
gcloud storage buckets describe "$BUCKET" >/dev/null 2>&1 \
  || gcloud storage buckets create "$BUCKET" --location="$REGION" --uniform-bucket-level-access
SQL_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${SQL_SA}" --role=roles/storage.objectViewer --condition=None >/dev/null
if [[ "$DUMP" == gs://* ]]; then OBJ="$DUMP"; else OBJ="$BUCKET/$(basename "$DUMP")"; gcloud storage cp "$DUMP" "$OBJ"; fi
# 구버전(cafe24) 자료 파일은 표를 덮기 전에 받아 지문까지 확인한다. 다시 올리기(REIMPORT)인데 없거나 다르면
# 덮은 뒤 2025·2026 자료가 빠진 채 끝나므로 아무것도 바꾸지 않고 멈춘다(처음 설치는 파일이 아직 없을 수 있어 알리기만)
CAFE24_SHA="$(sed -n 's/^export const CAFE24_SHA256 = "\([0-9a-f]\{64\}\)";$/\1/p' "$APP_DIR/scripts/cafe24.ts")"
[ -n "$CAFE24_SHA" ] || { echo "scripts/cafe24.ts에서 구버전 자료 내용 지문을 읽지 못했습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
PROXY_PID=
# 어떤 길로 끝나든 업체 계좌가 든 임시 파일을 지우고 연결 도구를 끈다(뒤에서 trap 을 다시 걸면 앞 것이 덮이므로 한 번만 건다)
trap 'rm -f /tmp/cafe24-import.sql; [ -n "$PROXY_PID" ] && kill $PROXY_PID 2>/dev/null || true' EXIT
HAVE_CAFE24=0
if gcloud storage cp "$BUCKET/cafe24/import.sql.keep" /tmp/cafe24-import.sql >/dev/null 2>&1; then
  [ "$(sha256sum /tmp/cafe24-import.sql | cut -d' ' -f1)" = "$CAFE24_SHA" ] \
    || { echo "버킷의 구버전 자료 파일 지문이 다릅니다. bash deploy/upload-cafe24.sh $PROJECT_ID 로 다시 올린 뒤 실행하세요. 아무것도 바꾸지 않았습니다."; exit 1; }
  HAVE_CAFE24=1
elif [ "${REIMPORT:-}" = 1 ]; then
  echo "버킷에 구버전 자료 파일이 없습니다. bash deploy/upload-cafe24.sh $PROJECT_ID 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다."; exit 1
fi
if [ "${REIMPORT:-}" = 1 ]; then
  echo "다시 올리기 전에 Cloud SQL 백업을 만듭니다(되돌릴 때: 콘솔 > SQL > 백업)."
  gcloud sql backups create --instance="$INSTANCE" --description="setup-gcp REIMPORT 전 $(date +%Y%m%d-%H%M)"
fi
gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB" --quiet

step "5/8 새 표·비밀번호 해시 (Cloud SQL Auth Proxy로 접속)"
PROXY="$(command -v cloud-sql-proxy || true)"
if [ -z "$PROXY" ]; then
  curl -fsSL -o /tmp/cloud-sql-proxy https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.linux.amd64
  chmod +x /tmp/cloud-sql-proxy; PROXY=/tmp/cloud-sql-proxy
fi
"$PROXY" --gcloud-auth --port 3307 "$CONN" >/tmp/cloud-sql-proxy.log 2>&1 &
PROXY_PID=$!
for _ in $(seq 1 30); do (echo > /dev/tcp/127.0.0.1/3307) 2>/dev/null && break; sleep 1; done
cd "$APP_DIR"
[ -d node_modules ] || npm ci --no-audit --no-fund
DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER="$DB_USER" DB_PASSWORD="$DB_PASS" DB_NAME="$DB" npx tsx scripts/migrate.ts --rehash-all --after-import

step "6/8 옮긴 데이터 지문 대조"
MYSQL_PWD="$DB_PASS" mysql -h127.0.0.1 -P3307 -u"$DB_USER" --batch --skip-column-names "$DB" < deploy/fingerprint.sql > /tmp/target.fingerprint.txt
if diff <(tr -d '\r' < "$FP") /tmp/target.fingerprint.txt; then
  echo "지문 일치: 표 10개의 건수·금액 합계·결재 수가 원본과 같습니다."
else
  echo "지문이 다릅니다. 위 차이를 확인하세요. 배포는 하지 않고 멈춥니다."; exit 1
fi
# 덤프를 다시 올리면 구버전(cafe24) 자료도 지워지므로 지문 대조 뒤에 다시 넣는다(--replaced: 번호 기록을 새로 하고 붙은 기록을 옮김)
# 자료 파일은 저장소에 없고 버킷에만 있다(deploy/upload-cafe24.sh). 없으면 넣지 않고 알리기만 한다
# 업체 계좌가 든 파일이라 실패해 멈춰도 지워지게 한다
if [ "$HAVE_CAFE24" = 1 ]; then
  CAFE24_SQL=/tmp/cafe24-import.sql DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER="$DB_USER" DB_PASSWORD="$DB_PASS" DB_NAME="$DB" npx tsx scripts/cafe24.ts --manual --replaced
  rm -f /tmp/cafe24-import.sql
else
  echo "버킷에 구버전 자료 파일이 없어 넣지 않았습니다. bash deploy/upload-cafe24.sh $PROJECT_ID 로 올리면 자동 가져오기 다음 회차(15분 안)가 넣습니다."
fi
fi

step "7/8 Cloud Run 권한"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUN_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
# 새 프로젝트는 소스 빌드도 이 기본 계정으로 돌아서 빌드 권한(소스 버킷 읽기·이미지 올리기·로그)이 따로 필요하다
for ROLE in roles/cloudsql.client roles/secretmanager.secretAccessor roles/cloudbuild.builds.builder; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${RUN_SA}" --role="$ROLE" --condition=None >/dev/null
done

step "8/8 Cloud Run 배포"
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
deploy() {
  gcloud run deploy "$SERVICE" --source "$APP_DIR" --region="$REGION" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --update-secrets="SESSION_SECRET=intranet-session:latest,DB_PASSWORD=intranet-db-pass:latest" \
    --min-instances=0 --max-instances=2 --memory=512Mi --allow-unauthenticated --quiet
}
if ! deploy; then
  echo "배포가 실패했습니다. 방금 준 권한이 퍼지는 데 1~2분 걸릴 수 있어 90초 뒤 한 번 더 시도합니다."
  sleep 90
  deploy
fi
# 자동 배포(.github/workflows/deploy-intranet.yml)가 시험 접속에서 멈추면 접속이 이전 버전에 묶여 있다. 손으로 배포할 때는 바로 새 버전으로 넘긴다
gcloud run services update-traffic "$SERVICE" --region="$REGION" --to-latest --quiet >/dev/null
URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
echo; echo "완료: $URL"
echo "옛 인트라넷과 같은 아이디·비밀번호로 로그인됩니다."
[ -n "$DUMP" ] && echo "데이터 시점: $(basename "$DUMP")" || true
