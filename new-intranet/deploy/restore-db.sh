#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 DB를 지난 어느 시각의 자료로 되살린다. 순서와 판단은 docs/operations.md 「DB 되살리기」.
#
#   bash deploy/restore-db.sh <PROJECT_ID> --practice "2026-12-20 15:00"   연습: 그 시각으로 복제본만 만들어 보고 지운다(운영은 그대로)
#   bash deploy/restore-db.sh <PROJECT_ID> "2026-12-20 15:00"              실제: 운영 DB 자료를 그 시각 것으로 바꾼다
#   bash deploy/restore-db.sh <PROJECT_ID> --release                       도중에 멈춘 되살리기를 끝낸 뒤: 저장 막기를 풀고, 되살리기가 끈 자동 가져오기를 다시 켠다
#
# 시각은 한국 시간이다. 되살릴 수 있는 범위는 최근 PITR_DAYS(deploy/config.env)일 안의 아무 시각(시각 지정 되살리기, deploy/common.sh db_protect).
# 실제 되살리기 순서: 저장 막기 표시(빈 DB <DB>_restoring)를 만들고 15분 자동 가져오기 멈춤(도는 회차가 끝날 때까지 기다림)
#   → 그 시각으로 복제본 만들기 → 복제본 자료를 파일로 내보내기 → 지금 운영 DB를 백업(되돌릴 길)
#   → 운영 DB를 비우고 파일을 들여오기 → 웹을 새로 켜서 표를 지금 코드에 맞추기 → 표시를 지우고 자동 가져오기 다시 켬 → 복제본 지움.
# 표시 DB 가 있는 동안 웹은 모든 저장을 막고 「자료를 되살리는 중」을 보인다(src/lib/restoreHold.ts, 12-24 사용자 결정 「되살리는 동안 보기만」).
# 직원에게 따로 알릴 필요가 없다. 끝나면 저절로 풀린다.
# 운영 DB 를 비우기 전에 실패하면 표시를 지우고 가져오기를 다시 켠다(운영 DB 는 그대로). 비운 뒤에 실패하면 반쯤 바뀐 DB 에
# 저장·가져오기가 들어가지 않게 막은 채 두고, 백업으로 되돌리는 명령과 --release 를 안내한다(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」).
# 운영 DB 이름·주소가 그대로라 웹·가져오기 설정을 바꿀 일이 없다. 그 시각 뒤에 들어온 입력은 사라진다(백업에는 남는다).
# 무엇이 사라졌는지는 비우기 전에 그 시각 뒤 변경 기록(app_audit_log)을 따로 받아 두었다가, 되살린 DB 의 변경 기록에 제목 앞
# 「[되살리기로 사라짐]」을 붙여 다시 넣는다. 관리팀은 변경 기록 화면에서 그 시각부터 보면 누가 무엇을 다시 넣어야 하는지 안다(지운 자료·추가한 값이 기록에 있다).
# 직원 로그인 차단·비밀번호·권한도 그 시각 것으로 돌아간다. 그 목록을 끝에 따로 보여 주고 관리팀이 직원 현황에서 다시 맞춘다(5-2).
# 가져오기 기준(「어디까지 반영했나」)은 운영 DB 안(app_sync_state)에 있어 DB 와 함께 그 시각으로 돌아간다. 가져오기 작업이 그때 반영한
# 덤프(버킷 keep/ 에 PITR_DAYS+1일 남김)로 견줄 기준을 다시 만들어 그 뒤 예전 인트라넷 변경을 다시 가져온다(scripts/sync-job.ts).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; shift
PRACTICE=0; RELEASE=0
if [ "${1:-}" = "--practice" ]; then PRACTICE=1; shift; fi
if [ "${1:-}" = "--release" ]; then RELEASE=1; shift; fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

