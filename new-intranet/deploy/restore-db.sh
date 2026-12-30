#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 DB를 지난 자료로 되살린다. 순서와 판단은 docs/operations.md 「DB 되살리기」.
#
#   bash deploy/restore-db.sh <PROJECT_ID> --practice "2026-12-20 15:00"   연습: 그 시각으로 복제본만 만들어 보고 지운다(운영은 그대로)
#   bash deploy/restore-db.sh <PROJECT_ID> "2026-12-20 15:00"              실제: 운영 DB 자료를 그 시각 것으로 바꾼다
#   bash deploy/restore-db.sh <PROJECT_ID> --backup <백업 번호>             실제: 그 백업의 자료로 바꾼다(7일보다 전, 또는 되살리기 전으로 되돌리기)
#   bash deploy/restore-db.sh <PROJECT_ID> --release                       자료는 다 들어왔는데 뒷일을 하다 멈춘 되살리기를 이어서 끝낸다
#
# 시각은 한국 시간이다. 아무 시각으로 되살릴 수 있는 범위는 최근 PITR_DAYS(deploy/config.env)일(common.sh db_protect). 그보다 전은 백업 번호로 한다.
# 실제 되살리기 순서: 저장 막기 표시(빈 DB <DB>_restoring)를 만들고 15분 자동 가져오기 멈춤(도는 회차와 이미 시작한 저장이 끝날 때까지 기다림)
#   → 그때 자료로 복제본 만들기 → 복제본에서 로그인 모두 끊기 → 복제본 자료를 파일로 내보내기 → 지금 운영 DB를 백업(되돌릴 길)·변경 기록·메일 보내는 곳 따로 받기
#   → 운영 DB를 비우고 파일을 들여오기 → 표를 지금 버전에 맞추고 하던 일 끊기(scripts/afterRestore.ts) → 받아 둔 것 다시 넣기
#   → 자동 가져오기를 되살리기 전 상태로, 표시 지움 → 복제본 지움.
# 표시 DB 가 있는 동안 웹은 모든 저장을 막고 「자료를 되살리는 중」을 보인다(src/lib/restoreHold.ts, 12-24 사용자 결정 「되살리는 동안 보기만」).
#
# 어디까지 했나는 버킷의 파일 하나(STATE)에 적는다. 운영 DB 안에 적으면 비울 때 함께 사라지고, 표시 DB 가 있는지만으로는 「비우기 전」·「반쯤 들어옴」·
# 「다 들어옴」을 가를 수 없다. 멈춘 뒤의 모든 판단(풀어도 되나, 다시 하면 무엇을 이어 쓰나, 자동 가져오기를 켜나)은 이 기록으로만 한다.
#   stage: before = 운영 DB 를 아직 비우지 않음, wiped = 비웠고 자료가 다 들어오지 않음, data-in = 자료가 다 들어옴, ready = 뒷일도 끝나 풀기만 남음
#   sched: 되살리기 전 자동 가져오기 상태(ENABLED·PAUSED·none). 처음 한 번만 정하고, 켜기까지 끝나 기록이 지워질 때까지 다시 되살려도 이어 쓴다.
#          켤지 말지만 이것으로 정하고, 지금 상태를 말할 때는 늘 실제로 읽는다(sched_now)  stopped: 1 = 스크립트가 멈추며 적음(0 이면 아직 도는 중이거나 창이 닫힘)
#   todo: 되살린 뒤 사람이 할 일(줄마다 하나). 창이 닫혀 못 봤어도 --release 가 다시 보인다
#   cut: 되살린 자료가 전환의 어디쯤인가(put_closed 가 되살린 DB 에서 읽음). before = 전환 전, after = 전환 뒤 한 달 정리 전, closed = 정리까지 끝남, 빈 값 = 모름
#   files: 비우기 전에 받아 둔 변경 기록·메일 보내는 곳·전환 뒤 정리를 마친 때 파일의 앞 이름  backup: 비우기 전 백업 번호
# 비운 뒤 멈춘 것은 같은 명령을 다시 돌리면 된다. 그때의 운영 DB 는 반쯤 바뀐 것이라 백업·변경 기록을 새로 받지 않고 처음 받아 둔 것을 쓴다.
# 운영 DB 이름·주소가 그대로라 웹·가져오기 설정을 바꿀 일이 없다. 그 시각 뒤에 들어온 입력은 사라진다(백업에는 남는다).
# 무엇이 사라졌는지는 변경 기록(app_audit_log)에 제목 앞 「[되살리기로 사라짐]」을 붙여 다시 넣는다(common.sh lost_sql).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; shift
PRACTICE=0; RELEASE=0; BACKUP_ID=""
while :; do case "${1:-}" in
  --practice) PRACTICE=1; shift ;;
  --release) RELEASE=1; shift ;;
  --backup) BACKUP_ID="${2:?백업 번호(gcloud sql backups list 의 ID)}"; shift 2
    [[ "$BACKUP_ID" =~ ^[0-9]+$ ]] || { echo "백업 번호는 숫자입니다: $BACKUP_ID"; exit 1; } ;;
  *) break ;;
esac; done
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
step() { echo; echo "■ $*"; }
ME="bash deploy/restore-db.sh $PROJECT_ID"
gcloud config set project "$PROJECT_ID" >/dev/null

