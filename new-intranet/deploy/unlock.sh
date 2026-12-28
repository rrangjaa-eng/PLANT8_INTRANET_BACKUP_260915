#!/usr/bin/env bash
# Cloud Shell에서 실행: 도중에 닫힌 작업이 남긴 운영 잠금을 푼다(deploy/common.sh lock_take). 배포·비밀 바꾸기·되살리기가
# 「…가 도는 중이라 시작하지 않습니다」로 멈추는데 실제로 도는 창이나 실행이 없을 때만 쓴다.
#   bash deploy/unlock.sh <PROJECT_ID>
# 자료나 비밀은 건드리지 않는다. 되살리기가 도중에 멈춘 것이면 풀지 않고 restore-db.sh --release 를 안내한다(저장 막기와 함께 풀어야 한다).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
gcloud config set project "$PROJECT_ID" >/dev/null
NOW="$(lock_read)" || { echo "운영 잠금을 확인하지 못했습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
[ -n "$NOW" ] || { echo "잠금이 없습니다. 할 일이 없습니다."; exit 0; }
if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
  echo "DB 되살리기가 끝나지 않았습니다($HOLD_DB 있음). docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 하세요. 풀지 않았습니다."; exit 1
fi
echo "$(_lock_name "${NOW%% *}")가 $(TZ=Asia/Seoul date -d "${NOW#* }" '+%m월 %d일 %H:%M' 2>/dev/null || echo "${NOW#* }")부터 잡고 있습니다."
echo "다른 Cloud Shell 창이나 GitHub Actions 「새 인트라넷 검사·운영 배포」가 정말 돌고 있지 않나요? 풀려면 풀기 라고 적고 Enter:"
read -r OK; [ "$OK" = "풀기" ] || { echo "멈췄습니다. 풀지 않았습니다."; exit 1; }
LOCK_ID="${NOW%% *}"; lock_drop
[ -z "$(lock_read)" ] || exit 1
echo "풀었습니다. 멈췄던 명령을 다시 돌리세요."