# ── 되살리기 잠금 ── 한 번에 한 사람만 되살리고, 저장 막기는 그것을 건 실행만 푼다(5차 검토 60).
# 예전엔 표시 DB 가 있는지만 보아, 둘이 함께 시작하면 표시를 못 만든 쪽이 끝나면서 남의 표시를 지웠다.
# 버킷의 파일 하나이고 「없을 때만 만들기」라 둘이 동시에 만들어도 하나만 된다. 내용 한 줄: 이름표 시작시각 상태 가져오기를 껐나
#   상태: run = 도는 중, stop = 운영 DB 를 비운 뒤 멈춤.  끝부분 1 = 이 되살리기가 자동 가져오기를 껐음(--release 가 이것을 보고 켤지 정한다)
# 운영 DB 밖에 두어 되살려도 남는다
RESTORE_LOCK="$BUCKET/state/restore-lock.txt"
ME="$(date +%s)-$RANDOM$RANDOM"
PAUSED=0
RESTORE_LINE=""
restore_lock_line() { printf '%s %s %s %s' "$ME" "$(TZ=Asia/Seoul date +%Y-%m-%dT%H:%M)" "$1" "$PAUSED"; }
# 지금 잠금을 RESTORE_LINE 에 읽는다. 0 = 있음, 2 = 없음, 1 = 확인 못 함(없다고 넘겨짚지 않는다)
restore_lock_read() {
  local err; err="$(mktemp)"; RESTORE_LINE=""
  if RESTORE_LINE="$(gcloud storage cat "$RESTORE_LOCK" 2>"$err")"; then rm -f "$err"; return 0; fi
  local rc=1
  if ! grep -qiE "permission|forbidden|unauthenticated|does not have" "$err" && grep -qiE "matched no objects|not found|NOT_FOUND" "$err"; then rc=2; else cat "$err" >&2; fi
  rm -f "$err"; return "$rc"
}
restore_lock_mine() { restore_lock_read && [ "${RESTORE_LINE%% *}" = "$ME" ]; }
restore_lock_who() { local id at st; read -r id at st _ <<<"$RESTORE_LINE"; echo "${at/T/ }에 시작, $([ "$st" = stop ] && echo "운영 DB를 바꾸던 중에 멈춤" || echo "도는 중으로 적혀 있음")"; }
# 답이 끊겨 실패로 보여도 만들어졌을 수 있다: 내 이름표가 붙었는지 읽어 정한다
restore_lock_take() {
  restore_lock_line run | gcloud storage cp --if-generation-match=0 - "$RESTORE_LOCK" >/dev/null 2>&1 || true
  if restore_lock_mine; then return 0; fi
  if [ -n "$RESTORE_LINE" ]; then
    echo "다른 되살리기가 있습니다($(restore_lock_who)). 그쪽이 끝난 뒤 다시 하세요. 아무것도 바꾸지 않았습니다."
    echo "그 창이 닫혔으면 docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 정리하세요."
  else
    echo "되살리기 잠금($RESTORE_LOCK)을 만들지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 하세요."
  fi
  return 1
}
# 내 잠금의 상태를 고쳐 적는다
restore_lock_note() { restore_lock_mine && restore_lock_line "$1" | gcloud storage cp - "$RESTORE_LOCK" >/dev/null 2>&1; }
restore_lock_drop() {
  restore_lock_mine || return 1
  gcloud storage rm "$RESTORE_LOCK" --quiet >/dev/null 2>&1 && return 0
  # 답만 끊기고 지워졌을 수 있다
  local rc=0; restore_lock_read || rc=$?; [ "$rc" = 2 ]
}

# 자동 가져오기 다시 켜기와 저장 막기 풀기. 끝난 되살리기와 --release 가 같은 이 함수를 쓴다. 하나라도 못 하면 1 을 돌려주고 잠금을 남긴다.
# 되살리기 전에 이미 꺼져 있던 자동 가져오기는 켜지 않는다(PAUSED: 되살리기가 끈 때만 1)
# 끝날 때 정리(trap)에서도 불리므로 멈추지 않는다(gtry): 조회가 실패해도 나머지 정리를 마저 하고 --release 를 안내한다
release_hold() {
  local rc=0 ok=0
  restore_lock_mine || { echo "되살리기 잠금이 내 것인지 확인하지 못했거나 다른 실행으로 넘어가 저장 막기를 풀지 않았습니다. 상태를 본 뒤: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
  if [ "$PAUSED" = 1 ]; then
    gtry gcloud scheduler jobs resume "$JOB" --location="$REGION" --quiet || rc=$?
    # 이미 켜져 있어도 실패로 답한다(멈추기 전에 끊김, 앞선 --release 가 켜 둠): 정말 켜져 있는지 본다
    if [ "$rc" = 1 ] && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)' 2>/dev/null || true)" = ENABLED ]; then rc=0; fi
    case "$rc" in 0) echo "자동 가져오기를 다시 켰습니다.";; 2) ;; *) ok=1; echo "자동 가져오기를 다시 켜지 못했습니다.";; esac
  fi
  # 「자료를 다 들여옴」 표시부터 지운다. 남으면 다음 되살리기 도중에 켜진 서버가 반쯤 들어온 자료의 표를 맞춘다
  rc=0
  gtry gcloud sql databases delete "$LOADED_DB" --instance="$INSTANCE" --quiet || rc=$?
  case "$rc" in 0|2) ;; *) ok=1; echo "들여옴 표시($LOADED_DB)를 지우지 못했습니다.";; esac
  rc=0
  gtry gcloud sql databases delete "$HOLD_DB" --instance="$INSTANCE" --quiet || rc=$?
  case "$rc" in 0) echo "저장 막기를 풀었습니다($HOLD_DB 지움).";; 2) ;; *) ok=1; echo "저장 막기 표시($HOLD_DB)를 지우지 못했습니다.";; esac
  if [ "$ok" = 0 ]; then restore_lock_drop || { ok=1; echo "되살리기 잠금($RESTORE_LOCK)을 지우지 못했습니다."; }; fi
  [ "$ok" = 0 ] || { echo "다시 실행하세요: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
}

