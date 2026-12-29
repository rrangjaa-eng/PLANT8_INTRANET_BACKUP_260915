#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 새 GCP 프로젝트에 DB를 만들고 옛 인트라넷 덤프를 올린 뒤 새 인트라넷을 배포한다.
# 덤프 올리기(1~6단계)는 처음 설치할 때 한 번만 한다. 새 인트라넷이 이미 돌고 있으면 멈춘다
# (다시 올리면 새 인트라넷에서 입력한 자료가 사라지고 바꾼 비밀번호가 옛 것으로 돌아간다).
# 앱만 다시 올릴 때는 --deploy-only, 예전 인트라넷 자료로 다시 바꿀 때는 전환(시스템 설정 > 자료 가져오기·전환, 또는 deploy/cutover.sh).
# 이미 돌고 있는 DB를 덤프로 다시 덮는 길은 전환 하나뿐이다: 전환은 백업·지문 확인·시험 자료 정리·계좌·비밀번호·구버전 자료를 모두 다룬다.
# (예전의 REIMPORT=1 다시 올리기는 이 정리를 건너뛰어 없앴다. , 사용자 결정 12-17)
#
#   bash deploy/setup-gcp.sh <PROJECT_ID>                          EC2에서 바로 올린 최신 덤프 사용(prepare-ec2-upload.sh)
#   bash deploy/setup-gcp.sh <PROJECT_ID> <덤프.sql.gz> <지문.txt>  내려받은 파일이나 gs:// 경로 사용(덤프 이름에 뜬 한국 시각 YYMMDD_HHMM 이 있어야 한다)
#   bash deploy/setup-gcp.sh <PROJECT_ID> --deploy-only            DB는 그대로 두고 권한·배포(7~8단계)만 다시
#
# 지역·이름 등은 deploy/config.env 한 곳. 바꿀 수 있는 값(환경 변수): TIER(처음 만들 때 DB 크기, 기본 db-g1-small)
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; DUMP="${2:-}"; FP="${3:-}"
DEPLOY_ONLY=0
if [ "$DUMP" = "--deploy-only" ]; then DEPLOY_ONLY=1; DUMP=""; fi
TIER="${TIER:-db-g1-small}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
PROXY_PID=
# 어떤 길로 끝나든 업체 계좌가 든 임시 파일을 지우고, 연결 도구를 끄고, 운영 잠금을 푼다(뒤에서 trap 을 다시 걸면 앞 것이 덮이므로 한 번만 건다)
trap 'rm -f /tmp/cafe24-import.sql; [ -z "$PROXY_PID" ] || kill $PROXY_PID 2>/dev/null || true; lock_drop' EXIT
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
step() { echo; echo "■ $*"; }

# 처음 설치가 도중에 멈춘 상태(표시 INSTALL_DB, common.sh): DB 가 비었거나 원본과 다를 수 있어 그 DB 로 배포하지 않는다
half() {
  echo "처음 설치가 도중에 멈췄습니다. DB($DB)가 비었거나 원본과 다를 수 있어 배포하지 않습니다."
  echo "  원인을 고친 뒤 반쯤 만든 DB를 지우고 처음부터 다시 하세요: gcloud sql databases delete $DB --instance=$INSTANCE"
  echo "  그다음: bash deploy/setup-gcp.sh $PROJECT_ID (처음 준 덤프 인자가 있으면 그대로)"
  exit 1
}
if [ "$DEPLOY_ONLY" = 1 ]; then
  gcloud config set project "$PROJECT_ID" >/dev/null
  if db_exists "$INSTALL_DB"; then half; fi
  echo "DB는 건드리지 않고 7~8단계(권한·배포)만 실행합니다."
else
if [ -z "$DUMP" ]; then
  [ -f "$HOME/.intranet-upload" ] || { echo "EC2에서 올린 덤프 정보가 없습니다. 먼저 deploy/prepare-ec2-upload.sh를 실행하세요."; exit 1; }
  # shellcheck disable=SC1091
  . "$HOME/.intranet-upload"