# ── 어디까지 했나 ──
STATE="$BUCKET/state/restore.txt"
S_stage=""; S_sched=""; S_stopped=0; S_run=""; S_files=""; S_backup=""; S_what=""; S_cut=""
# 되살린 뒤 사람이 할 일. 기록과 함께 적고 함께 읽는다(state_write·state_read)
TODO=()
# 버킷 파일의 내용. 0 = 읽음, 2 = 파일이 없음, 1 = 읽지 못함(권한·네트워크). 없음은 공통 판정(common.sh gtry)으로만 가린다
obj_read() {
  gtry gcloud storage objects describe "$1" || return
  gcloud storage cat "$1" || return 1
}
# 내보낸 파일에 끝까지 왔다는 표시 줄이 있나. 0 = 온전함, 2 = 없거나 온전하지 않음(다시 해도 소용없음), 1 = 읽지 못함(다시 하면 된다)
#   saved_whole <파일> <표시 줄의 첫 칸>
saved_whole() {
  local n
  gtry gcloud storage objects describe "$1" || return
  n="$(gcloud storage cat "$1" | { grep -cE "^\"?$2\"?(,|\$)" || true; })" || return 1
  [ "$n" != 0 ] || return 2
}
# 온전한지 보고 내용까지 읽는다. 내보낸 파일의 내용은 모두 이것으로 읽는다(답은 saved_whole 과 같다)
saved_read() { saved_whole "$1" "$2" || return; gcloud storage cat "$1" || return 1; }
# 자동 가져오기의 지금 상태(ENABLED·PAUSED, 작업이 없으면 none). 읽지 못하면 실패
sched_now() {
  local rc=0
  gtry gcloud scheduler jobs describe "$JOB" --location="$REGION" || rc=$?
  case "$rc" in 0) gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)' ;; 2) echo none ;; *) return 1 ;; esac
}
# 기록을 읽는다. 0 = 읽음(S_ 값에 담음), 2 = 기록이 없음, 1 = 읽지 못함
state_read() {
  local out k v
  out="$(obj_read "$STATE")" || return
  S_stage=""; TODO=()
  while IFS='=' read -r k v; do
    case "$k" in stage|sched|stopped|run|files|backup|what|cut) printf -v "S_$k" '%s' "$v" ;; todo) TODO+=("$v") ;; esac
  done <<<"$out"
  STATE_TEXT="$out"
  case "$S_stage" in before|wiped|data-in|ready) return 0 ;; *) echo "되살리기 기록을 알아볼 수 없습니다: $STATE" >&2; return 1 ;; esac
}
# 지금 S_ 값을 적는다. 아직 내가 운영 잠금을 쥐고 있을 때만. 적지 못하면 실패(다음 일을 하지 않는다)
state_write() {
  lock_mine || return 1
  local i
  for i in 1 2 3; do
    { printf 'stage=%s\nsched=%s\nstopped=%s\nrun=%s\nfiles=%s\nbackup=%s\nwhat=%s\ncut=%s\n' "$S_stage" "$S_sched" "$S_stopped" "$S_run" "$S_files" "$S_backup" "$S_what" "$S_cut"
      [ "${#TODO[@]}" = 0 ] || printf 'todo=%s\n' "${TODO[@]//$'\n'/ }"; } \
      | gcloud storage cp - "$STATE" >/dev/null && return 0
    [ "$i" = 3 ] || sleep "${READ_WAIT_SEC:-10}"
  done
  echo "되살리기 기록을 적지 못했습니다: $STATE" >&2; return 1
}
stage() { S_stage="$1"; state_write; }

# 오래 걸리는 Cloud SQL 작업은 gcloud가 기다리다 먼저 그만둬도 작업은 계속 돈다 → 작업 번호를 받아 끝까지 기다린다.
# 실제 되살리기에서는 일마다 운영 잠금이 아직 내 것인지 본다(다른 창이 이어받았으면 거기서 멈춘다)
sqlop() {
  local op own=locked
  [ "$PRACTICE" = 0 ] || own=""
  # if·&& 안에서 부르면 set -e 가 꺼지므로 실패를 스스로 돌려준다
  op="$($own "$@" --async --quiet --format='value(name)')" || return 1
  gcloud sql operations wait "$op" --timeout=unlimited >/dev/null
}
# 지금 이 인스턴스에서 도는 Cloud SQL 작업(복제·내보내기·들여오기·백업). 있으면 되살리기가 아직 도는 중일 수 있다
no_sql_running() {
  local ops
  ops="$(gcloud sql operations list --instance="$INSTANCE" --filter='status!=DONE' --format='value(name)')" || { echo "Cloud SQL 작업을 확인하지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 돌리세요."; return 1; }
  [ -z "$ops" ] || { echo "Cloud SQL 에서 아직 도는 작업이 있습니다(앞선 되살리기나 백업). 끝난 뒤 다시 돌리세요. 아무것도 바꾸지 않았습니다."; return 1; }
}

# 저장 막기 풀기: 자동 가져오기를 되살리기 전 상태로 되돌리고(원래 켜져 있던 때만 켠다) 표시를 지운다.
#   0 = 다 됨, 2 = 저장 막기는 풀었지만 자동 가져오기를 켜지 못함, 1 = 저장 막기를 풀지 못함(운영 잠금을 놓으면 안 된다)
release_hold() {
  local rc=0 sched=0
  if [ "$S_sched" = ENABLED ]; then
    gtry gcloud scheduler jobs resume "$JOB" --location="$REGION" --quiet || rc=$?
    # 이미 켜져 있어도 실패로 답한다(멈추기 전에 끊김, 앞선 --release 가 켜 둠): 정말 켜져 있는지 본다
    if [ "$rc" = 1 ] && [ "$(sched_now 2>/dev/null || true)" = ENABLED ]; then rc=0; fi
    case "$rc" in 0) echo "자동 가져오기를 다시 켰습니다.";; 2) echo "자동 가져오기 작업이 없어 켜지 않았습니다.";; *) sched=1; echo "자동 가져오기를 다시 켜지 못했습니다.";; esac
  elif [ "$S_sched" = PAUSED ]; then echo "자동 가져오기는 되살리기 전에도 꺼져 있었으므로 켜지 않았습니다."; fi
  rc=0
  db_delete "$HOLD_DB" || rc=$?
  case "$rc" in 0) echo "저장 막기를 풀었습니다($HOLD_DB 지움).";; 2) ;; *) echo "저장 막기 표시($HOLD_DB)를 지우지 못했습니다. 인트라넷은 아직 보기만 됩니다. 다시 실행하세요: $ME --release"; return 1;; esac
  HELD=0
  # 비우기 전에 멈춘 것이라도 이제 남은 것은 자동 가져오기 켜기뿐이다(--release 가 이 기록을 보고 이어서 한다)
  # (비우기 전이면 되살린 것이 없으므로 what 을 비워, 이어서 할 때 「되살렸습니다」라고 하지 않게 한다)
  [ "$S_stage" != before ] || [ "$sched" = 0 ] || S_what=""
  [ "$sched" = 0 ] || { stage ready || true; echo "자동 가져오기만 남았습니다. 다시 실행하세요: $ME --release"; return 2; }
  # 되살리기가 끝난 기록은 할 일을 다 보인 뒤에 지운다(last_words)
  [ "$S_stage" = ready ] || state_drop
}
# 남으면 다음 되살리기가 이 기록의 처음 상태(sched)를 이어 쓰므로, 못 지웠으면 알린다. --release 가 다시 지운다
state_drop() { gcloud storage rm "$STATE" >/dev/null 2>&1 || echo "되살리기 기록을 지우지 못했습니다($STATE). 잠시 뒤 다시 실행하세요: $ME --release"; }
# 끝까지 됐을 때: 풀고 잠금을 놓는다. 저장 막기를 못 풀었으면 잠금도 쥔 채 둔다(표가 옛 모양일 수 있는 DB 에 배포가 끼어들지 않게)
open_up() {
  local rc=0
  release_hold || rc=$?
  [ "$rc" != 1 ] || { LOCK_ID=""; HELD=0; }
  return "$rc"
}

