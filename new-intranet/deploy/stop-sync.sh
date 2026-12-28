#!/usr/bin/env bash
# 전환 30일 뒤 정리. 전환이 끝난 뒤에만 쓴다.
#   bash deploy/stop-sync.sh <PROJECT_ID>
# 1) 15분 자동 실행을 멈추고 돌고 있는 회차가 없는지 본 뒤, 예전 서버의 올리기를 막고(받는 곳의 바깥 접속을 닫는다) 받던 것이 끝나기를 기다린다.
#    그래야 마지막 자료를 살펴본 뒤 지우기 전까지 새 자료가 끼어들어 아무도 못 본 채 지워지지 않는다. 그다음 가져오기 작업을 정리 모드(CLOSE_ROLLBACK=1)로 한 번 돌려
#    전환 직후 사진·예전 인트라넷 자료 사본 DB·예전 비밀번호 지문과 버킷의 예전 인트라넷 덤프(평문 비밀번호가 들어 있다)를 지운다.
#    정리 회차가 다른 회차와 겹치면 건너뛰지 않고 실패로 끝난다. 30일이 안 됐거나 확인하지 않은 예전 쪽 입력 경고가 있으면 작업이 멈추고,
#    그래도 정리하려면 확인 글자를 적어야 한다. 중간에 멈추면 올리기와 자동 실행을 다시 켠다.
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

# 지금 실행 중인 동기화가 있는가. 확인할 수 없으면(권한·네트워크 오류) 멈춘다. 작업이 이미 없으면 「없음」
ERR_FILE="$(mktemp)"
# 스케줄러를 멈춰 둔 채 그만두면 15분 감시가 끊기므로, 끝까지 가지 못하고 멈출 때(오류 포함)는 다시 켠다. 처음부터 멈춰 있던 것은 켜지 않는다.
# 다시 켠 뒤에 잠금을 푼다: 먼저 풀면 되살리기가 「스케줄러는 이미 멈춰 있다」고 본 뒤에 켜질 수 있다
PAUSED=0
# 올리기를 막은 채 그만두면 예전 인트라넷 입력을 놓치므로 같은 까닭으로 다시 연다. 정리를 마친 뒤에는 열지 않는다(더 받을 까닭이 없다)
BLOCKED=0
on_exit() {
  local rc=$?
  rm -f "$ERR_FILE"
  if [ "$rc" != 0 ] && [ "$BLOCKED" = 1 ]; then
    locked gcloud run services update "$UPLOAD_SVC" --region="$REGION" --ingress=all --quiet >/dev/null && echo "  예전 서버의 올리기를 다시 받습니다." \
      || echo "  예전 서버의 올리기를 다시 열지 못했습니다. 다시 여세요: gcloud run services update $UPLOAD_SVC --region=$REGION --ingress=all"
  fi
  if [ "$rc" != 0 ] && [ "$PAUSED" = 1 ]; then
    gcloud scheduler jobs resume "$JOB" --location="$REGION" >/dev/null && echo "  15분 자동 실행(스케줄러)을 다시 켰습니다." \
      || echo "  15분 자동 실행(스케줄러)을 다시 켜지 못했습니다. Cloud Scheduler 화면에서 $JOB 을 「재개」하세요."
  fi
  lock_drop
}
trap on_exit EXIT
# 작업·스케줄러를 지우는 동안 배포가 작업을 다시 만들거나 되살리기가 스케줄러를 다시 켜지 않게 운영 잠금을 쥔다
lock_take setup || exit 1
stop_here() { exit 1; }
running_now() {
  if ! RUNNING="$(gcloud run jobs executions list --job="$JOB" --region="$REGION" --filter='status.completionTime=null' --format='value(name)' 2>"$ERR_FILE")"; then
    if grep -qiE "NOT_FOUND|not found|does not exist|Cannot find" "$ERR_FILE"; then RUNNING=""
    else
      echo "  동기화 작업이 지금 실행 중인지 확인하지 못했습니다(권한·네트워크 문제일 수 있습니다). 지우지 않고 멈춥니다."; sed 's/^/    /' "$ERR_FILE"; stop_here
    fi
  fi
  if [ -n "$RUNNING" ]; then
    echo "  지금 실행 중인 동기화가 있습니다: $RUNNING"
    echo "  끝난 뒤(보통 5분 안) 이 스크립트를 다시 실행하세요. 실행 중에 정리하거나 지우면 반쯤 된 채 남을 수 있습니다."
    stop_here
  fi
}

