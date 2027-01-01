#!/bin/bash
# 브라우저로 실제로 눌러 보는 시험(press.js): 가짜 자료 채우기 → 앱 켜기 → 시험 → 켠 앱 끄기. 쓰는 법은 ../README.md 「검증」.
# DB_NAME 의 업무 자료를 모두 지우고 가짜 자료로 채운다(manuals/src/seed-fake.ts. 이 컴퓨터의 시험 DB 에서만 돈다)
set -euo pipefail
cd "$(dirname "$0")/.."
# .env.local 의 DB 를 모르고 지우지 않게, 비워도 되는 DB 이름을 꼭 적게 한다
: "${DB_NAME:?비워도 되는 시험 DB 이름을 적어 주세요. 예: DB_NAME=PRESS npm run test:press}"
PORT="${PORT:-4390}"
TMP="$(mktemp -d)"
export DB_NAME PORT NODE_PATH="${NODE_PATH:-$(npm root -g)}" MANUAL_URL="http://localhost:$PORT" MANUAL_CLOCK="$TMP/clock" FILE_DIR="$TMP/files"
export SESSION_SECRET=press-only-key-press-only-key-0000 SMTP_HOST= FILE_BUCKET=
APP=""
stop() {
  if [ -n "$APP" ]; then kill -- "-$APP" 2>/dev/null || true; wait "$APP" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
trap stop EXIT
trap 'exit 130' INT TERM

if curl -s -o /dev/null "$MANUAL_URL/login"; then echo "포트 $PORT 에 다른 앱이 켜져 있습니다. 끄거나 PORT 를 바꿔 주세요."; exit 1; fi
# 만들어 둔 앱이 지금 코드보다 오래됐으면 다시 만든다
if [ ! -f .next/BUILD_ID ] || [ -n "$(find src next.config.ts package-lock.json -newer .next/BUILD_ID -print -quit)" ]; then npm run build; fi
npx tsx manuals/src/seed-fake.ts

rm -rf press/out; mkdir -p press/out "$FILE_DIR"
echo 2026-12-31 > "$MANUAL_CLOCK" # 가짜 자료의 날짜에 맞춘 오늘(manuals/src/README.md)
NODE_OPTIONS="--require $PWD/manuals/src/cap/clock.js" setsid npm start > press/out/app.log 2>&1 &
APP=$!
curl -s -o /dev/null --retry 60 --retry-delay 1 --retry-all-errors "$MANUAL_URL/login" || { tail -20 press/out/app.log; echo "앱이 켜지지 않았습니다."; exit 1; }
node press/press.js