# 끝날 때(성공·실패·중단 모두) 할 일: 복제본에 준 버킷 권한 떼기, 복제본 지우기.
# 저장 막기는 운영 DB 를 비우기 전에 멈췄을 때만 여기서 푼다. 비운 뒤 멈췄으면 막은 채 두고 할 일을 안내한다
HELD=0; CLONED=0; CLONE_SA=""; LIVE_SA=""; CLONE=""
cleanup() {
  local rc=$? own=1
  if [ -n "$LOCK_ID" ]; then lock_mine || own=0; fi
  if [ "$HELD" = 1 ]; then
    if [ "$own" = 0 ]; then
      echo "운영 잠금을 다른 창이 이어받았거나 확인하지 못해, 저장 막기와 기록은 건드리지 않고 이 창만 멈춥니다."
      LIVE_SA=""
      # 확인하지 못했을 뿐이면 잠금은 내 것으로 남아 있다. 저장 막기가 남았으므로 풀지 않는다
      LOCK_ID=""
    elif [ "$S_stage" = before ]; then
      open_up || true
      [ "$HELD" = 1 ] || echo "중간에 멈췄습니다(위 오류 참고). 운영 DB는 바꾸지 않았습니다."
    else
      S_stopped=1; state_write || true
      # 반쯤 바뀐 DB 에 새 버전이 뜨면 표를 새로 만든다. 운영 잠금도 쥔 채 둔다
      LOCK_ID=""
      echo; guide
    fi
  elif [ "$rc" != 0 ] && [ -z "$S_stage" ]; then echo "멈췄습니다(위 오류 참고). 운영 DB는 바꾸지 않았습니다."; fi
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
  lock_drop
}
# 뒷일이 멈춘 까닭이 된, 없으면 건너뛸 수 있는 받아 둔 파일(finish). 빈 값이면 건너뛰면 안 되는 단계다
STUCK=""
# 멈춘 단계에 맞는 할 일
guide() {
  local undo="$ME --backup ${S_backup:-<「되살리기 전」 백업 번호>}"
  if [ "$S_stage" = wiped ]; then
    echo "운영 DB에 자료가 다 들어오지 않았습니다. 인트라넷은 계속 보기만 되고 자동 가져오기도 멈춰 둡니다. 먼저 풀지 말고 둘 중 하나를 하세요(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」):"
    echo "  - 원인을 고친 뒤 같은 되살리기를 다시: ${S_what:+$ME $S_what}"
    echo "  - 되살리기 전으로 되돌리기: $undo"
  else
    echo "자료는 다 들어왔고 뒷일(표 맞추기·한 달 정리 결과 적기·메일 보내는 곳과 변경 기록 넣기·풀기)이 남았습니다. 인트라넷은 아직 보기만 됩니다. 이어서 끝내려면: $ME --release"
    echo "  - 같은 오류가 되풀이되면 저장 막기를 손으로 풀지 말고 시스템 담당에게 위 오류를 보내 주세요."
    if [ -n "$STUCK" ]; then echo "    시스템 담당: 이 단계는 건너뛸 수 있습니다. 받아 둔 파일의 이름을 바꾸고 --release 를 하면 나머지를 끝내고, 손으로 할 일을 보입니다: gcloud storage mv $STUCK ${STUCK%.csv}-held.csv"
    else echo "    시스템 담당: 이 단계는 건너뛰면 안 됩니다. 오류를 고친 뒤 --release 를 하세요."; fi
    echo "  - 되살리기 전으로 되돌리려면: $undo"
  fi
}