# 오래 걸리는 Cloud SQL 작업은 gcloud가 기다리다 먼저 그만둬도 작업은 계속 돈다 → 작업 번호를 받아 끝까지 기다린다
sqlop() {
  local op
  # if·&& 안에서 부르면 set -e 가 꺼지므로 실패를 스스로 돌려준다
  op="$("$@" --async --quiet --format='value(name)')" || return 1
  gcloud sql operations wait "$op" --timeout=unlimited >/dev/null
}

# 웹을 새로 켜서 되살린 DB 에 지금 코드의 표 바꾸기(sql/)를 돌린다. 저장 막기를 풀기 전에 부른다.
# 되살린 자료는 표 모양도 그 시각 것이다. 켜져 있는 웹은 표 바꾸기를 다시 하지 않아, 그대로 풀면 그 뒤 배포가 더한 칸을 찾다 로그인부터 오류가 난다.
# 새로 켜는 명령이 끝났다고 표 바꾸기까지 끝난 것은 아니다(서버는 켜졌는데 표 바꾸기는 아직 돌거나, 예전 서버가 답하고 있을 수 있다).
# 그래서 이번에만 쓰는 표시를 넣어 켜고, 표를 다 맞춘 새 서버만 그 표시를 답하는 주소(src/app/api/ready/route.ts)가 그 값을 줄 때까지 기다린다.
# 끝내 그 답이 없으면 실패로 끝나고 저장 막기를 풀지 않는다
READY_WAIT_SEC="${READY_WAIT_SEC:-300}"
# 이름 규칙은 src/lib/restoreHold.ts LOADED_SUFFIX 와 같다
LOADED_DB="${HOLD_DB}_loaded"
refresh_schema() {
  local token url end left got rc=0
  # 되살리는 동안 켜지는 웹은 표를 건드리지 않는다(src/instrumentation-node.ts). 자료를 다 들여왔다는 표시를 두어 이제 맞추게 한다
  gtry gcloud sql databases describe "$LOADED_DB" --instance="$INSTANCE" || rc=$?
  case "$rc" in 0) ;; 2) sqlop gcloud sql databases create "$LOADED_DB" --instance="$INSTANCE" || rc=1;; esac
  [ "$rc" != 1 ] || { echo "들여옴 표시($LOADED_DB)를 만들지 못해 표를 맞추지 못했습니다. 저장 막기는 풀지 않았습니다. 잠시 뒤 다시: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
  token="$(date +%s)-$RANDOM$RANDOM"
  gcloud run services update "$SERVICE" --region="$REGION" --update-env-vars="SCHEMA_REFRESHED_AT=$token" --quiet >/dev/null \
    || { echo "웹을 새로 켜지 못했습니다(되살린 자료의 표를 지금 코드에 맞추지 못함). 콘솔 Cloud Run 기록의 [schema] 줄을 보세요. 저장 막기는 풀지 않았습니다."; return 1; }
  url="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')" && [ -n "$url" ] \
    || { echo "웹 주소를 읽지 못해 표가 맞았는지 확인하지 못했습니다. 저장 막기는 풀지 않았습니다. 잠시 뒤 다시: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
  # 횟수가 아니라 시간으로 센다: 답이 늦으면 한 번 묻는 데 10초가 걸려, 60번이면 안내한 5분이 아니라 15분이 됐다(3차 검토 11)
  echo "새로 켠 웹이 표를 다 맞추기를 기다립니다(${READY_WAIT_SEC}초까지)."
  end=$((SECONDS + READY_WAIT_SEC))
  # 묻기·쉬기도 남은 시간 안에서만 하고, 끝난 뒤 온 답은 받지 않는다: 예전엔 마지막 1초에 물으면 10초를 더 기다려 안내한 시간을 넘겼다(4차 검토 15)
  while left=$((end - SECONDS)); [ "$left" -gt 0 ]; do
    # curl 이 정상으로 끝난 답만 본다: 글자가 다 왔어도 시간 초과·도중 끊김이면 준비된 것으로 치지 않고 다시 묻는다(5차 검토 60)
    if got="$(curl -fsS --max-time $((left < 10 ? left : 10)) "$url/api/ready" 2>/dev/null)" && [ "$got" = "$token" ] && [ "$SECONDS" -le "$end" ]; then
      echo "웹을 새로 켜서 표를 지금 코드에 맞췄습니다."
      return 0
    fi
    left=$((end - SECONDS))
    if [ "$left" -gt 0 ]; then sleep $((left < 5 ? left : 5)); fi
  done
  echo "새로 켠 웹이 표를 다 맞췄다는 답을 주지 않습니다. 저장 막기는 풀지 않았습니다(인트라넷은 보기만 됩니다)."
  echo "콘솔 Cloud Run 기록의 [schema]·[ready] 줄을 보고 고친 뒤 다시: bash deploy/restore-db.sh $PROJECT_ID --release"
  echo "오류 줄이 없으면 표 바꾸기가 오래 걸리는 것이니 몇 분 뒤 같은 명령을 다시 하세요. 직원 접속이 이전 버전에 묶여 있어도 이렇게 됩니다(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」)."
  return 1
}

if [ "$RELEASE" = 1 ]; then
  # 운영 DB 가 없으면(비운 뒤 들여오기 전에 멈춤) 풀지 않는다: 풀면 웹·가져오기가 빈 DB 에 표를 새로 만든다
  gexists gcloud sql databases describe "$DB" --instance="$INSTANCE" \
    || { echo "운영 DB($DB)가 없습니다. 먼저 백업으로 되돌리세요(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」). 아무것도 바꾸지 않았습니다."; exit 1; }
  # 누가 되살리는 중이면 풀면 안 된다. 잠금 기록과 Cloud SQL 에서 도는 작업을 함께 본다(창이 닫혀도 들여오기는 구글 쪽에서 계속 돈다)
  RC=0; restore_lock_read || RC=$?
  [ "$RC" != 1 ] || { echo "되살리기 잠금을 확인하지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 하세요."; exit 1; }
  SEEN="$RESTORE_LINE"
  BUSY="$(gcloud sql operations list --instance="$INSTANCE" --filter='status!=DONE' --format='value(operationType)')" \
    || { echo "Cloud SQL 에서 도는 작업이 있는지 확인하지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 하세요."; exit 1; }
  BUSY="$(printf '%s\n' "$BUSY" | grep -xE '[A-Z][A-Z_]+' || true)"
  [ -z "$BUSY" ] || { echo "Cloud SQL 작업이 아직 돌고 있습니다($(echo $BUSY)). 끝난 뒤 다시 하세요. 아무것도 바꾸지 않았습니다."; exit 1; }
  if [ -n "$SEEN" ]; then
    [ "${SEEN##* }" != 1 ] || PAUSED=1
    if [[ "$SEEN" == *" run "* ]]; then
      echo "되살리기가 도는 중으로 적혀 있습니다($(restore_lock_who)). 다른 창에서 아직 돌고 있으면 풀면 안 됩니다. 그 창이 닫힌 것이 확실하면 닫힘 이라고 적고 Enter:"
      read -r OK; [ "$OK" = "닫힘" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
    fi
  fi
  echo "운영 DB 자료를 확인했나요(백업으로 되돌렸거나 되살리기를 다시 끝까지 했나요)? 저장 막기를 풀려면 풀기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "풀기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  # 잠금을 이어받는다(끈 가져오기 기록도 함께). 묻는 사이 다른 실행이 잡았거나 풀었으면 멈춘다
  if [ -n "$SEEN" ]; then
    { restore_lock_read && [ "$RESTORE_LINE" = "$SEEN" ] && restore_lock_line stop | gcloud storage cp - "$RESTORE_LOCK" >/dev/null 2>&1 && restore_lock_mine; } \
      || { echo "그 사이 되살리기 잠금이 바뀌었거나 이어받지 못했습니다. 아무것도 바꾸지 않았습니다. 상태를 본 뒤 다시 하세요."; exit 1; }
  else
    restore_lock_take || exit 1
    restore_lock_note stop || true
  fi
  refresh_schema || exit 1
  release_hold || exit 1
  if [ "$PAUSED" = 0 ] && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)' 2>/dev/null || true)" = PAUSED ]; then
    echo "자동 가져오기는 되살리기가 끈 것이 아니라 꺼진 채 두었습니다. 켜려면: gcloud scheduler jobs resume $JOB --location=$REGION"
  fi
  exit 0
fi
WHEN_KST="${1:?되살릴 시각(한국 시간), 예: \"2026-12-20 15:00\"}"

# 한국 시간 → UTC(Cloud SQL은 UTC로 받는다). 한국 시간으로 읽어 초로 바꾼 뒤 UTC로 적는다(-u를 함께 주면 입력도 UTC로 읽혀 9시간 어긋난다)
WHEN_SEC="$(TZ=Asia/Seoul date -d "$WHEN_KST" +%s)" || { echo "시각을 읽지 못했습니다: $WHEN_KST"; exit 1; }
WHEN_UTC="$(date -u -d "@$WHEN_SEC" +%Y-%m-%dT%H:%M:%SZ)"
STAMP="$(TZ=Asia/Seoul date -d "@$WHEN_SEC" +%m%d%H%M)"
# 지운 인스턴스 이름은 한동안 다시 못 쓰므로(연습 뒤 실제 실행 등) 실행 시각을 붙여 늘 새 이름
CLONE="${INSTANCE}-at-${STAMP}-r$(date +%d%H%M%S)"
echo "되살릴 시각: $WHEN_KST (한국) = $WHEN_UTC (UTC), 복제본 이름: $CLONE"
if [ "$PRACTICE" = 0 ]; then
  echo
  echo "운영 DB의 자료가 위 시각의 것으로 바뀝니다. 그 뒤에 들어온 입력은 사라집니다(지금 상태는 먼저 백업해 둡니다)."
  echo "끝날 때까지(30분 안팎) 인트라넷은 보기만 됩니다(저장 단추를 누르면 「자료를 되살리는 중」 안내가 뜹니다). 계속하려면 되살리기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "되살리기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  # 한 번에 한 사람만. 표시 DB 를 보기 전에 잠가야 둘이 함께 「없음」을 보고 지나가지 않는다
  restore_lock_take || exit 1
  trap 'restore_lock_drop || true' EXIT
  # 앞선 되살리기가 도중에 멈춘 채면 그 상태부터 정리한다(그 DB 를 확인하지 않고 덮지 않게)
  if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
    echo "앞선 되살리기가 끝나지 않았습니다($HOLD_DB 있음). docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 정리한 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다."
    exit 1
  fi
fi

# 끝날 때(성공·실패·중단 모두) 할 일: 복제본에 준 버킷 권한 떼기, 복제본 지우기.
# 저장 막기·자동 가져오기 멈춤은 운영 DB 를 비우기 전(TOUCHED=0)이거나 끝까지 됐을 때만 푼다.
# 비운 뒤 실패하면 반쯤 바뀐 DB 에 직원 저장·가져오기가 들어가지 않게 막은 채 두고 할 일을 안내한다
# HELD: 저장 막기를 걸었음(잠금을 쥔 뒤라 표시 DB 는 이 실행이 만든 것). TOUCHED: 1 = 운영 DB 를 비우기 시작, 2 = 되살리기와 표 맞추기까지 끝남
HELD=0; TOUCHED=0; CLONED=0; CLONE_SA=""; LIVE_SA=""; BACKUP_NOTE=""
cleanup() {
  local rc=$?
  if [ "$HELD" = 1 ]; then
    if [ "$TOUCHED" = 0 ]; then
      release_hold || true
    elif [ "$TOUCHED" = 2 ]; then
      echo "자료는 되살렸지만 뒷정리를 끝내지 못했습니다(위 안내 참고). 인트라넷이 보기만이거나 자동 가져오기가 멈춰 있을 수 있습니다."
    else
      restore_lock_note stop || true
      echo
      echo "운영 DB를 바꾸던 중에 멈췄습니다. 반쯤 바뀐 자료에 저장·가져오기가 들어가지 않게 인트라넷은 계속 보기만 되고 자동 가져오기도 멈춰 둡니다."
      echo "할 일: docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」"
      [ -n "$BACKUP_NOTE" ] && echo "  1) $BACKUP_NOTE"
      echo "  2) 자료를 확인한 뒤: bash deploy/restore-db.sh $PROJECT_ID --release"
    fi
  fi
  local sa
  for sa in "$CLONE_SA" "$LIVE_SA"; do
    [ -n "$sa" ] || continue
    gcloud storage buckets remove-iam-policy-binding "$BUCKET" --member="serviceAccount:${sa}" --role=roles/storage.objectAdmin --all >/dev/null 2>&1 || true
  done
  if [ "$CLONED" = 1 ]; then
    gcloud sql instances patch "$CLONE" --no-deletion-protection --quiet >/dev/null 2>&1 || true
    local crc=0
    gtry gcloud sql instances delete "$CLONE" --quiet || crc=$?
    case "$crc" in 0) echo "복제본($CLONE)을 지웠습니다.";; 2) ;; *) echo "복제본($CLONE)을 지우지 못했습니다. 요금이 나가므로 콘솔 SQL 에서 지우세요.";; esac
  fi
  if [ "$HELD" = 0 ] && [ "$PRACTICE" = 0 ]; then restore_lock_drop || true; fi
  if [ "$rc" != 0 ] && [ "$TOUCHED" = 0 ]; then echo "중간에 멈췄습니다(위 오류 참고). 운영 DB는 바꾸지 않았습니다."; fi
}
trap cleanup EXIT

