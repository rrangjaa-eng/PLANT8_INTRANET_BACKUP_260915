#!/usr/bin/env bash
# 전환 30일 뒤 정리. 전환이 끝난 뒤에만 쓴다.
#   bash deploy/stop-sync.sh <PROJECT_ID>
# 1) 15분 자동 실행과 예전 서버의 올리는 통로(받는 곳의 공개 권한, GCP 쪽)를 먼저 막고, 돌고 있는 회차가 없을 때 가져오기 작업을 정리 모드(CLOSE_ROLLBACK=1)로 한 번 돌려
#    전환 직후 사진·예전 인트라넷 자료 사본 DB·예전 비밀번호 지문과 버킷의 예전 인트라넷 덤프(평문 비밀번호가 들어 있다)를 지운다.
#    정리 회차가 다른 회차와 겹치면 건너뛰지 않고 실패로 끝난다. 30일이 안 됐거나, 확인하지 않은 예전 쪽 입력 경고가 있거나, 예전 쪽 자료 비교를 마치지 못했으면(확인 중·비교 실패) 작업이 멈추고,
#    그래도 정리하려면 확인 글자를 적어야 한다. 아무것도 지우기 전에 멈춘 것이 확인되면 이 스크립트가 끈 자동 실행과 올리는 통로를 함께 되살리고(처음부터 꺼져 있던 자동 실행은 그대로 둔다),
#    지우다 멈췄거나 알 수 없으면 둘 다 멈춘 채 둔다(반쯤 정리된 자료에 새 회차·새 덤프가 들어오지 않게). 그때는 이 스크립트를 다시 돌린다.
#    어디까지 됐는지는 기다리던 응답이 아니라 작업이 버킷에 남긴 두 파일로 안다(scripts/sync-job.ts closeAfterCutover): state/close-started.txt 가 있으면 지우다 멈춘 것,
#    없고 closed/result.txt 가 이번 실행의 「done」이면 끝난 것, 둘 다 아니면 지우기 전이다. 지우다 멈춘 뒤 거절되면(새 덤프가 있는 때 등) 까닭을 보이고, 확인 글자를 적으면 남은 것을 마저 지운다.
# 2) 스케줄러·작업·받는 곳·토큰·계정을 지운다. 3) 예전 서버(EC2)는 바꾸지 않는다(사용자 결정 2026-12-17). 받는 곳과 토큰이 없으면 서버의 보내기는 닿지 않는다.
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
CLOSE_MARK="$BUCKET/state/close-started.txt"
CLOSE_RESULT="$BUCKET/closed/result.txt"
CLOSE_RUN=""   # 이번 실행의 이름. 작업이 결과에 함께 적어, 앞선 실행이 남긴 결과와 가른다
# 정리가 어디까지 됐는지 읽는다. CLOSE_STATE = no(아직 안 지움) · half(지우다 멈춤) · done(이번에 끝남) · before(앞선 실행이 끝냄) · unknown(확인 못 함),
# CLOSE_HOW·CLOSE_WHY = 이번 회차가 적은 결과(done·refused·half)와 까닭. 시작 표시를 먼저 본다: 작업은 「done」을 적은 뒤에 표시를 지우므로 둘 다 없으면 시작하지 않은 것이다
read_close() {
  local rc=0 got run how why
  CLOSE_STATE=unknown; CLOSE_HOW=""; CLOSE_WHY=""
  gtry gcloud storage objects describe "$CLOSE_MARK" || rc=$?
  case "$rc" in 0) CLOSE_STATE=half ;; 2) ;; *) return 0 ;; esac   # 숫자를 꼭 적는다: 끝날 때(trap) 부르면 빈 return 은 스크립트의 실패 값을 돌려준다
  rc=0; gtry gcloud storage objects describe "$CLOSE_RESULT" || rc=$?
  if [ "$rc" = 2 ]; then [ "$CLOSE_STATE" = half ] || CLOSE_STATE=no; return 0; fi
  [ "$rc" = 0 ] && got="$(gcloud storage cat "$CLOSE_RESULT")" || return 0
  read -r run how why <<<"$got" || true
  if [ -n "$CLOSE_RUN" ] && [ "$run" = "$CLOSE_RUN" ]; then CLOSE_HOW="$how"; CLOSE_WHY="$why"; fi
  [ "$CLOSE_STATE" != half ] || return 0
  if [ "$how" != done ]; then CLOSE_STATE=no; elif [ -n "$CLOSE_HOW" ]; then CLOSE_STATE=done; else CLOSE_STATE=before; fi
}
# 아직 돌고 있는(또는 확인할 수 없는) 회차가 있는가. 기다리다 끊겨도 정리 작업은 계속 돌 수 있다
maybe_running() { local r; r="$(running_execs 2>/dev/null)" || return 0; [ -n "$r" ]; }

