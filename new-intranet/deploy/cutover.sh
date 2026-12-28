#!/usr/bin/env bash
# 넘어가는 날 실행(Cloud Shell). 보통은 화면(시스템 설정 > 자료 가져오기·전환)의 「전환 예약」으로 하고, 이 스크립트는 화면을 쓸 수 없을 때 쓴다.
# 시험 삼아 넣은 자료를 모두 버리고 예전 인트라넷 자료 + 구버전(cafe24) 자료만 남긴다. 자동 가져오기 작업은 끄지 않는다:
# 전환 뒤 30일 동안 예전 인트라넷에 입력이 들어오는지 살피고, 30일 뒤 deploy/stop-sync.sh 로 정리한다(12-17 결정).
#   bash deploy/cutover.sh <PROJECT_ID>
# 절차와 무엇이 남고 지워지는지는 README.md 의 「넘어가는 날(전환)」 한 곳에만 적는다. 실행 전에 그 순서를 따른다.
# 방식은 한 가지다(고르는 값 없음): 시스템 설정·비밀번호·변경 기록·업체 계좌는 남기고, 시험 자료와 거기에 붙은 기록은 비운다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null
gexists gcloud run jobs describe "$JOB" --region="$REGION" || { echo "동기화 작업($JOB)이 없습니다. 먼저 bash deploy/setup-sync.sh $PROJECT_ID 를 실행하세요."; exit 1; }

echo "새 인트라넷에서 지금까지 입력·수정한 자료가 모두 사라지고, 예전 인트라넷 자료와 구버전 자료만 남습니다."
echo "시스템 설정·비밀번호·변경 기록·업체 계좌는 그대로 남고, 이월·회계 원장 대조표·지급예정일·결재 기록은 지워집니다."
echo "실행하는 동안 새 인트라넷은 저장을 받지 않습니다. 이미 전환이 끝난 뒤라면 다시 실행되지 않고 멈춥니다."
echo "예전 인트라넷과 새 인트라넷 입력을 모두 멈추고, 옛 EC2 터미널에서 sudo /usr/local/sbin/plant8-intranet-sync 가 「완료」 또는 「변경 없음」으로 끝났는지 확인하세요."
read -r -p "계속하려면 '전환'이라고 입력하세요: " ANSWER
[ "$ANSWER" = "전환" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }

# 배포·되살리기·비밀 바꾸기와 겹치지 않게 운영 잠금을 쥔다(되살리는 중이면 가져오기 작업이 아무것도 하지 않고 끝나 「끝났습니다」로 보인다)
trap lock_drop EXIT
lock_take setup || exit 1
step "백업 → 예전 인트라넷 자료로 통째로 바꾸고 구버전 자료 다시 넣기"
gcloud run jobs execute "$JOB" --region="$REGION" --wait \
  --update-env-vars="FULL_REPLACE=1" \
  || { echo; echo "실패했습니다. 작업 기록(Cloud Run > 작업 > $JOB > 로그)의 글자를 그대로 알려 주세요."; exit 1; }
echo
echo "끝났습니다. 이제 새 인트라넷에 입력을 시작해도 됩니다."
echo "자동 가져오기 작업은 그대로 두었습니다. 30일 동안 예전 인트라넷에 입력이 들어오는지 15분마다 살핍니다(시스템 설정 > 자료 가져오기·전환)."
echo "$(date -d '+30 days' '+%Y-%m-%d' 2>/dev/null || echo '30일') 이후에 정리합니다: bash deploy/stop-sync.sh $PROJECT_ID"