# SQL(입력)을 버킷에 올려 운영 DB 에서 돌린다
run_sql() { gcloud storage cp - "$S_files-$1.sql" >/dev/null && sqlop gcloud sql import sql "$INSTANCE" "$S_files-$1.sql" --database="$DB"; }
# 칸 구분·따옴표·역슬래시 규칙을 내보내기·들여오기가 같게 쓴다. 역슬래시(5C)로 해야 빈 값(NULL)이 \N 으로 되돌아온다(기본 큰따옴표는 NULL 을 못 되돌림)
CSV_OPTS=(--escape=5C --quote=22 --fields-terminated-by=2C --lines-terminated-by=0A)
grant_live() {
  LIVE_SA="$(gcloud sql instances describe "$INSTANCE" --format='value(serviceAccountEmailAddress)')"
  retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${LIVE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
}
export_csv() { sqlop gcloud sql export csv "$INSTANCE" "$1" --database="$DB" "${CSV_OPTS[@]}" --query="$2"; }
import_csv() { sqlop gcloud sql import csv "$INSTANCE" "$1" --database="$DB" --table="$2" --columns="$3" "${CSV_OPTS[@]}"; }

# ── 뒷일의 규칙 하나 ── put_closed·put_keep·put_lost 는 모두 0 = 됨, 2 = 받아 둔 파일이 없거나 온전하지 않음, 1 = 읽거나 적다가 실패함을 답한다.
# 1 은 다시 하면 되므로 풀지 않고 멈추고 --release 가 잇는다: 풀고 나면 기록이 지워져 다시 할 길이 없다. 2 만 다시 해도 소용없으므로 할 일로 알리고 계속한다
put_keep() {
  saved_whole "$S_files-mail.csv" _none || return
  keep_table_sql | run_sql mail-table && import_csv "$S_files-mail.csv" "$KEEP_TABLE" "$KEEP_COLS" && keep_sql | run_sql mail || return 1
}
# 한 달 뒤 정리를 마친 뒤였으면 그 결과를 되살린 DB 에도 적는다(까닭은 common.sh closed_query). 여러 번 돌려도 된다.
# 전환 전 자료로 되살리면 운영 DB 에서 그 사실이 사라지므로, 처음 읽었을 때 버킷의 지워지지 않는 자리(CLOSINGS, 줄마다 「전환이 끝난 때|정리를 마친 때」)에
# 남기고 되살릴 때마다 그 줄을 모두 적어 본다: 같은 전환일 때만 적힌다(closed_sql)
CLOSINGS="$BUCKET/closings/list.txt"
# closed_query 의 결과(saved_read 로 읽은 것)를 가른다 → CUT(전환 상태), CLOSED(정리를 마쳤으면 CLOSINGS 의 한 줄, 아니면 빈 값). 알아볼 수 없으면 실패
closed_parse() {
  local t='[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9:]{8}' got="${1//\"/}" re
  CUT=""; CLOSED=""
  [ "$got" != 끝 ] || return 0
  re="^([a-z]+)\\|($t)?\\|($t)?"$'\n'
  [[ "$got" =~ $re ]] || return 1
  CUT="${BASH_REMATCH[1]}"
  if [ "$CUT" = done ] && [ -n "${BASH_REMATCH[3]}" ]; then CLOSED="${BASH_REMATCH[2]}|${BASH_REMATCH[3]}"; fi
}
put_closed() {
  local all got now fin at rc=0 bad=0
  S_cut=""
  all="$(obj_read "$CLOSINGS")" || rc=$?
  [ "$rc" != 1 ] || return 1
  rc=0; got="$(saved_read "$S_files-closed.csv" 끝)" || rc=$?
  [ "$rc" != 1 ] || return 1
  if [ "$rc" = 2 ] || ! closed_parse "$got"; then bad=2
  elif [ -n "$CLOSED" ] && ! grep -qxF -- "$CLOSED" <<<"$all"; then
    all="${all:+$all$'\n'}$CLOSED"
    gcloud storage cp - "$CLOSINGS" <<<"$all" >/dev/null || return 1
  fi
  [ -z "$all" ] || while IFS='|' read -r fin at; do closed_sql "$fin" "$at"; done <<<"$all" | run_sql closed || return 1
  # 되살린 DB 에서 다시 읽어, 정말 적혔는지와 전환의 어디쯤인지(S_cut)를 알린다. 같은 이름의 파일이 있으면 내보내기가 실패하므로 이번 실행 번호를 붙인다
  export_csv "$S_files-$S_run-closed-now.csv" "$(closed_query)" && now="$(saved_read "$S_files-$S_run-closed-now.csv" 끝)" && closed_parse "$now" \
    || { [ -z "$all" ] || return 1; return "$bad"; } # 적을 것이 없었으면 안내에만 쓰므로 멈추지 않고 모름으로 둔다
  # 정리를 마쳤었는지 모르면(bad) 정리 전이라고 하지 않는다
  if [ -n "$CLOSED" ]; then S_cut=closed; elif [ "$CUT" = broken ]; then S_cut=broken; elif [ "$CUT" != done ]; then S_cut=before; elif [ "$bad" = 0 ]; then S_cut=after; fi
  [ -n "$all" ] || return "$bad"
  if [ -n "$CLOSED" ]; then
    echo "전환 뒤 한 달 정리를 마친 상태(${CLOSED#*|})를 되살린 자료에도 적고, 함께 돌아온 예전 비밀번호 지문과 적어 둔 업체 이름을 비웠습니다."
  elif [ "$CUT" != done ]; then
    TODO+=("되살린 자료는 전환이 끝나기 전의 것이라, 다시 전환할 때 쓰는 예전 비밀번호 지문과 적어 둔 업체 이름을 남겨 두었습니다. 다시 전환하려면 가져오기 작업이 있어야 하는데 한 달 정리를 마치면 지우므로, 먼저 시스템 담당에게 알려 주세요.")
  else return "$bad"; fi
}
put_lost() {
  saved_whole "$S_files-lost.csv" 9000000000000000000 || return
  lost_table_sql | run_sql lost-table && import_csv "$S_files-lost.csv" "$LOST_TABLE" "$LOST_COLS" && lost_sql "$1" | run_sql lost || return 1
}

# 자료가 다 들어온 뒤의 일. 처음 되살리기와 --release 가 같은 이 함수를 쓴다. 여러 번 돌려도 된다
finish() {
  local kept=1 who first rc=0
  TODO=()
  step "5 표를 지금 버전에 맞추고 되살린 DB 의 하던 일 끊기"
  # 받아 둔 것을 넣기 전에 한다: 되살린 표가 그 시각의 모양이라 지금 표의 칸이 없을 수 있다
  migrate_db || { echo "표를 맞추지 못했습니다. 콘솔 → Cloud Run → 작업 로그(${SERVICE}-migrate)의 오류를 보고, 계속되면 시스템 담당에게 보내 주세요."; exit 1; }
  echo "지금까지의 로그인을 모두 끊었습니다(모두 다시 로그인). 그때 예약돼 있던 전환이 있었으면 취소했습니다. 가져오기의 견줄 기준은 비워, 가져오기가 돌면 다시 만듭니다."
  echo "전환이 자료를 바꾸던 도중의 시각으로 되살렸으면 저장이 계속 막히고, 화면 맨 위에 까닭이 보입니다. 다른 시각으로 다시 되살리세요."

  put_closed || rc=$?
  [ "$rc" != 1 ] || { echo "전환 뒤 한 달 정리를 마친 상태를 되살린 자료에 적지 못했습니다(위 오류 참고)."; exit 1; }
  [ "$rc" = 0 ] || TODO+=("전환 뒤 한 달 정리(stop-sync.sh)를 이미 마쳤었는지 확인하지 못했습니다(받아 둔 파일이 없거나 온전하지 않음). 정리를 마친 적이 있으면 예전 비밀번호 지문이 되살아났을 수 있으니 시스템 담당에게 알려 주세요.")

  step "6 메일 보내는 곳은 지금 것 그대로"
  STUCK="$S_files-mail.csv"
  rc=0; put_keep || rc=$?
  case "$rc" in
    0) echo "시스템 설정의 메일 서버·계정·비밀번호·보내는 주소를 되살리기 전 것 그대로 두었습니다." ;;
    2) kept=0
      TODO+=("반려 메일 보내는 곳을 지금 것으로 되돌리지 못했습니다(받아 둔 파일이 없거나 온전하지 않음). 인트라넷 → 시스템 설정 → 반려 메일에서 서버·계정·비밀번호를 다시 저장하고 시험 발송으로 확인하세요.") ;;
    *) echo "메일 보내는 곳을 지금 것으로 되돌리지 못했습니다(위 오류 참고)."; exit 1 ;;
  esac

  step "7 사라진 입력의 변경 기록 다시 넣기"
  STUCK="$S_files-lost.csv"
  rc=0; put_lost "$kept" || rc=$?
  case "$rc" in
    0)
      # 같은 이름의 파일이 있으면 내보내기가 실패하므로 이번 실행 번호를 붙인다
      export_csv "$S_files-$S_run-lost-who.csv" "$(lost_who_query)" && who="$(saved_read "$S_files-$S_run-lost-who.csv" 끝 | tr -d '"')" \
        || { echo "사라진 입력은 변경 기록에 넣었지만 누구의 몇 건인지 끝까지 읽지 못했습니다(위 오류 참고)."; exit 1; }
      first="$(sed -n 's/^사람,.*,\([0-9-]*\)$/\1/p' <<<"$who" | sort | sed -n 1p)"
      if [ -n "$first" ]; then
        TODO+=("인트라넷 → 시스템 설정 → 변경 기록에서 기간 시작을 ${first}로 두고 「${LOST_MARK% }」으로 검색해, 그 줄을 입력한 사람에게 다시 입력해 달라고 알리세요. 사람과 건수: $(sed -n 's/^사람,\(.*\),\([0-9]*\),[0-9-]*$/\1 \2건/p' <<<"$who" | paste -sd'|' | sed 's/|/, /g')")
      else echo "이번에 사라진 입력은 없습니다."; fi
      if grep -q '^계정,' <<<"$who"; then
        TODO=("먼저 아래 직원 계정의 로그인 막기·비밀번호·권한을 다시 하세요. 직원 계정에 한 일도 되돌아가, 막은 계정이 다시 열리고 비밀번호가 예전 것으로 돌아갔을 수 있습니다: $(sed -n 's/^계정,\(.*\),\([^,]*\),\([0-9: -]*\)$/\3 \1: \2/p' <<<"$who" | sort | paste -sd'|' | sed 's/|/ \/ /g')" "${TODO[@]}")
      fi ;;
    # 앞 회차가 넣은 뒤 건수만 읽지 못해 파일을 옮긴 것일 수 있다: 넣었는지 단정하지 않고 찾아보게 한다
    2) TODO=("먼저 직원 현황에서 로그인 막기·비밀번호·팀·결재 역할을 한 사람씩 확인하세요. 직원 계정에 한 일도 되돌아가, 막은 계정이 다시 열리고 비밀번호가 예전 것으로 돌아갔을 수 있는데 누구인지 확인하지 못했습니다." "${TODO[@]}"
        "사라진 입력을 변경 기록에 넣었는지 확인하지 못했습니다(받아 둔 파일이 없거나 온전하지 않음). 인트라넷 → 시스템 설정 → 변경 기록에서 되살린 시각 뒤를 「${LOST_MARK% }」으로 검색해, 나오면 그 줄을 입력한 사람에게 다시 입력해 달라고 알리세요. 나오지 않으면 되살리기 전 백업(${S_backup:-번호 모름})에 남아 있으니 시스템 담당에게 알려 주세요.") ;;
    *) echo "사라진 입력을 변경 기록에 넣지 못했습니다(위 오류 참고)."; exit 1 ;;
  esac
  STUCK=""
  set_lifecycle || TODO+=("버킷의 되살리기 파일(예전 비밀번호·계좌가 들어 있음)이 저절로 지워지지 않을 수 있습니다. 되살린 자료를 확인한 뒤 손으로 지우세요: gcloud storage rm -r $BUCKET/restore/")
  # 넣고 남은 임시 표. 못 지워도 다음 되살리기가 지운다
  echo "DROP TABLE IF EXISTS ${LOST_TABLE};" | run_sql lost-drop || true
  stage ready
}
# 예전 인트라넷 자료를 누가 다시 가져오나. 끝난 지금의 자동 가져오기 상태를 읽어 말한다: 한 달 정리를 마쳤거나 그사이 지웠으면 작업이 없고, 사람이 꺼 두었으면 켜지 않았다
import_note() {
  local how="예전 인트라넷 자료:" now next="다음 가져오기 회차가 그 뒤 변경을 다시 가져옵니다. 전환 뒤면 가져오지 않고 비교만 다시 합니다(시스템 설정 > 자료 가져오기·전환에서 확인)."
  # 전환이 자료를 바꾸다 만 것이면 자동 가져오기가 켜져 있어도 가져오지 않고(sync-job.ts) 저장도 막혀 있다(afterRestore.ts).
  # S_cut 은 되살린 때의 상태라, 풀고 나서 전환을 끝낸 뒤 --release 를 다시 돌린 것일 수 있다: 지금도 그런지는 화면 위 안내로 가르게 한다(칠-04)
  if [ "$S_cut" = broken ]; then
    echo "$how 되살린 자료는 전환이 자료를 바꾸던 도중의 것입니다. 인트라넷 화면 맨 위에 「전환이 중간에 멈춰」 저장할 수 없다는 안내가 보이는 동안은 저장도, 자동 가져오기도 되지 않습니다. 그러면 전환을 시작하기 전이나 끝난 뒤 시각으로 다시 되살리거나, 시스템 설정 → 자료 가져오기·전환의 전환 상태에 적힌 대로 끝내세요. 되살린 뒤 전환을 이미 끝냈으면 전환은 다시 하지 않습니다."
  fi
  now="$(sched_now)" || now=""
  # 전환을 끝냈든 다시 끝내든 자동 가져오기는 있어야 한다: 예약한 전환을 시작하고, 전환 뒤 한 달은 예전 인트라넷 입력을 살핀다(팔-05)
  if [ "$S_cut" = broken ]; then
    how="자동 가져오기: 예약한 전환을 시작하고 전환 뒤 한 달 동안 예전 인트라넷 입력을 살피는 데 필요합니다."
    case "$now" in
      ENABLED) echo "$how 지금 켜져 있습니다." ;;
      none) echo "$how 지금은 없으니 시스템 담당에게 알려 주세요." ;;
      "") echo "$how 켜져 있는지 확인하지 못했습니다. 콘솔 → Cloud Scheduler 에서 $JOB 의 상태를 보세요." ;;
      *) echo "$how 지금은 켜져 있지 않습니다. 켜도 되면 켜세요: gcloud scheduler jobs resume $JOB --location=$REGION" ;;
    esac
    return
  fi
  case "$now" in
    ENABLED) echo "$how 되살린 시각이 전환 전이면 $next" ;;
    none)
      how="$how 자동 가져오기가 없어 저절로 가져오지 않습니다."
      case "$S_cut" in
        before) echo "$how 되살린 자료는 전환 전의 것이라 그 뒤 예전 인트라넷 변경이 빠져 있으니 시스템 담당에게 알려 주세요." ;;
        after) echo "$how 전환 뒤 한 달 정리 전이라 예전 인트라넷에 입력이 들어오는지 살피는 자동 가져오기가 있어야 하니 시스템 담당에게 알려 주세요." ;;
        closed) echo "$how 전환 뒤 한 달 정리까지 마친 자료라 할 일이 없습니다." ;;
        *) echo "$how 되살린 자료가 전환 전의 것인지, 전환 뒤 한 달 정리까지 마친 것인지 확인하지 못했습니다. 정리까지 마쳤으면 없는 것이 맞고, 아니면 자동 가져오기가 있어야 하니 시스템 담당에게 알려 주세요." ;;
      esac ;;
    "") echo "$how 자동 가져오기가 켜져 있는지 확인하지 못했습니다. 콘솔 → Cloud Scheduler 에서 $JOB 의 상태를 보세요." ;;
    *) if [ "$S_sched" = ENABLED ]; then echo "$how 되살린 시각이 전환 전이면 자동 가져오기를 켠 뒤 $next"
      else echo "$how 자동 가져오기가 꺼져 있어 저절로 가져오지 않습니다. 켜도 되면 켜세요: gcloud scheduler jobs resume $JOB --location=$REGION"; fi ;;
  esac
}
last_words() {
  local t rc="$1"
  echo; echo "완료: 운영 DB 자료를 되살렸습니다(${S_what}). 인트라넷에 다시 로그인해 그때 자료가 보이는지 확인하세요."
  import_note
  for t in "${TODO[@]}"; do echo "할 일: $t"; done
  [ -z "$S_backup" ] || echo "되살리기 전으로 되돌리려면: $ME --backup $S_backup"
  # 남은 일이 있으면(2) 기록을 남겨 --release 가 이어서 한다
  [ "$rc" != 0 ] || state_drop
  exit "$rc"
}