# 끝까지 가지 못하고 멈출 때(오류·중단 포함) 멈춰 둔 것을 되살릴지 정한다.
#   PAUSED·CLOSED = 이 스크립트가 스케줄러를 멈춤·올리는 통로를 막음, STARTED = 정리 작업을 돌리기 시작함, KEEP = 지우기 시작한 뒤라 되살리면 안 됨
PAUSED=0; CLOSED=0; STARTED=0; KEEP=0; WAS_PAUSED=0
undo() {
  local state=no
  [ "$PAUSED$CLOSED$KEEP$WAS_PAUSED" != 0000 ] || return 0
  if [ "$KEEP" = 1 ]; then state=half
  elif [ "$STARTED" = 1 ]; then if maybe_running; then state=unknown; else read_close; state="$CLOSE_STATE"; fi; fi
  if [ "$state" != no ]; then
    echo
    if [ "$state" != unknown ]; then echo "  정리를 하다 멈췄습니다. 일부는 이미 지워졌습니다."
    else echo "  어디까지 지웠는지 확인하지 못했습니다(정리 작업이 아직 돌고 있거나 권한·네트워크 문제). 일부가 지워졌을 수 있습니다."; fi
    echo "  15분 자동 실행과 예전 서버의 올리는 통로는 멈춘 채 둡니다. 원인을 본 뒤 이 스크립트를 다시 실행하면 이어서 정리합니다: bash deploy/stop-sync.sh $PROJECT_ID"
    return 0
  fi
  echo "  아무것도 지우지 않았습니다."
  if [ "$CLOSED" = 1 ]; then
    locked gcloud run services add-iam-policy-binding "$UPLOAD_SVC" --region="$REGION" --member=allUsers --role=roles/run.invoker >/dev/null && echo "  예전 서버의 올리는 통로를 다시 열었습니다." \
      || echo "  예전 서버의 올리는 통로를 다시 열지 못했습니다. 이 명령을 다시 돌리세요: gcloud run services add-iam-policy-binding $UPLOAD_SVC --region=$REGION --member=allUsers --role=roles/run.invoker"
  fi
  if [ "$PAUSED" = 1 ]; then
    # 이미 켜져 있어도(멈추기 전에 끊김) 실패로 답하므로 정말 꺼져 있는지 본다
    { gcloud scheduler jobs resume "$JOB" --location="$REGION" >/dev/null || [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)' 2>/dev/null)" = ENABLED ]; } && echo "  15분 자동 실행(스케줄러)을 다시 켰습니다." \
      || echo "  15분 자동 실행(스케줄러)을 다시 켜지 못했습니다. Cloud Scheduler 화면에서 $JOB 을 「재개」하세요."
  fi
  [ "$WAS_PAUSED" = 0 ] || echo "  15분 자동 실행은 이 스크립트를 시작할 때 이미 멈춰 있어 그대로 두었습니다. 까닭을 확인하고 켜세요: gcloud scheduler jobs resume $JOB --location=$REGION"
}
# 되살린 뒤에 잠금을 푼다: 먼저 풀면 되살리기가 「스케줄러는 이미 멈춰 있다」고 본 뒤에 켜질 수 있다
on_exit() {
  local rc=$?
  rm -f "$ERR_FILE"
  [ "$rc" = 0 ] || undo || true
  lock_drop
}
trap on_exit EXIT
# 작업·스케줄러를 지우는 동안 배포가 작업을 다시 만들거나 되살리기가 스케줄러를 다시 켜지 않게 운영 잠금을 쥔다
lock_take setup || exit 1
stop_here() { exit 1; }
running_now() {
  if ! RUNNING="$(running_execs 2>"$ERR_FILE")"; then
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
read_close
CLOSE_RUN="$LOCK_ID"
case "$CLOSE_STATE" in
  half) KEEP=1; echo "  앞선 정리가 지우다 멈춘 상태입니다. 이어서 정리합니다." ;;
  before) KEEP=1; echo "  앞선 정리가 자료는 다 지웠습니다. 남은 것이 없는지 다시 보고 이어서 끝냅니다." ;;
  unknown) echo "  앞선 정리가 도중에 멈췄는지 확인하지 못했습니다($CLOSE_MARK, 권한·네트워크 문제일 수 있습니다). 아무것도 바꾸지 않고 멈춥니다."; stop_here ;;
