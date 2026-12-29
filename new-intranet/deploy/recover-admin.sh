#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 관리팀 계정 복구.
# 관리팀 계정이 하나도 없거나, 비밀번호를 모두 잊었거나, 모두 잠겨(5번 연달아 틀림) 직원 현황·시스템 설정·변경 기록에 아무도 못 들어갈 때만 쓴다.
#
#   bash deploy/recover-admin.sh <PROJECT_ID> <아이디>
#
# 그 아이디가 있으면 관리팀으로 되돌리고 새 비밀번호를 정한다. 그 계정의 로그인 잠금도 풀린다. 없으면 관리팀 계정을 새로 만든다.
# 다른 직원·자료는 건드리지 않는다. 전환이 예약·진행 중이거나 DB를 되살리는 중이면 하지 않는다. 한 일은 변경 기록에 「복구 명령」으로 남는다. 다시 배포할 필요는 없다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; LOGIN_ID="${2:?아이디 (예: manage)}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "「${LOGIN_ID}」 계정을 관리팀 계정으로 만들고(있으면 되돌리고) 비밀번호를 새로 정합니다."
read -r -p "계속하려면 yes 를 적고 Enter: " OK
[ "$OK" = "yes" ] || { echo "그만둡니다. 바뀐 것은 없습니다."; exit 1; }
IFS= read -r -s -p "새 비밀번호(8자 이상, 화면에 보이지 않습니다): " P1; echo
IFS= read -r -s -p "한 번 더: " P2; echo
[ "$P1" = "$P2" ] || { echo "두 번 적은 비밀번호가 다릅니다. 바뀐 것은 없습니다."; exit 1; }
[ "${#P1}" -ge 8 ] || { echo "비밀번호는 8자 이상으로 해 주세요. 바뀐 것은 없습니다."; exit 1; }

gcloud config set project "$PROJECT_ID" >/dev/null
# 비밀 바꾸기·되살리기가 도는 사이에 하지 않는다. 비밀번호는 가장 새 판이 아니라 지금 운영 웹이 쓰는 판을 읽는다(바꾸기가 도중에 멈췄으면 새 판은 아직 DB 에 없다)
PROXY_PID=
trap '[ -z "$PROXY_PID" ] || kill $PROXY_PID 2>/dev/null || true; lock_drop' EXIT
lock_take setup || exit 1
DB_PASS="$(db_pass)" || { echo "운영 웹이 쓰는 DB 비밀번호를 읽지 못했습니다. 바뀐 것은 없습니다."; exit 1; }
PROXY="$(command -v cloud-sql-proxy || true)"
if [ -z "$PROXY" ]; then
  curl -fsSL -o /tmp/cloud-sql-proxy https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.linux.amd64
  chmod +x /tmp/cloud-sql-proxy; PROXY=/tmp/cloud-sql-proxy
fi
"$PROXY" --gcloud-auth --port 3307 "$CONN" >/tmp/cloud-sql-proxy.log 2>&1 &
PROXY_PID=$!
UP=0
for _ in $(seq 1 30); do if (echo > /dev/tcp/127.0.0.1/3307) 2>/dev/null; then UP=1; break; fi; sleep 1; done
[ "$UP" = 1 ] || { echo "DB에 연결하지 못했습니다. 바뀐 것은 없습니다. (/tmp/cloud-sql-proxy.log 확인)"; exit 1; }
cd "$APP_DIR"
[ -d node_modules ] || npm ci --no-audit --no-fund
RECOVER_PASS="$P1" DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER="$DB_USER" DB_PASSWORD="$DB_PASS" DB_NAME="$DB" npx tsx scripts/recover-admin.ts "$LOGIN_ID"