echo "■ 0/3 전환 뒤 30일 정리(사진·예전 자료 사본·비밀번호 지문·버킷 덤프 지우기)"
# 정리 회차가 15분 정기 회차와 겹치면 정리가 돌지 못한다. 정기 회차부터 멈추고, 돌고 있는 회차가 끝났는지 본 뒤 정리한다
if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION" \
  && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" != PAUSED ]; then
  PAUSED=1
  gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null
  echo "  15분 자동 실행(스케줄러)을 잠시 멈췄습니다."
fi
if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
  running_now
  if gexists gcloud run services describe "$UPLOAD_SVC" --region="$REGION"; then
    BLOCKED=1
    locked gcloud run services update "$UPLOAD_SVC" --region="$REGION" --ingress=internal --quiet >/dev/null
    # 막기 전에 시작한 올리기는 끝까지 들어온다. Cloud Run 요청 한도(기본 5분)만큼 기다리면 더 들어올 것이 없다
    echo "  예전 서버의 올리기를 막았습니다. 받던 것이 끝나도록 5분 기다립니다."
    sleep "${UPLOAD_DRAIN_SEC:-300}"
  fi
  if ! gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="CLOSE_ROLLBACK=1"; then
    echo
    echo "  정리 작업이 멈췄습니다. 작업 기록(Cloud Run > 작업 > $JOB > 로그)의 마지막 「[sync] 실패:」 줄이 까닭입니다."
    echo "  (전환이 끝나지 않았거나, 30일이 안 됐거나, 전환 뒤 예전 인트라넷 입력 경고를 설정 화면에서 「확인함」으로 적지 않은 때)"
    echo "  전환은 끝났고 까닭을 확인했는데도 지금 정리하려면 '정리'라고 입력하세요. 다른 것을 입력하면 아무것도 지우지 않고 멈춥니다."
    read -r -p "> " ANSWER
    [ "$ANSWER" = "정리" ] || { echo "멈췄습니다. 아무것도 지우지 않았습니다."; stop_here; }
    gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="CLOSE_ROLLBACK=1,CLOSE_FORCE=1" \
      || { echo "정리하지 못했습니다(전환이 끝나지 않았으면 정리할 수 없습니다). 아무것도 지우지 않고 멈춥니다."; stop_here; }
  fi
  BLOCKED=0
else
  echo "  동기화 작업이 없어 건너뜁니다(이미 정리했거나 처음부터 없음)."
fi

echo "■ 1/3 스케줄러·동기화 작업 삭제"
remove "스케줄러" gcloud scheduler jobs describe "$JOB" --location="$REGION" -- gcloud scheduler jobs delete "$JOB" --location="$REGION" --quiet
# 스케줄러가 남았으면 작업도 지우지 않고 멈춘다(부를 작업이 없는 스케줄러만 남지 않게). 끝날 때 정리가 다시 켠다
[ "$FAIL" = 0 ] || { echo "스케줄러를 지우지 못해 여기서 멈춥니다. 위 내용을 확인하고 다시 실행하세요."; stop_here; }
# 스케줄러를 지웠으니 다시 켤 것이 없다. 그 사이 손으로 돌린 회차가 있으면 끝난 뒤 다시 실행하게 한다
PAUSED=0
running_now
remove "동기화 작업" gcloud run jobs describe "$JOB" --region="$REGION" -- locked gcloud run jobs delete "$JOB" --region="$REGION" --quiet
# 가져오기 작업을 보는 경보(deploy/alerts 에서 작업 이름 빈칸을 쓰는 것)도 지운다. 「멈춤」 경보는 작업이 없으면 늘 울린다
for f in "$(dirname "$0")"/alerts/*.json; do
  grep -q "__JOB__" "$f" || continue
  title="$(jq -r .displayName "$f")"
  for p in $(gcloud monitoring policies list --filter="displayName=\"$title\"" --format='value(name)'); do
    locked gcloud monitoring policies delete "$p" --quiet >/dev/null && echo "  경보 지움: $title" || { echo "  경보를 지우지 못함: $title"; FAIL=1; }
  done
done

echo "■ 2/3 받는 곳·업로드 토큰·계정 삭제(EC2에 남은 토큰은 이 순간부터 쓸모없음)"
remove "받는 곳" gcloud run services describe "$UPLOAD_SVC" --region="$REGION" -- locked gcloud run services delete "$UPLOAD_SVC" --region="$REGION" --quiet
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
echo "버킷의 예전 인트라넷 덤프($(jq -r '[.folders[] | select(.close) | .prefix] | join("·")' "$(dirname "$0")/bucket-folders.json"))는 0단계에서 지웠습니다. 0단계와 2단계 사이에 예전 서버가 하나 더 올렸으면 sync/ 보관 규칙이 이틀 뒤 지웁니다. 구버전 자료 파일(cafe24/)은 남깁니다."