# 멈춘 되살리기를 이어받는다: 확인을 묻기 전에 본 잠금·기록이 답을 받은 뒤에도 그대로일 때만. NOW 는 부르기 전에 읽은 잠금
take_over() {
  local seen="$STATE_TEXT" now
  now="$(lock_read)" && state_read || { echo "운영 잠금이나 되살리기 기록을 다시 확인하지 못했습니다. 아무것도 바꾸지 않았습니다."; return 1; }
  [ "$now" = "$NOW" ] && [ "$STATE_TEXT" = "$seen" ] && no_sql_running || { echo "그사이 되살리기가 움직였거나 다른 창이 이어받았습니다. 아무것도 바꾸지 않았습니다."; return 1; }
  if [ -n "$NOW" ]; then lock_swap "${NOW%% *}" restore || return 1; else lock_take restore || return 1; fi
  # 이어받는 바로 그 순간까지 돌던 창이 있었으면 그 창은 다음 일에서 잠금을 잃어 멈춘다. 그 상태는 다시 돌려 새로 판단한다
  state_read && [ "$STATE_TEXT" = "$seen" ] || { LOCK_ID=""; echo "이어받는 사이 앞선 되살리기가 더 나아갔습니다. 그 창은 곧 멈춥니다. 1분 뒤 다시 돌리세요."; return 1; }
  S_run="$LOCK_ID"; S_stopped=0; HELD=1
  state_write
}
other_window() { [ "$S_stopped" = 1 ] || echo "주의: 앞선 되살리기가 스스로 멈췄다는 기록이 없습니다. 되살리기를 돌리던 Cloud Shell 창이 정말 닫혔는지 먼저 확인하세요."; }