if [ "$PRACTICE" = 0 ]; then
  step "0 저장 막기·자동 가져오기 멈춤"
  # 표시 DB 가 생기는 순간부터 웹은 저장을 막는다(src/lib/restoreHold.ts). 가져오기 작업도 이 표시를 보면 아무것도 하지 않는다
  # 앞선 되살리기의 「자료를 다 들여옴」 표시가 남아 있으면 먼저 지운다
  if gexists gcloud sql databases describe "$LOADED_DB" --instance="$INSTANCE"; then gcloud sql databases delete "$LOADED_DB" --instance="$INSTANCE" --quiet; fi
  HELD=1
  sqlop gcloud sql databases create "$HOLD_DB" --instance="$INSTANCE"
  if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION" \
    && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" != PAUSED ]; then
    # 끄기 전에 「이 되살리기가 끔」부터 적는다: 끈 뒤 창이 닫혀도 --release 가 다시 켤 줄 안다
    PAUSED=1
    restore_lock_note run || { echo "되살리기 잠금에 적지 못해 되살리지 않습니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
    # 멈추지 못하면 되살리지 않는다(아무것도 바꾸기 전이라 저장 막기를 풀고 끝난다)
    gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null || { echo "자동 가져오기를 멈추지 못해 되살리지 않습니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
  fi
  # 이미 돌고 있는 회차(손으로 돌린 것 포함)는 끝날 때까지 기다린다(운영 DB 를 비우는 동안 그 회차가 쓰지 않게)
  if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
    RUNNING=""
    # 작업 한 회차의 시간 제한(60분, common.sh deploy_job --task-timeout)보다 조금 더 기다린다
    for _ in $(seq 1 130); do
      RUNNING="$(running_execs)"
      [ -z "$RUNNING" ] && break
      echo "  돌고 있는 가져오기 회차가 끝나기를 기다립니다: $RUNNING"; sleep 30
    done
    [ -z "$RUNNING" ] || { echo "가져오기 회차가 65분 넘게 끝나지 않아 멈춥니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
  fi
fi

step "1 그 시각으로 복제본 만들기(10~20분)"
CLONED=1   # 만들기를 시작하면 실패해도 반쯤 생겼을 수 있어 끝날 때 지운다
sqlop gcloud sql instances clone "$INSTANCE" "$CLONE" --point-in-time="$WHEN_UTC"
echo "복제본 상태: $(gcloud sql instances describe "$CLONE" --format='value(state)')"
if [ "$PRACTICE" = 1 ]; then
  echo; echo "연습 끝: $WHEN_KST 자료로 복제본을 만들 수 있었습니다. 운영 DB는 그대로입니다."
  exit 0
fi

step "2 복제본 자료를 파일로 내보내기"
# 이 파일엔 평문 비밀번호·계좌가 든다. 버킷이 restore/ 를 일주일 뒤 지우게 보관 규칙을 먼저 맞춘다(손으로 setup-sync.sh 를 다시 돌리지 않아도 되게)
KEPT="일주일 뒤 저절로 지워짐"
set_lifecycle || { KEPT="저절로 지워지지 않을 수 있으니 다 쓴 뒤 손으로 지우세요"; echo "  (버킷 보관 기간을 맞추지 못했습니다. 되살리기는 계속합니다. 끝난 뒤 $BUCKET/restore/ 의 파일을 지우세요)"; }
OBJ="$BUCKET/restore/${CLONE}.sql.gz"
CLONE_SA="$(gcloud sql instances describe "$CLONE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${CLONE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
sqlop gcloud sql export sql "$CLONE" "$OBJ" --database="$DB"

step "3 지금 운영 DB 백업(되돌릴 길)"
sqlop gcloud sql backups create --instance="$INSTANCE" --description="되살리기 전 ${STAMP}"
BACKUP_NOTE="되살리기 전으로 되돌리려면: gcloud sql backups list --instance=$INSTANCE 에서 「되살리기 전 ${STAMP}」 백업 번호로 gcloud sql backups restore <번호> --restore-instance=$INSTANCE"
echo "$BACKUP_NOTE"

step "3-2 변경 기록 따로 받기(되살리면 사라질 입력 목록)"
# 운영 DB 를 비우면 그 시각 뒤의 입력과 함께 그 입력의 변경 기록도 사라진다. 비우기 전에 기록만 파일로 받아 두고, 되살린 뒤 변경 기록에 다시 넣는다.
# 어느 기록이 사라지는지는 시각으로 가르지 않는다: 같은 초에 적힌 것, 그 시각 전에 적었지만 저장은 뒤에 끝난 것이 빠진다.
# 넉넉히 한 시간 앞의 기록부터 받아, 5단계에서 되살린 DB 에 없는 것만 넣는다.
# 맨 끝의 표시 줄(action = 표시)은 기록이 하나도 없어도 파일이 늘 생기게 한다: 파일이 없으면 「기록 없음」이 아니라 「받지 못함」이다
LOST_FROM="$(TZ=Asia/Seoul date -d "@$((WHEN_SEC - 3600))" '+%Y-%m-%d %H:%M:%S')"
LOST="$BUCKET/restore/${CLONE}-lost.csv"
LOST_COLS="created_at,actor_id,actor_name,kind,action,target_num,pro_num,title,detail"
# 칸 구분·따옴표·역슬래시 규칙을 내보내기·들여오기가 같게 쓴다. 역슬래시(5C)로 해야 빈 값(NULL)이 \N 으로 되돌아온다(기본 큰따옴표는 NULL 을 못 되돌림)
CSV_OPTS=(--escape=5C --quote=22 --fields-terminated-by=2C --lines-terminated-by=0A)
LIVE_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${LIVE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
sqlop gcloud sql export csv "$INSTANCE" "$LOST" --database="$DB" "${CSV_OPTS[@]}" \
  --query="SELECT ${LOST_COLS} FROM app_audit_log WHERE created_at >= '${LOST_FROM}' UNION ALL SELECT '${LOST_FROM}','system',NULL,'login','표시',NULL,NULL,'',NULL"
# 운영 DB 를 지우기 전에 파일이 정말 있는지 본다. 없거나 볼 수 없으면 여기서 멈춘다(운영 DB 는 아직 그대로)
gcloud storage objects describe "$LOST" >/dev/null || { echo "변경 기록 파일을 확인하지 못해 되살리지 않습니다: $LOST"; exit 1; }
# 다시 넣는 SQL 도 지금 만들어 올려 둔다. 되살린 DB 에 똑같은 기록이 없는 것만 넣고, 로그인·열람이 아닌 일은 제목 앞에 표시를 붙인다
LOST_TABLE_SQL="$BUCKET/restore/${CLONE}-lost-table.sql"; LOST_SQL="$BUCKET/restore/${CLONE}-lost.sql"
lost_table_sql | gcloud storage cp - "$LOST_TABLE_SQL" >/dev/null
lost_sql | gcloud storage cp - "$LOST_SQL" >/dev/null
# 메일 비밀번호도 지금 것을 받아 둔다(잠긴 글자 그대로). 되살릴 시각 뒤에 로그인 서명 키를 바꿨으면 그때 것은 풀 수 없다(common.sh SECRET_SETTINGS)
SEC="$BUCKET/restore/${CLONE}-secret.csv"; SEC_TABLE_SQL="$BUCKET/restore/${CLONE}-secret-table.sql"; SEC_SQL="$BUCKET/restore/${CLONE}-secret.sql"
sqlop gcloud sql export csv "$INSTANCE" "$SEC" --database="$DB" "${CSV_OPTS[@]}" --query="$(secret_query)"
gcloud storage objects describe "$SEC" >/dev/null || { echo "메일 비밀번호 파일을 확인하지 못해 되살리지 않습니다: $SEC"; exit 1; }
secret_table_sql | gcloud storage cp - "$SEC_TABLE_SQL" >/dev/null
secret_sql | gcloud storage cp - "$SEC_SQL" >/dev/null

step "4 운영 DB를 비운 뒤 들여오기"
restore_lock_mine || { echo "되살리기 잠금이 풀렸거나 확인되지 않아 되살리지 않습니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
# 여기부터 실패하면 저장 막기·가져오기 멈춤을 풀지 않는다(cleanup)
TOUCHED=1
# 내보낸 파일은 복제본에 있던 표만 다시 만든다. 그 시각 뒤에 생긴 표·실행 기록이 섞여 남지 않게 DB를 통째 비우고 새로 만든다
# (만드는 방식은 setup-gcp.sh와 같다. 사용자 권한은 DB를 지워도 남는다)
gcloud sql databases delete "$DB" --instance="$INSTANCE" --quiet   # 짧은 작업이라 --async 없음(gcloud가 받지 않음)
sqlop gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
sqlop gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB"

step "4-2 메일 비밀번호는 지금 것 그대로"
# 여기서 실패해도 자료는 이미 되살렸다: 다시 적을 곳을 알리고 계속한다
if sqlop gcloud sql import sql "$INSTANCE" "$SEC_TABLE_SQL" --database="$DB" &&
  sqlop gcloud sql import csv "$INSTANCE" "$SEC" --database="$DB" --table="$SECRET_TABLE" --columns="$SECRET_COLS" "${CSV_OPTS[@]}" &&
  sqlop gcloud sql import sql "$INSTANCE" "$SEC_SQL" --database="$DB"; then
  echo "시스템 설정의 메일 비밀번호를 되살리기 전 것 그대로 두었습니다."
else
  SEC_NOTE="반려 메일 비밀번호를 지금 것으로 되돌리지 못했습니다. 인트라넷 → 시스템 설정 → 반려 메일에서 비밀번호를 다시 저장하고 시험 발송으로 확인하세요."
  echo "$SEC_NOTE"
fi

step "5 사라진 입력의 변경 기록 다시 넣기"
# 자료는 이미 되살렸다. 여기서 실패해도 되살리기는 끝난 것으로 보고(저장 막기는 푼다) 파일 위치만 알린다
LOST_LIST="$BUCKET/restore/${CLONE}-lost-list.csv"; LIST=""
put_back() {
  sqlop gcloud sql import sql "$INSTANCE" "$LOST_TABLE_SQL" --database="$DB" &&
  sqlop gcloud sql import csv "$INSTANCE" "$LOST" --database="$DB" --table="$LOST_TABLE" --columns="$LOST_COLS" "${CSV_OPTS[@]}" || return 1
  # 안내 목록은 다시 넣기 전에 뽑는다: 넣고 나면 이번에 사라진 것과 앞선 되살리기 때 표시한 것이 섞인다. 못 뽑아도 다시 넣기는 한다
  if sqlop gcloud sql export csv "$INSTANCE" "$LOST_LIST" --database="$DB" "${CSV_OPTS[@]}" --query="$(lost_list_sql)"; then
    LIST="$(gcloud storage cat "$LOST_LIST" | tr -d '"\\')" || LIST=""
  fi
  sqlop gcloud sql import sql "$INSTANCE" "$LOST_SQL" --database="$DB"
}
# 되돌아간 직원 로그인·비밀번호·권한. 자동으로 다시 걸지 않는다: 되살린 까닭이 잘못 막은 일일 수 있고, 팀장 자리·마지막 관리팀 확인(직원 현황 저장)을 건너뛰면 아무도 못 들어갈 수 있다
access_todo() {
  if ! grep -q '^Z$' <<<"$LIST"; then
    echo "직원 로그인·비밀번호·권한도 $WHEN_KST 모습으로 돌아갔습니다. 바뀐 목록은 보이지 못했습니다. 변경 기록에서 기간을 ${LOST_FROM%% *}부터, 종류를 「직원」으로 두고 확인하세요."
  elif grep -q '^A' <<<"$LIST"; then
    echo "직원 로그인·비밀번호·권한도 $WHEN_KST 모습으로 돌아갔습니다. 아래 일은 없던 일이 되었습니다(막은 사람이 다시 로그인할 수 있음):"
    sed -n 's/^A/  /p' <<<"$LIST" | sort
    echo "관리팀이 직원 현황에서 로그인 차단·팀·팀장을 다시 맞추세요. 차단부터 합니다. 비밀번호를 바꾼 사람은 예전 비밀번호로 돌아갔으니 새로 정하고, 모든 기기 로그아웃을 한 사람은 다시 누르게 하세요."
  else
    echo "그 시각 뒤 직원 로그인·비밀번호·권한을 바꾼 기록은 없습니다."
  fi
}
if put_back; then
  echo "변경 기록에 다시 넣었습니다. 인트라넷 → 변경 기록에서 기간을 ${LOST_FROM%% *}부터로 두고 「${LOST_MARK}」 줄을 보면 누가 무엇을 다시 넣어야 하는지 압니다."
  if grep -q '^Z$' <<<"$LIST"; then
    echo "사라진 입력을 한 사람과 건수:"
    if grep -q '^W' <<<"$LIST"; then sed -n 's/^W/  /p' <<<"$LIST"; else echo "  없음"; fi
  else
    echo "사람별 건수는 보이지 못했습니다. 변경 기록 화면에서 보세요."
  fi
else
  echo "변경 기록에 다시 넣지 못했습니다. 사라진 입력 목록 파일: $LOST (${KEPT}, 되살린 시각 한 시간 전 기록부터 들어 있음)"
fi
step "5-2 직원 로그인·비밀번호·권한 다시 맞추기(관리팀이 할 일)"
access_todo
step "5-3 웹을 새로 켜서 표를 지금 코드에 맞추기"
refresh_schema

step "6 저장 막기 풀기"
# 풀지 못했으면 실패로 끝난다: 예전엔 풀기 전에 「완료」를 보이고, 못 풀어도 성공으로 끝났다(5차 검토 60)
TOUCHED=2
release_hold || exit 1
HELD=2

echo
echo "완료: 운영 DB 자료를 $WHEN_KST 시점으로 되살리고 저장 막기를 풀었습니다. 그 시각 뒤 입력은 위 5단계 안내대로 변경 기록에서 찾아 다시 넣습니다. 인트라넷에 로그인해 그 시각 자료가 보이는지 확인하세요."
[ -z "${SEC_NOTE:-}" ] || echo "할 일: $SEC_NOTE"
grep -q '^Z$' <<<"$LIST" && ! grep -q '^A' <<<"$LIST" || echo "할 일: 직원 로그인 차단·비밀번호·권한을 다시 맞추세요(위 5-2 안내). 막았던 사람이 지금 다시 로그인할 수 있습니다."
echo "예전 인트라넷 자료: 되살린 시각이 전환 전이면 다음 가져오기 회차가 그 뒤 변경을 다시 가져옵니다. 전환 뒤면 가져오지 않고 비교만 다시 합니다. 한 달 뒤 정리까지 끝났으면 자동 가져오기가 없어 할 일이 없습니다(시스템 설정 > 자료 가져오기·전환에서 확인)."
