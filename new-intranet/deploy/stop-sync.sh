#!/usr/bin/env bash
# 전환 30일 뒤 정리(다른 분야 빈틈 C-01·C-02·V-02, 12-17 결정). 전환이 끝난 뒤에만 쓴다.
#   bash deploy/stop-sync.sh <PROJECT_ID>
# 1) 가져오기 작업을 정리 모드(CLOSE_ROLLBACK=1)로 한 번 돌려 전환 직후 사진·예전 인트라넷 자료 사본 DB와
#    버킷의 예전 인트라넷 덤프(평문 비밀번호가 들어 있다)를 지운다. 30일이 안 됐거나 예전 쪽 입력 경고가 남아 있으면 작업이 멈추고,
#    그래도 정리하려면 확인 글자를 적어야 한다.
# 2) 스케줄러·작업·받는 곳·토큰·계정을 지운다. 3) 옛 EC2 의 cron 을 지우는 한 줄을 보인다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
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

echo "■ 0/3 전환 뒤 30일 정리(사진·예전 자료 사본·버킷 덤프 지우기)"
if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
  if ! gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="CLOSE_ROLLBACK=1"; then
    echo
    echo "  정리 작업이 멈췄습니다. 작업 기록(Cloud Run > 작업 > $JOB > 로그)의 마지막 「[sync] 실패:」 줄이 까닭입니다."
    echo "  (전환이 끝나지 않았거나, 30일이 안 됐거나, 전환 뒤 예전 인트라넷 입력 경고가 남아 있는 때)"
    echo "  전환은 끝났고 까닭을 확인했는데도 지금 정리하려면 '정리'라고 입력하세요. 다른 것을 입력하면 아무것도 지우지 않고 멈춥니다."
    read -r -p "> " ANSWER
    [ "$ANSWER" = "정리" ] || { echo "멈췄습니다. 아무것도 지우지 않았습니다."; exit 1; }
    gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="CLOSE_ROLLBACK=1,CLOSE_FORCE=1" \
      || { echo "정리하지 못했습니다(전환이 끝나지 않았으면 정리할 수 없습니다). 아무것도 지우지 않고 멈춥니다."; exit 1; }
  fi
else
  echo "  동기화 작업이 없어 건너뜁니다(이미 정리했거나 처음부터 없음)."
fi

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
remove "받는 곳" gcloud run services describe "$UPLOAD_SVC" --region="$REGION" -- gcloud run services delete "$UPLOAD_SVC" --region="$REGION" --quiet
remove "업로드 토큰" gcloud secrets describe "$SECRET_UPLOAD_TOKEN" -- gcloud secrets delete "$SECRET_UPLOAD_TOKEN" --quiet
remove "업로드 계정" gcloud iam service-accounts describe "$EC2_SA" -- gcloud iam service-accounts delete "$EC2_SA" --quiet

if [ "$FAIL" = 1 ]; then
  echo
  echo "✗ 지우지 못한 것이 있습니다. 예전 서버가 아직 버킷에 덤프(평문 비밀번호 포함)를 올릴 수 있습니다."
  echo "  위 내용을 확인하고 이 스크립트를 다시 실행하세요."
  exit 1
fi

echo "■ 3/3 옛 EC2 브라우저 터미널에 아래 한 줄을 붙여 넣어 cron을 지우세요"
echo "-----"
echo "sudo rm -rf /etc/cron.d/plant8-intranet-sync /usr/local/sbin/plant8-intranet-sync /etc/plant8-intranet-sync /var/lib/plant8-intranet-sync && echo 삭제완료"
echo "-----"
echo "버킷의 예전 인트라넷 덤프(sync/·keep/·migrate/·state/)는 0단계에서 지웠습니다. 0단계와 2단계 사이에 예전 서버가 하나 더 올렸으면 sync/ 보관 규칙이 이틀 뒤 지웁니다. 구버전 자료 파일(cafe24/)은 남깁니다."
