#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 구버전 인트라넷(cys801031.cafe24.com) 2025·2026 자료를 새 인트라넷 DB에 넣는다.
#   bash deploy/import-cafe24.sh <PROJECT_ID>
# - 넣기 전에 Cloud SQL 백업을 하나 만든다(되돌릴 때 쓴다).
# - 이미 들어 있으면 아무것도 바꾸지 않는다. 지우는 일은 하지 않는다.
# - 끝에 "기대/실제/판정" 표가 나온다. 모두 '일치'여야 한다.
# - 자료 파일은 저장소에 없고 버킷(cafe24/import.sql.keep)에서 받는다. 처음 한 번 deploy/upload-cafe24.sh로 올려 둔다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; INSTANCE="${INSTANCE:-plant8-intranet-db}"; DB=PLANT8_INTRANET; DB_USER=intranet
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
SQL=/tmp/cafe24-import.sql
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null
gcloud storage cp "gs://${PROJECT_ID}-intranet-migrate/cafe24/import.sql.keep" "$SQL" >/dev/null \
  || { echo "버킷에 구버전 자료 파일이 없습니다. 먼저 bash deploy/upload-cafe24.sh $PROJECT_ID"; exit 1; }
trap 'rm -f "$SQL"' EXIT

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
trap 'kill $PROXY_PID 2>/dev/null || true; rm -f "$SQL"' EXIT
for _ in $(seq 1 30); do (echo > /dev/tcp/127.0.0.1/3307) 2>/dev/null && break; sleep 1; done

step "3/3 구버전 자료 넣기"
if MYSQL_PWD="$DB_PASS" mysql -h127.0.0.1 -P3307 -u"$DB_USER" --default-character-set=utf8mb4 --table "$DB" < "$SQL" | tee /tmp/cafe24-result.txt; then
  if grep -q '멈춤' /tmp/cafe24-result.txt; then
    echo; echo "구버전 자료 일부만 들어 있어 넣지 않았습니다(아무것도 바뀌지 않았습니다). 이 화면을 그대로 알려 주세요."; exit 1
  fi
  if grep -q '다름' /tmp/cafe24-result.txt; then
    echo; echo "확인표에 '다름'이 있습니다. 이 화면을 그대로 알려 주세요."; exit 1
  fi
  echo; echo "완료: 확인표가 모두 '일치'입니다."
else
  echo; echo "넣지 못했습니다(아무것도 바뀌지 않았습니다). 위 오류를 그대로 알려 주세요."; exit 1
fi
