#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 구버전 인트라넷(cys801031.cafe24.com) 2025·2026 자료를 새 인트라넷 DB에 넣는다.
#   bash deploy/import-cafe24.sh <PROJECT_ID>
# - 넣기 전에 Cloud SQL 백업을 하나 만든다(되돌릴 때 쓴다).
# - 이미 들어 있으면 아무것도 바꾸지 않는다. 지우는 일은 하지 않는다.
# - 끝에 "기대/실제/판정" 표가 나온다. 모두 '일치'여야 한다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; INSTANCE="${INSTANCE:-plant8-intranet-db}"; DB=PLANT8_INTRANET; DB_USER=intranet
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SQL="$APP_DIR/deploy/cafe24/import.sql"
step() { echo; echo "■ $*"; }
[ -f "$SQL" ] || { echo "넣을 파일이 없습니다: $SQL"; exit 1; }
gcloud config set project "$PROJECT_ID" >/dev/null

step "1/3 넣기 전 백업"
gcloud sql backups create --instance="$INSTANCE" --description="cafe24 자료 넣기 전 $(date +%Y-%m-%d_%H%M)"

step "2/3 DB 접속 (Cloud SQL Auth Proxy)"
DB_PASS="$(gcloud secrets versions access latest --secret=intranet-db-pass)"
PROXY="$(command -v cloud-sql-proxy || true)"
if [ -z "$PROXY" ]; then
  curl -fsSL -o /tmp/cloud-sql-proxy https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.linux.amd64
  chmod +x /tmp/cloud-sql-proxy; PROXY=/tmp/cloud-sql-proxy
fi
"$PROXY" --gcloud-auth --port 3307 "$CONN" >/tmp/cloud-sql-proxy.log 2>&1 &
PROXY_PID=$!
trap 'kill $PROXY_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do (echo > /dev/tcp/127.0.0.1/3307) 2>/dev/null && break; sleep 1; done

step "3/3 구버전 자료 넣기"
if MYSQL_PWD="$DB_PASS" mysql -h127.0.0.1 -P3307 -u"$DB_USER" --default-character-set=utf8mb4 --table "$DB" < "$SQL" | tee /tmp/cafe24-result.txt; then
  if grep -q '다름' /tmp/cafe24-result.txt; then
    echo; echo "확인표에 '다름'이 있습니다. 이 화면을 그대로 알려 주세요."; exit 1
  fi
  echo; echo "완료: 확인표가 모두 '일치'입니다."
else
  echo; echo "넣지 못했습니다(아무것도 바뀌지 않았습니다). 위 오류를 그대로 알려 주세요."; exit 1
fi