fi
# 가져오기 작업이 이 덤프를 가리킬 이름(UTC 시각, src/lib/syncDump.ts). 뜬 때는 덤프 파일 이름의 한국 시각에서만 얻는다.
# 파일 수정 시각이나 지금 시각으로 짐작하면 실제보다 늦게 적혀, 그사이 올라온 덤프를 「이미 반영한 것보다 오래됨」으로 보고 받지 않는다
DUMP_STAMP=""
if [[ "$(basename "$DUMP")" =~ ([0-9]{2})([0-9]{2})([0-9]{2})_([0-9]{2})([0-9]{2}) ]]; then
  DUMP_STAMP="$(date -u -d "20${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]} ${BASH_REMATCH[4]}:${BASH_REMATCH[5]} +0900" +%Y%m%dT%H%M%SZ 2>/dev/null)" || DUMP_STAMP=""
fi
[ -n "$DUMP_STAMP" ] || { echo "덤프 파일 이름에서 뜬 때를 알 수 없습니다: $DUMP"
  echo "  이름을 intranet_YYMMDD_HHMM.sql.gz 꼴(덤프를 뜬 한국 시각)로 바꾼 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다."; exit 1; }
if [[ "$DUMP" == gs://* ]]; then
  gcloud storage ls "$DUMP" >/dev/null 2>&1 || { echo "버킷에 덤프가 아직 없습니다: $DUMP (EC2에서 '완료'가 나왔는지 확인하세요)"; exit 1; }
  gcloud storage cp "$FP" /tmp/source.fingerprint.txt >/dev/null && FP=/tmp/source.fingerprint.txt
else
  [ -f "$DUMP" ] && gzip -t "$DUMP" || { echo "덤프 파일이 없거나 깨졌습니다: $DUMP"; exit 1; }
  # 뒤에서 앱 폴더로 옮겨 간 뒤에도 여기서 확인한 그 파일을 쓰게 절대 경로로 고정한다
  DUMP="$(realpath "$DUMP")"
fi
[ -f "$FP" ] || { echo "지문 파일이 없습니다: $FP"; exit 1; }
FP="$(realpath "$FP")"
echo "덤프: $DUMP"

step "1/8 프로젝트·결제 확인"
gcloud config set project "$PROJECT_ID" >/dev/null
already() {
  echo "$1 아무것도 바꾸지 않았습니다."
  echo "  앱만 다시 올리기:              bash deploy/setup-gcp.sh $PROJECT_ID --deploy-only"
  echo "  예전 인트라넷 자료로 다시 바꾸기: 시스템 설정 > 자료 가져오기·전환 > 전환 예약 (또는 bash deploy/cutover.sh $PROJECT_ID)"
  exit 1
}
[ -z "${REIMPORT:-}" ] || already "REIMPORT 는 없앴습니다(덤프를 다시 덮는 길은 전환 하나)."
if gexists gcloud run services describe "$SERVICE" --region="$REGION"; then
  already "새 인트라넷($SERVICE)이 이미 돌고 있어 처음 설치를 하지 않고 멈춥니다."
fi
BILLING="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' 2>/dev/null || echo unknown)"
if [ "$BILLING" = "False" ]; then
  echo "이 프로젝트에 결제 계정이 연결되어 있지 않습니다. 콘솔 > 결제에서 연결한 뒤 다시 실행하세요."; exit 1
fi
[ "$BILLING" = "True" ] || echo "결제 연결 여부를 확인하지 못했습니다. 다음 단계에서 막히면 결제 연결부터 확인하세요." 

step "2/8 API 켜기"
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com storage.googleapis.com

step "3/8 Cloud SQL (${DB_VERSION}, ${REGION})"
if ! gexists gcloud sql instances describe "$INSTANCE"; then
  gcloud sql instances create "$INSTANCE" --database-version="$DB_VERSION" --region="$REGION" --tier="$TIER" \
    --storage-size=10GB --storage-auto-increase --backup-start-time=18:00 --enable-bin-log \
    --database-flags=character_set_server=utf8mb4,default_time_zone=+09:00
fi
# DB가 이미 있으면 처음 설치가 아니다(앱 서비스만 지워진 경우 등). 덮기 전에 멈춘다
if db_exists "$DB"; then
  if db_exists "$INSTALL_DB"; then half; fi
  already "DB($DB)가 이미 있어 처음 설치로 덮지 않고 멈춥니다."
fi
db_exists "$INSTALL_DB" || gcloud sql databases create "$INSTALL_DB" --instance="$INSTANCE"
gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
if ! gexists gcloud secrets describe "$SECRET_DB_PASS"; then
  openssl rand -base64 24 | tr -d '\n' | gcloud secrets create "$SECRET_DB_PASS" --data-file=- --replication-policy=automatic
fi
DB_PASS="$(db_pass)"
if gcloud sql users list --instance="$INSTANCE" --format='value(name)' | grep -qx "$DB_USER"; then
  gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --password="$DB_PASS" >/dev/null
else
  gcloud sql users create "$DB_USER" --host=% --instance="$INSTANCE" --password="$DB_PASS"
fi
gexists gcloud secrets describe "$SECRET_SESSION" \
  || openssl rand -base64 48 | tr -d '\n' | gcloud secrets create "$SECRET_SESSION" --data-file=- --replication-policy=automatic

step "4/8 덤프 가져오기 (같은 이름의 옛 표는 덮어씀, 새 표 app_*는 그대로)"
gexists gcloud storage buckets describe "$BUCKET" \
  || gcloud storage buckets create "$BUCKET" --location="$REGION" --uniform-bucket-level-access
SQL_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${SQL_SA}" --role=roles/storage.objectViewer --condition=None >/dev/null
# 덤프는 그대로 실행하지 않고 걸러서(scripts/dumpGuard.ts, 가져오기 작업과 같은 규칙) 올린 것만 가져온다
(cd "$APP_DIR" && { [ -d node_modules ] || npm ci --no-audit --no-fund; })
LOCAL_DUMP=/tmp/source-dump.sql.gz
if [[ "$DUMP" == gs://* ]]; then gcloud storage cp "$DUMP" "$LOCAL_DUMP" >/dev/null; else cp "$DUMP" "$LOCAL_DUMP"; fi
(cd "$APP_DIR" && npx tsx scripts/guard-dump.ts "$LOCAL_DUMP" /tmp/guarded-dump.sql.gz "$DB") || exit 1
OBJ="$BUCKET/migrate/guarded-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
gcloud storage cp /tmp/guarded-dump.sql.gz "$OBJ"
rm -f "$LOCAL_DUMP" /tmp/guarded-dump.sql.gz
# 구버전(cafe24) 자료 파일은 덤프를 올리기 전에 받아 지문까지 확인한다(처음 설치는 파일이 아직 없을 수 있어 알리기만)
CAFE24_SHA="$(sed -n 's/^export const CAFE24_SHA256 = "\([0-9a-f]\{64\}\)";$/\1/p' "$APP_DIR/scripts/cafe24.ts")"
[ -n "$CAFE24_SHA" ] || { echo "scripts/cafe24.ts에서 구버전 자료 내용 지문을 읽지 못했습니다."; half; }
CAFE24_OBJ="$(sed -n 's/^export const CAFE24_OBJECT = "\([^"]*\)";$/\1/p' "$APP_DIR/scripts/cafe24.ts")"
[ -n "$CAFE24_OBJ" ] || { echo "scripts/cafe24.ts에서 구버전 자료 이름을 읽지 못했습니다."; half; }
HAVE_CAFE24=0
if gexists gcloud storage objects describe "$BUCKET/$CAFE24_OBJ"; then
  gcloud storage cp "$BUCKET/$CAFE24_OBJ" /tmp/cafe24-import.sql >/dev/null
  [ "$(sha256sum /tmp/cafe24-import.sql | cut -d' ' -f1)" = "$CAFE24_SHA" ] \
    || { echo "버킷의 구버전 자료 파일 지문이 다릅니다. bash deploy/upload-cafe24.sh $PROJECT_ID 로 다시 올리세요."; half; }
  HAVE_CAFE24=1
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
DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER="$DB_USER" DB_PASSWORD="$DB_PASS" DB_NAME="$DB" npx tsx scripts/migrate.ts --rehash-all --after-import --imported-dump="sync/$DUMP_STAMP.fp.txt"

step "6/8 옮긴 데이터 지문 대조"
MYSQL_PWD="$DB_PASS" mysql -h127.0.0.1 -P3307 -u"$DB_USER" --batch --skip-column-names "$DB" < deploy/fingerprint.sql > /tmp/target.fingerprint.txt
if diff <(tr -d '\r' < "$FP") /tmp/target.fingerprint.txt; then
  echo "지문 일치: 표 10개의 건수·금액 합계·결재 수가 원본과 같습니다."
else
  echo "지문이 다릅니다. 위 차이를 확인하세요. 배포는 하지 않고 멈춥니다."; half
fi
# 자동 가져오기가 견줄 기준: 원본과 같다고 확인한 이 덤프를 버킷 keep/ 에 둔다(반영한 덤프를 두는 곳, sync-job.ts keepDump 와 같은 이름·차례).
# 「이 덤프까지 반영함」은 5단계가 DB 에 적었다. 기준이 없으면 가져오기는 첫 회차부터 멈춘다
{ gcloud storage cp "$DUMP" "$BUCKET/keep/$DUMP_STAMP.sql.gz" && gcloud storage cp "$FP" "$BUCKET/keep/$DUMP_STAMP.fp.txt"; } >/dev/null \
  || { echo "가져오기의 기준이 될 덤프를 버킷에 남기지 못했습니다."; half; }
gcloud sql databases delete "$INSTALL_DB" --instance="$INSTANCE" --quiet
# 구버전(cafe24) 자료는 지문 대조 뒤에 넣는다(새 DB라 기록이 없어 넣고 번호를 적는다)
# 자료 파일은 저장소에 없고 버킷에만 있다(deploy/upload-cafe24.sh). 없으면 넣지 않고 알리기만 한다
# 업체 계좌가 든 파일이라 실패해 멈춰도 지워지게 한다
if [ "$HAVE_CAFE24" = 1 ]; then
  CAFE24_SQL=/tmp/cafe24-import.sql DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER="$DB_USER" DB_PASSWORD="$DB_PASS" DB_NAME="$DB" npx tsx scripts/cafe24.ts --manual
  rm -f /tmp/cafe24-import.sql
else
  echo "버킷에 구버전 자료 파일이 없어 넣지 않았습니다. bash deploy/upload-cafe24.sh $PROJECT_ID 로 올리면 자동 가져오기 다음 회차(15분 안)가 넣습니다."
fi
fi

step "7/8 Cloud Run 권한·DB 보호·첨부 파일 버킷"
# 운영에 닿는 첫 변경 전부터 접속을 넘길 때까지 운영 잠금을 쥔다(DB 설정·권한을 바꾸거나 5~10분 빌드하는 사이 비밀 바꾸기·되살리기·자동 배포가 끼어들지 않게)
web_account_new
lock_take deploy || exit 1
# 소스 빌드(--source)는 프로젝트 기본 계정으로 돌아서 빌드 권한(소스 버킷 읽기·이미지 올리기·로그)만 준다.
# 웹은 기본 계정이 아니라 웹 전용 계정으로 돈다(비밀 둘·DB 접속·첨부 파일 버킷만. deploy/common.sh web_account·file_bucket_protect)
gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$(run_default_sa)" --role=roles/cloudbuild.builds.builder --condition=None >/dev/null
web_account
# 삭제 보호·백업 보관을 켜고 확인한다. 꺼져 있으면 배포하지 않는다
db_protect >/dev/null
check_db_protection
# 첨부 파일 버킷도 같은 값으로 맞추고 확인한다. 준비가 안 됐으면 배포하지 않는다
file_bucket_protect
file_bucket_web_ok
check_file_bucket

step "8/8 Cloud Run 배포"
# 배포 옵션은 deploy/common.sh의 deploy_service 한 곳(자동 배포와 같음). 손으로 처음 만들 때만 공개 접속을 연다
deploy() { deploy_service --source "$APP_DIR" --allow-unauthenticated; }
OK=1
if ! deploy; then
  echo "배포가 실패했습니다. 방금 준 권한이 퍼지는 데 1~2분 걸릴 수 있어 90초 뒤 한 번 더 시도합니다."
  sleep "${DEPLOY_WAIT_SEC:-90}"
  deploy || OK=0
fi
# 자동 배포(.github/workflows/deploy-intranet.yml)가 시험 접속에서 멈추면 접속이 이전 버전에 묶여 있다. 손으로 배포할 때는 바로 새 버전으로 넘긴다
[ "$OK" = 0 ] || shift_traffic >/dev/null || OK=0
# 자동 가져오기·예전 서버 덤프 받는 곳도 지금 접속을 받는 웹과 같은 버전으로(처음 설치면 아직 없어 건너뜀).
# 앞이 실패했어도 부른다: 답만 끊기고 접속은 넘어갔을 수 있다
follow_web || OK=0
[ "$OK" = 1 ] || { echo "배포를 마치지 못했습니다. 위 까닭을 본 뒤 bash deploy/setup-gcp.sh $PROJECT_ID --deploy-only 를 다시 돌리세요."; exit 1; }
URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
echo; echo "완료: $URL"
echo "옛 인트라넷과 같은 아이디·비밀번호로 로그인됩니다."
[ -n "$DUMP" ] && echo "데이터 시점: $(basename "$DUMP")" || true