HOLD=0; ! db_exists "$HOLD_DB" || HOLD=1
if [ "$PRACTICE" = 0 ]; then
  STATE_TEXT=""; RC=0; state_read || RC=$?
  # 막혀 있는데 어디까지 했는지 모르면 넘겨짚지 않는다(기록은 표시보다 먼저 적으므로 정상이면 늘 있다)
  if [ "$RC" = 1 ] || { [ "$RC" = 2 ] && [ "$HOLD" = 1 ]; }; then
    echo "앞선 되살리기가 어디까지 됐는지 알 수 없어 멈춥니다($STATE). 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 돌리고, 계속되면 시스템 담당에게 알려 주세요."; exit 1
  fi
  NOW="$(lock_read)" || { echo "운영 잠금을 확인하지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 돌리세요."; exit 1; }
  if [ "$HOLD" = 1 ]; then
    case "$NOW" in ""|restore-*) ;; *) echo "$(_lock_name "${NOW%% *}")가 도는 중입니다. 끝난 뒤 다시 돌리세요. 아무것도 바꾸지 않았습니다."; exit 1 ;; esac
    no_sql_running || exit 1
  fi
fi

if [ "$RELEASE" = 1 ]; then
  if [ "$HOLD" = 0 ]; then
    # 풀기까지 됐는데 할 일을 보이기 전에 창이 닫힌 것: 바꿀 것이 없으므로 보이기만 한다
    if [ "$S_stage" = ready ] && [ "$S_sched" != ENABLED ]; then
      [ -z "$NOW" ] || { echo "운영 잠금이 남아 있습니다. 되살리기를 돌리던 창이 닫힌 것이 맞으면 bash deploy/unlock.sh $PROJECT_ID"; last_words 2; }
      last_words 0
    fi
    # 비우기 전에 멈추며 저장 막기만 풀고 자동 가져오기 켜기도, 그것만 남았다는 기록도 실패한 것(되살린 자료는 없다)
    if [ "$S_stage" = before ] && [ "$S_sched" = ENABLED ]; then S_what=""
    elif [ "$S_stage" != ready ]; then
      echo "저장 막기가 걸려 있지 않아 할 일이 없습니다. 운영 잠금만 남았으면 bash deploy/unlock.sh $PROJECT_ID"; exit 0
    fi
    echo "되살리기는 멈췄거나 끝났고 자동 가져오기 켜기만 남았습니다. 켜려면 풀기 라고 적고 Enter:"
  elif [ "$S_stage" = wiped ]; then
    guide; echo "저장 막기를 풀지 않았습니다. 아무것도 바꾸지 않았습니다."; exit 1
  else
    other_window
    if [ "$S_stage" = before ]; then echo "앞선 되살리기는 운영 DB를 바꾸기 전에 멈췄습니다(운영 자료는 그대로). 저장 막기를 풀려면 풀기 라고 적고 Enter:"
    else echo "되살린 자료(${S_what})는 다 들어와 있습니다. 남은 뒷일을 끝내고 저장 막기를 풀려면 풀기 라고 적고 Enter:"; fi
  fi
  read -r OK; [ "$OK" = "풀기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  if [ "$HOLD" = 0 ]; then
    trap lock_drop EXIT
    lock_take restore || exit 1
    RC=0; release_hold || RC=$?
    [ "$RC" != 1 ] || exit 1
    # 운영 DB 를 비우기 전에 멈춘 것이면 되살린 자료가 없으므로 완료라고 하지 않는다
    [ -n "$S_what" ] || { [ "$RC" != 0 ] || state_drop; exit "$RC"; }
    last_words "$RC"
  fi
  trap cleanup EXIT
  take_over || exit 1
  if [ "$S_stage" = before ]; then RC=0; open_up || RC=$?; exit "$RC"; fi
  if [ "$S_stage" = data-in ]; then grant_live; finish; fi
  RC=0; open_up || RC=$?
  [ "$RC" != 1 ] || exit 1
  last_words "$RC"
fi

if [ -n "$BACKUP_ID" ]; then
  INFO="$(gcloud sql backups describe "$BACKUP_ID" --instance="$INSTANCE" --format='value(status,endTime)')" || { echo "백업 $BACKUP_ID 을 찾지 못했습니다. gcloud sql backups list --instance=$INSTANCE 로 번호를 확인하세요."; exit 1; }
  [[ "$INFO" == SUCCESSFUL* ]] || { echo "백업 $BACKUP_ID 이 온전하지 않습니다($INFO)."; exit 1; }
  WHEN_SEC="$(date -d "${INFO##*[[:space:]]}" +%s)" || { echo "백업 시각을 읽지 못했습니다: $INFO"; exit 1; }
  WHEN_KST="$(TZ=Asia/Seoul date -d "@$WHEN_SEC" '+%Y-%m-%d %H:%M') 백업"; WHAT="--backup $BACKUP_ID"
else
  WHEN_KST="${1:?되살릴 시각(한국 시간), 예: \"2026-12-20 15:00\"}"; WHAT="\"$WHEN_KST\""
  # 한국 시간 → UTC(Cloud SQL은 UTC로 받는다). 한국 시간으로 읽어 초로 바꾼 뒤 UTC로 적는다(-u를 함께 주면 입력도 UTC로 읽혀 9시간 어긋난다)
  WHEN_SEC="$(TZ=Asia/Seoul date -d "$WHEN_KST" +%s)" || { echo "시각을 읽지 못했습니다: $WHEN_KST"; exit 1; }
fi
WHEN_UTC="$(date -u -d "@$WHEN_SEC" +%Y-%m-%dT%H:%M:%SZ)"
# 지운 인스턴스 이름은 한동안 다시 못 쓰고 받아 둔 파일(restore/이름…)도 겹치므로, 실행 시각과 무작위 여덟 글자를 붙여 늘 새 이름. 시각만 붙이면 같은 때 시작한 두 실행의 이름이 겹쳐, 만들지 못한 쪽이 끝날 때 다른 쪽 복제본을 지운다
CLONE="${INSTANCE}-at-$(TZ=Asia/Seoul date -d "@$WHEN_SEC" +%m%d%H%M)-r$(date +%d%H%M%S)-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
echo "되살릴 때: $WHEN_KST (한국) = $WHEN_UTC (UTC), 복제본 이름: $CLONE"

# 1 = 앞선 되살리기가 운영 DB 를 비운 뒤 멈춘 것을 다시 한다: 지금 운영 DB 는 반쯤 바뀐 것이라 백업·변경 기록은 처음 받아 둔 것을 쓴다
AGAIN=0
if [ "$PRACTICE" = 0 ]; then
  echo
  if [ "$HOLD" = 1 ]; then
    other_window
    echo "앞선 되살리기가 끝나지 않았습니다. 저장 막기를 풀지 않고 처음부터 다시 합니다."
    [ "$S_stage" = before ] || { AGAIN=1; echo "사라질 입력의 목록과 되돌릴 백업은 처음에 받아 둔 것을 그대로 씁니다."; }
  fi
  [ "$(($(date +%s) - WHEN_SEC))" -le "$(((PITR_DAYS + 1) * 86400))" ] \
    || echo "주의: $((PITR_DAYS + 1))일보다 전 자료입니다. 아직 전환 전이면 그때 반영한 예전 인트라넷 자료가 버킷에 없어 자동 가져오기가 실패로 멈춥니다. 되살린 뒤 시스템 담당에게 알리세요."
  echo "운영 DB의 자료가 위 때의 것으로 바뀝니다. 그 뒤에 들어온 입력은 사라집니다(되살리기 전 상태는 백업해 둡니다)."
  echo "끝날 때까지(30분 안팎) 인트라넷은 보기만 됩니다(저장 단추를 누르면 「자료를 되살리는 중」 안내가 뜹니다). 끝나면 모두 다시 로그인해야 합니다. 계속하려면 되살리기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "되살리기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
fi
trap cleanup EXIT

if [ "$PRACTICE" = 0 ]; then
  if [ "$HOLD" = 1 ]; then
    take_over || exit 1
  else
    # 배포·비밀 바꾸기와 겹치지 않게 운영 잠금부터 얻는다(common.sh lock_take). 남의 도중 상태를 읽지 않게 확인보다 먼저다
    S_stage=""
    lock_take restore || exit 1
    # 끝나지 않은 되살리기의 잠금은 그대로 남으므로 여기서 새로 얻었으면 표시도 없어야 한다(묻는 사이 바뀐 것 막기)
    if db_exists "$HOLD_DB"; then echo "그사이 다른 되살리기가 시작됐습니다. 아무것도 바꾸지 않았습니다."; exit 1; fi
    # 켜기만 남은 앞선 기록이 있으면 그 처음 상태를 이어 쓴다. 묻는 사이 바뀌었을 수 있어 잠금을 쥔 뒤 다시 읽는다
    RC=0; state_read || RC=$?; S_stage=""
    [ "$RC" != 1 ] || { echo "되살리기 기록을 다시 확인하지 못했습니다. 잠시 뒤 다시 돌리세요."; exit 1; }
  fi
  step "0 준비 확인"
  migrate_ready || { echo "지금 직원 접속을 받는 웹 버전이 되살린 뒤 할 일(표 맞추기)을 하지 못합니다. 이전 버전으로 되돌려 둔 상태면 새 버전을 먼저 배포하고 다시 하세요."; exit 1; }
  SCHED="$(sched_now)" && [ -n "$SCHED" ] || { echo "자동 가져오기의 상태를 확인하지 못해 되살리지 않습니다."; exit 1; }
  if [ "$HOLD" = 0 ]; then
    if [ "$RC$S_sched" != 0ENABLED ]; then S_sched="$SCHED"
    elif [ "$SCHED" = PAUSED ]; then echo "앞선 되살리기가 멈춰 둔 자동 가져오기가 아직 꺼져 있습니다. 이번 되살리기가 끝나면 켭니다."; fi
    S_run="$LOCK_ID"; S_stopped=0; S_files=""; S_backup=""; S_what="$WHAT"
    stage before
    step "0-1 저장 막기·자동 가져오기 멈춤"
    # 표시 DB 가 생기는 순간부터 웹은 저장을 막는다(src/lib/restoreHold.ts). 가져오기 작업도 이 표시를 보면 아무것도 하지 않는다
    HELD=1
    sqlop gcloud sql databases create "$HOLD_DB" --instance="$INSTANCE"
  fi
  # 멈추지 못하면 되살리지 않는다
  case "$SCHED" in PAUSED|none) ;; *) gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null || { echo "자동 가져오기를 멈추지 못해 되살리지 않습니다."; exit 1; } ;; esac
  # 이미 돌고 있는 회차(손으로 돌린 것 포함)는 끝날 때까지 기다린다(운영 DB 를 비우는 동안 그 회차가 쓰지 않게)
  if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
    RUNNING=""
    # 작업 한 회차의 시간 제한(60분, common.sh deploy_job --task-timeout)보다 조금 더 기다린다
    for _ in $(seq 1 130); do
      RUNNING="$(running_execs)"
      [ -z "$RUNNING" ] && break
      echo "  돌고 있는 가져오기 회차가 끝나기를 기다립니다: $RUNNING"; sleep 30
    done
    [ -z "$RUNNING" ] || { echo "가져오기 회차가 65분 넘게 끝나지 않아 멈춥니다."; exit 1; }
  fi
