#!/usr/bin/env bash
# 넘어가는 날 실행(Cloud Shell). 보통은 화면(시스템 설정 > 자료 가져오기·전환)의 「전환 예약」으로 하고, 이 스크립트는 화면을 쓸 수 없을 때 쓴다.
# 시험 삼아 넣은 자료를 모두 버리고 예전 인트라넷 자료 + 구버전(cafe24) 자료만 남긴 뒤 자동 가져오기를 끈다.
#   bash deploy/cutover.sh <PROJECT_ID>
# 먼저 할 일(이 스크립트가 해 주지 않는다):
#   1) 예전 인트라넷 입력을 멈춘다
#   2) 옛 EC2 브라우저 터미널에서: sudo /usr/local/sbin/plant8-intranet-sync   ("완료" 또는 "변경 없음"이 나와야 한다)
# 이 스크립트가 하는 일:
#   백업 → 예전 인트라넷 자료로 통째로 바꾸기(지문 대조) → 구버전 자료 다시 넣기 → 자동 가져오기 끄기(stop-sync.sh)
# 남길 것 고르기(기본값):
#   KEEP_SETTINGS=1   시스템 설정(관리자 설정값)을 둔다            (0이면 지움)
#   KEEP_PASSWORDS=0  비밀번호를 예전 인트라넷 것으로 맞춘다        (1이면 새 인트라넷에서 바꾼 비밀번호를 둠)
#   KEEP_ACCOUNTS=1   업체의 은행·계좌번호·예금주(나누고 채운 값)를 둔다 (0이면 예전 칸에서 다시 나눔)
#   KEEP_LOGS=0       결재·변경·메일 기록과 번호 발번 기록을 지운다  (1이면 둠. 시험 흔적이 남는다)
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; INSTANCE="${INSTANCE:-plant8-intranet-db}"; JOB=plant8-intranet-sync
KEEP_SETTINGS="${KEEP_SETTINGS:-1}"; KEEP_PASSWORDS="${KEEP_PASSWORDS:-0}"; KEEP_LOGS="${KEEP_LOGS:-0}"; KEEP_ACCOUNTS="${KEEP_ACCOUNTS:-1}"
HERE="$(cd "$(dirname "$0")" && pwd)"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null
gcloud run jobs describe "$JOB" --region="$REGION" >/dev/null 2>&1 || { echo "동기화 작업($JOB)이 없습니다. 먼저 bash deploy/setup-sync.sh $PROJECT_ID 를 실행하세요."; exit 1; }

echo "새 인트라넷에서 지금까지 입력·수정한 자료가 모두 사라지고, 예전 인트라넷 자료와 구버전 자료만 남습니다."
echo "설정 $([ "$KEEP_SETTINGS" = 0 ] && echo 지움 || echo 유지) · 비밀번호 $([ "$KEEP_PASSWORDS" = 1 ] && echo 유지 || echo '예전 것으로') · 기록 $([ "$KEEP_LOGS" = 1 ] && echo 유지 || echo 지움) · 업체 계좌 $([ "$KEEP_ACCOUNTS" = 0 ] && echo '예전 것으로' || echo 유지)"
echo "예전 인트라넷 입력을 멈추고 EC2에서 마지막 업로드를 했는지 확인하세요."
read -r -p "계속하려면 '전환'이라고 입력하세요: " ANSWER
[ "$ANSWER" = "전환" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }

step "1/2 백업 → 예전 인트라넷 자료로 통째로 바꾸고 구버전 자료 다시 넣기"
gcloud run jobs execute "$JOB" --region="$REGION" --wait \
  --update-env-vars="FULL_REPLACE=1,KEEP_SETTINGS=${KEEP_SETTINGS},KEEP_PASSWORDS=${KEEP_PASSWORDS},KEEP_LOGS=${KEEP_LOGS},KEEP_ACCOUNTS=${KEEP_ACCOUNTS}" \
  || { echo; echo "실패했습니다. 자동 가져오기는 끄지 않았습니다. 작업 기록(Cloud Run > 작업 > $JOB > 로그)의 글자를 그대로 알려 주세요."; exit 1; }

step "2/2 자동 가져오기 끄기"
bash "$HERE/stop-sync.sh" "$PROJECT_ID"
echo
echo "끝났습니다. 이제 새 인트라넷에 입력을 시작해도 됩니다."
