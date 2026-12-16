#!/usr/bin/env bash
# 자동 가져오기(15분마다 예전 인트라넷에서 바뀐 것만 반영)를 끈다.
#   bash deploy/stop-sync.sh <PROJECT_ID>
# 넘어가는 날에는 이것 대신 deploy/cutover.sh 를 쓴다(시험 자료 정리 → 예전 자료로 통째 바꾸기 → 이 스크립트까지 한 번에).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; JOB=plant8-intranet-sync
EC2_SA="intranet-ec2-sync@${PROJECT_ID}.iam.gserviceaccount.com"
gcloud config set project "$PROJECT_ID" >/dev/null

FAIL=0
# 지우기: 있는지 먼저 확인하고, 있는데 못 지우면 "없음"으로 넘기지 않고 실패로 알린다
remove() { # remove <이름> <있는지 확인 명령...> -- <삭제 명령...>
  local label="$1"; shift
  local check=() del=() seen=0
  for a in "$@"; do
    if [ "$a" = "--" ]; then seen=1; continue; fi
    if [ "$seen" = 0 ]; then check+=("$a"); else del+=("$a"); fi
  done
  local out
  if out="$("${check[@]}" 2>&1)"; then
    if "${del[@]}"; then echo "  ${label}: 삭제함"; else echo "  ${label}: 삭제 실패 (아직 남아 있습니다)"; FAIL=1; fi
  elif echo "$out" | grep -qiE "NOT_FOUND|not found|does not exist|Cannot find"; then
    echo "  ${label}: 없음"
  else
    echo "  ${label}: 확인 실패 (권한·네트워크 문제일 수 있습니다)"; echo "$out" | sed 's/^/    /'; FAIL=1
  fi
}

echo "■ 1/3 스케줄러·동기화 작업 삭제"
remove "스케줄러" gcloud scheduler jobs describe "$JOB" --location="$REGION" -- gcloud scheduler jobs delete "$JOB" --location="$REGION" --quiet
# 실행 중인지 알 수 없으면(권한·네트워크 오류) 지우지 않는다. 작업이 이미 없으면 「없음」으로 넘어간다
ERR_FILE="$(mktemp)"; trap 'rm -f "$ERR_FILE"' EXIT
if ! RUNNING="$(gcloud run jobs executions list --job="$JOB" --region="$REGION" --filter='status.completionTime=null' --format='value(name)' 2>"$ERR_FILE")"; then
  if grep -qiE "NOT_FOUND|not found|does not exist|Cannot find" "$ERR_FILE"; then RUNNING=""
  else
    echo "  동기화 작업이 지금 실행 중인지 확인하지 못했습니다(권한·네트워크 문제일 수 있습니다). 지우지 않고 멈춥니다."; sed 's/^/    /' "$ERR_FILE"; exit 1
  fi
fi
if [ -n "$RUNNING" ]; then
  echo "  지금 실행 중인 동기화가 있습니다: $RUNNING"
  echo "  끝난 뒤(보통 5분 안) 이 스크립트를 다시 실행하세요. 실행 중에 지우면 가져오기가 반쯤 된 채 남을 수 있습니다."
  exit 1
fi
remove "동기화 작업" gcloud run jobs describe "$JOB" --region="$REGION" -- gcloud run jobs delete "$JOB" --region="$REGION" --quiet

echo "■ 2/3 받는 곳·업로드 토큰·계정 삭제(EC2에 남은 토큰은 이 순간부터 쓸모없음)"
remove "받는 곳" gcloud run services describe plant8-intranet-sync-upload --region="$REGION" -- gcloud run services delete plant8-intranet-sync-upload --region="$REGION" --quiet
remove "업로드 토큰" gcloud secrets describe intranet-sync-upload-token -- gcloud secrets delete intranet-sync-upload-token --quiet
remove "업로드 계정" gcloud iam service-accounts describe "$EC2_SA" -- gcloud iam service-accounts delete "$EC2_SA" --quiet

if [ "$FAIL" = 1 ]; then
  echo
  echo "✗ 지우지 못한 것이 있습니다. 동기화가 아직 살아 있을 수 있으니 새 인트라넷에 입력을 시작하지 마세요."
  echo "  위 내용을 확인하고 이 스크립트를 다시 실행하세요."
  exit 1
fi

echo "■ 3/3 옛 EC2 브라우저 터미널에 아래 한 줄을 붙여 넣어 cron을 지우세요"
echo "-----"
echo "sudo rm -rf /etc/cron.d/plant8-intranet-sync /usr/local/sbin/plant8-intranet-sync /etc/plant8-intranet-sync /var/lib/plant8-intranet-sync && echo 삭제완료"
echo "-----"
echo "버킷 sync/의 덤프는 2일 뒤 자동으로 지워집니다."