fi

step "1 그때 자료로 복제본 만들기(10~20분)"
CLONED=1   # 만들기를 시작하면 실패해도 반쯤 생겼을 수 있어 끝날 때 지운다
if [ -n "$BACKUP_ID" ]; then
  # 백업은 이미 있는 인스턴스에만 되살릴 수 있다. 운영에 바로 덮지 않고, 운영과 같은 모양의 복제본에 되살린 뒤 아래를 똑같이 한다
  sqlop gcloud sql instances clone "$INSTANCE" "$CLONE"
  sqlop gcloud sql backups restore "$BACKUP_ID" --restore-instance="$CLONE" --backup-instance="$INSTANCE"
else
  sqlop gcloud sql instances clone "$INSTANCE" "$CLONE" --point-in-time="$WHEN_UTC" \
    || { echo "그 시각으로 복제본을 만들지 못했습니다. ${PITR_DAYS}일보다 전이면 백업 번호로 하세요: gcloud sql backups list --instance=$INSTANCE → $ME --backup <번호>"; exit 1; }
fi
echo "복제본 상태: $(gcloud sql instances describe "$CLONE" --format='value(state)')"
if [ "$PRACTICE" = 1 ]; then
  echo; echo "연습 끝: $WHEN_KST 자료로 복제본을 만들 수 있었습니다. 운영 DB는 그대로입니다."
  exit 0