esac
# 정리 회차가 15분 정기 회차와 겹치면 정리가 돌지 못한다. 정기 회차부터 멈추고, 돌고 있는 회차가 끝났는지 본 뒤 정리한다
if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION"; then
  # 이미 꺼져 있던 것(되살리기가 껐거나 사람이 끔)은 또 멈출 수 없고(오류가 난다), 도중에 멈출 때 켜지도 않는다(5차 검토 60)
  if [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" = PAUSED ]; then
    WAS_PAUSED=1
    echo "  15분 자동 실행(스케줄러)은 이미 멈춰 있습니다."
  else
    PAUSED=1   # 멈추기 앞에 적는다: 멈춘 바로 뒤 끊겨도 다시 켜게
    gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null
    echo "  15분 자동 실행(스케줄러)을 잠시 멈췄습니다."
  fi
fi
# 예전 서버의 올리는 통로 막기. 정리 작업이 마지막으로 비교한 뒤에 새 덤프가 올라오면 아무도 비교하지 않은 입력이 그대로 지워진다.
# 예전 서버는 바꾸지 않고 받는 곳의 공개 권한만 뺀다. 막힌 동안 예전 서버는 올리지 못한 것으로 알고 다음 회차에 다시 올리므로, 되살리면 빠지는 것이 없다
close_upload() {
  gexists gcloud run services describe "$UPLOAD_SVC" --region="$REGION" || { echo "  받는 곳이 이미 없습니다."; return 0; }
  local url code="" i
  url="$(gcloud run services describe "$UPLOAD_SVC" --region="$REGION" --format='value(status.url)')"
  CLOSED=1
  # 앞선 실행이 이미 뺐으면 「없다」며 실패한다. 막혔는지는 아래에서 실제로 두드려 본다
  locked gcloud run services remove-iam-policy-binding "$UPLOAD_SVC" --region="$REGION" --member=allUsers --role=roles/run.invoker >/dev/null 2>"$ERR_FILE" || true
  # 토큰 없이 두드린다: 열려 있으면 받는 곳이 401, 막혔으면 그 앞에서 403. 권한이 퍼지는 데 몇 분 걸린다
  for i in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -d '' "$url/upload" || true)"
    [ "$code" != 403 ] || break
    sleep 10
  done
  [ "$code" = 403 ] || { echo "  예전 서버의 올리는 통로가 막혔는지 확인하지 못해 멈춥니다(답: ${code:-없음})."; sed 's/^/    /' "$ERR_FILE"; stop_here; }
  echo "  예전 서버의 올리는 통로를 막았습니다. 올라오던 것이 끝나도록 5분 기다립니다."
  sleep 300   # 받는 곳 한 요청의 시간 제한(Cloud Run 기본값 300초, common.sh deploy_upload 는 따로 정하지 않음)
}
# 정리 작업이 지우는 것(예전 자료 사본 DB·버킷 폴더) 가운데 남은 것을 줄마다 하나씩. 보지 못하면 실패. DB 이름 끝은 src/lib/afterCutover.ts copyDbs 와 같다
CLOSE_DBS="_aws _aws_old _aws_new _aws_new_old _cutover _cutover_old _old_input _old_input_old _recv _recv_old _old_input_new"
close_left() {
  local dbs s p rc
  dbs="$(db_names)" || return 1
  for s in $CLOSE_DBS; do if grep -qx "$DB$s" <<<"$dbs"; then echo "DB $DB$s"; fi; done
  while read -r p; do
    rc=0; gtry gcloud storage ls "$BUCKET/$p" || rc=$?
    case "$rc" in 0) echo "버킷 $p" ;; 2) ;; *) return 1 ;; esac
  done < <(jq -r '.folders[] | select(.close) | .prefix' "$(dirname "$0")/bucket-folders.json")
}
CLEANED="올리는 통로를 막은 뒤 0단계에서 지웠습니다"
# 정리 회차를 한 번 돌린다. 끝났으면 0. 실패로 답하면 실제로 어떻게 됐는지 다시 읽는다(CLOSE_STATE): 다 마친 뒤 응답만 끊긴 것도 끝난 것이다
run_close() {
  STARTED=1
  ! locked gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="$1,CLOSE_RUN=$CLOSE_RUN" || return 0
  echo
  CLOSE_STATE=unknown
  ! maybe_running || return 1
  read_close
  if [ "$CLOSE_STATE" = done ]; then echo "  기다리던 응답이 실패로 왔지만 정리는 끝까지 됐습니다."; return 0; fi
  # 아무것도 지우지 않은 것이 확실하면 되살려도 된다(「앞선 실행이 끝냄」이 전환을 다시 하기 전의 것이었던 때)
  [ "$CLOSE_STATE" != no ] || KEEP=0
  return 1
}
if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
  running_now
  close_upload
  if ! run_close "CLOSE_ROLLBACK=1"; then
    if [ -n "$CLOSE_WHY" ]; then echo "  정리 작업이 멈췄습니다. 까닭: $CLOSE_WHY"
    else echo "  정리 작업이 멈췄습니다. 작업 기록(Cloud Run > 작업 > $JOB > 로그)의 마지막 「[sync] 실패:」 줄이 까닭입니다."; fi
    # 물어서 이어 갈 수 있는 것은 지우기 전에 거절된 때뿐이다. 이번에 지우다 멈췄거나 알 수 없으면 묻지 않고 멈춘다(on_exit 가 사정을 알린다)
    case "$CLOSE_STATE/$CLOSE_HOW" in
      no/*) ;;
      half/refused) echo "  앞선 정리가 이미 일부를 지워, 이 까닭은 기다려도 풀리지 않을 수 있습니다(지워진 자료와는 비교할 수 없음). '정리'라고 입력하면 비교하지 않고 남은 것을 마저 지웁니다." ;;
      *) stop_here ;;
    esac
    echo "  (전환이 끝나지 않았거나, 30일이 안 됐거나, 전환 뒤 예전 인트라넷 입력 경고를 설정 화면에서 「확인함」으로 적지 않았거나, 예전 인트라넷 자료 비교를 마치지 못했거나, DB를 되살리는 중인 때)"
    echo "  전환은 끝났고 까닭을 확인했는데도 지금 정리하려면 '정리'라고 입력하세요. 다른 것을 입력하면 더 지우지 않고 멈춥니다."
    read -r -p "> " ANSWER || ANSWER=""
    [ "$ANSWER" = "정리" ] || { echo "멈췄습니다."; stop_here; }
    run_close "CLOSE_ROLLBACK=1,CLOSE_FORCE=1" || { echo "정리하지 못했습니다(전환이 끝나지 않았으면 정리할 수 없습니다).${CLOSE_WHY:+ 까닭: $CLOSE_WHY}"; stop_here; }
  fi
  KEEP=1   # 다 지웠다. 이 뒤에 멈추면 자동 실행·통로를 되살리지 않고 다시 실행하게 한다
else
  # 작업이 없다고 정리가 끝난 것은 아니다(누가 콘솔에서 작업만 먼저 지웠을 수 있다). 지울 것이 남았는지 실제로 본다
  LEFT="$(close_left)" || { echo "  동기화 작업이 없는데, 정리할 자료가 남았는지 확인하지 못했습니다(권한·네트워크 문제일 수 있습니다). 멈춥니다."; stop_here; }
  if [ -n "$LEFT" ]; then
    echo "  동기화 작업이 없는데 정리할 자료(예전 비밀번호가 들어 있을 수 있음)가 남아 있습니다: $(paste -sd, - <<<"$LEFT")"
    echo "  정리는 그 작업이 합니다. bash deploy/setup-sync.sh $PROJECT_ID 로 작업을 다시 만든 뒤(끝에 나오는 예전 서버 명령은 쓰지 않음) 이 스크립트를 다시 실행하세요."
    stop_here
  fi
  CLEANED="앞서 지워져 남아 있지 않은 것을 확인했습니다"
  echo "  동기화 작업도, 정리할 자료(사본 DB·버킷 덤프)도 이미 없습니다."
fi

echo "■ 1/3 스케줄러·동기화 작업 삭제"
remove "스케줄러" gcloud scheduler jobs describe "$JOB" --location="$REGION" -- gcloud scheduler jobs delete "$JOB" --location="$REGION" --quiet
# 스케줄러가 남았으면 작업도 지우지 않고 멈춘다(부를 작업이 없는 스케줄러만 남지 않게). 정리는 이미 마쳤으므로 다시 켜지 않는다(KEEP)
[ "$FAIL" = 0 ] || { echo "스케줄러를 지우지 못해 여기서 멈춥니다. 위 내용을 확인하고 다시 실행하세요."; stop_here; }
# 스케줄러를 지웠으니 되살릴 것이 없다. 그 사이 손으로 돌린 회차가 있으면 끝난 뒤 다시 실행하게 한다
PAUSED=0; CLOSED=0; KEEP=0; WAS_PAUSED=0
running_now
remove "동기화 작업" gcloud run jobs describe "$JOB" --region="$REGION" -- locked gcloud run jobs delete "$JOB" --region="$REGION" --quiet
# 가져오기 작업을 보는 경보(deploy/alerts 에서 작업 이름 빈칸을 쓰는 것)도 지운다. 「멈춤」 경보는 작업이 없으면 늘 울린다
for f in "$(dirname "$0")"/alerts/*.json; do
  grep -q "__JOB__" "$f" || continue
  title="$(jq -r .displayName "$f")"
  # 목록을 못 봤으면 「0개」로 치지 않는다(남은 「멈춤」 경보가 계속 메일을 보낸다)
  found="$(gcloud monitoring policies list --filter="displayName=\"$title\"" --format='value(name)')" || { echo "  경보를 확인하지 못함: $title"; FAIL=1; continue; }
  for p in $found; do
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

echo "■ 3/3 끝. 예전 서버(EC2)에서는 할 일이 없습니다(예전 서버는 바꾸지 않습니다)."
echo "예전 서버의 15분 보내기는 그대로 돌지만, 받는 곳과 토큰이 없어져 아무것도 들어오지 않습니다."
echo "버킷의 예전 인트라넷 덤프($(jq -r '[.folders[] | select(.close) | .prefix] | join("·")' "$(dirname "$0")/bucket-folders.json"))는 $CLEANED. cafe24 인트라넷 자료 파일(cafe24/)은 남깁니다."