fi

step "2 복제본 자료를 파일로 내보내기"
# 이 파일엔 평문 비밀번호·계좌가 든다. 버킷이 restore/ 를 일주일 뒤 지우게 보관 규칙을 먼저 맞춘다(손으로 setup-sync.sh 를 다시 돌리지 않아도 되게)
set_lifecycle || echo "  (버킷 보관 기간을 맞추지 못했습니다. 되살리기는 계속하고 끝에 다시 맞춥니다)"
OBJ="$BUCKET/restore/${CLONE}.sql.gz"
CLONE_SA="$(gcloud sql instances describe "$CLONE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${CLONE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
# 내보내기 전에 복제본에서 로그인을 모두 끊어 둔다: 운영 DB 에 자료가 들어오는 순간부터 옛 로그인이 통하지 않는다(common.sh cut_all_sql)
cut_all_sql | gcloud storage cp - "$BUCKET/restore/${CLONE}-cut.sql" >/dev/null
sqlop gcloud sql import sql "$CLONE" "$BUCKET/restore/${CLONE}-cut.sql" --database="$DB"
sqlop gcloud sql export sql "$CLONE" "$OBJ" --database="$DB"
grant_live

if [ "$AGAIN" = 0 ]; then
  step "3 이미 시작한 저장이 끝나기를 기다리기"
  # 막기 바로 전에 시작한 저장은 막은 뒤에도 끝까지 간다. 그 저장이 아래 백업·변경 기록에서 빠지지 않게, 진행 중 표(src/lib/saveGate.ts)에서
  # 살아 있는 줄(6분 안)이 없어질 때까지 본다. 표를 읽지 못하면 한 요청의 가장 긴 시간(5분)보다 길게 기다린다
  SAVES=x
  for i in $(seq 1 30); do
    SAVES="$(export_csv "$BUCKET/restore/${CLONE}-saves-$i.csv" "$(saves_query)" && gcloud storage cat "$BUCKET/restore/${CLONE}-saves-$i.csv" | tr -dc 0-9)" || SAVES=x
    [[ "$SAVES" =~ ^[1-9][0-9]*$ ]] || break
    echo "  저장 ${SAVES}건이 끝나기를 기다립니다"; sleep "${SAVE_WAIT_SEC:-15}"
  done
  case "$SAVES" in
    0) ;;
    ""|x) echo "  진행 중인 저장을 확인하지 못해 6분 기다립니다"; sleep "${SAVE_BLIND_SEC:-360}" ;;
    *) echo "저장 ${SAVES}건이 끝나지 않아 되살리지 않습니다."; exit 1 ;;
  esac

  step "3-1 지금 운영 DB 백업(되돌릴 길)"
  sqlop gcloud sql backups create --instance="$INSTANCE" --description="되살리기 전 ${CLONE}"
  S_backup="$(gcloud sql backups list --instance="$INSTANCE" --filter="description=\"되살리기 전 ${CLONE}\"" --limit=1 --format='value(id)')"
  [ -n "$S_backup" ] || { echo "방금 만든 백업의 번호를 확인하지 못해 되살리지 않습니다."; exit 1; }
  echo "되살리기 전 백업 번호: $S_backup"

  step "3-2 변경 기록·메일 보내는 곳·전환 뒤 정리를 마친 때 따로 받기"
  # 운영 DB 를 비우면 그 시각 뒤의 입력과 함께 그 입력의 변경 기록도 사라진다. 비우기 전에 파일로 받아 두고, 되살린 뒤 없는 것만 다시 넣는다.
  # 기간을 자르지 않고 모두 받는다: 되살리기가 멈춘 뒤 더 앞 시각으로 다시 할 때도 이 파일을 쓴다. 넣을 것은 되살린 DB 와 번호로 견주어 정한다
  S_files="$BUCKET/restore/${CLONE}"
  export_csv "$S_files-lost.csv" "$(lost_query)"
  # 메일 보내는 곳(서버·계정·비밀번호)도 지금 것을 받아 둔다(비밀번호는 잠긴 글자 그대로, 비워 둔 것은 빈 채로). 까닭은 common.sh KEEP_SETTINGS
  export_csv "$S_files-mail.csv" "$(keep_query)"
  export_csv "$S_files-closed.csv" "$(closed_query)"
  # 운영 DB 를 지우기 전에 파일이 정말 있는지 본다. 없거나 볼 수 없으면 여기서 멈춘다(운영 DB 는 아직 그대로)
  gcloud storage objects describe "$S_files-lost.csv" >/dev/null || { echo "변경 기록 파일을 확인하지 못해 되살리지 않습니다: $S_files-lost.csv"; exit 1; }
  gcloud storage objects describe "$S_files-mail.csv" >/dev/null || { echo "메일 보내는 곳 파일을 확인하지 못해 되살리지 않습니다: $S_files-mail.csv"; exit 1; }
  gcloud storage objects describe "$S_files-closed.csv" >/dev/null || { echo "전환 뒤 정리를 마친 때 파일을 확인하지 못해 되살리지 않습니다: $S_files-closed.csv"; exit 1; }
fi

step "4 운영 DB를 비운 뒤 들여오기"
# 비우기 전에 적는다: 적지 못하면 비우지 않는다. 여기부터 멈추면 저장 막기를 풀지 않는다(cleanup)
S_what="$WHAT"
S_was="$S_stage"; stage wiped || { S_stage="$S_was"; exit 1; }
# 내보낸 파일은 복제본에 있던 표만 다시 만든다. 그 시각 뒤에 생긴 표·실행 기록이 섞여 남지 않게 DB를 통째 비우고 새로 만든다
# (만드는 방식은 setup-gcp.sh와 같다. 사용자 권한은 DB를 지워도 남는다). 앞서 지우고 만들기 전에 멈췄으면 지울 DB 가 없다
RC=0; db_delete "$DB" || RC=$?   # 짧은 작업이라 --async 없음(gcloud가 받지 않음)
[ "$RC" != 1 ] || exit 1
sqlop gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
sqlop gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB"
stage data-in

finish
step "8 저장 막기 풀기"
RC=0; open_up || RC=$?
[ "$RC" != 1 ] || exit 1
last_words "$RC"
