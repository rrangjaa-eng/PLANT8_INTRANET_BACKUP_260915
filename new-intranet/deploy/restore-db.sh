#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 DB를 지난 어느 시각의 자료로 되살린다. 순서와 판단은 docs/operations.md 「DB 되살리기」.
#
#   bash deploy/restore-db.sh <PROJECT_ID> --practice "2026-12-20 15:00"   연습: 그 시각으로 복제본만 만들어 보고 지운다(운영은 그대로)
#   bash deploy/restore-db.sh <PROJECT_ID> "2026-12-20 15:00"              실제: 운영 DB 자료를 그 시각 것으로 바꾼다
#   bash deploy/restore-db.sh <PROJECT_ID> --release                       도중에 멈춘 되살리기를 끝낸 뒤: 저장 막기를 풀고 자동 가져오기를 다시 켠다
#
# 시각은 한국 시간이다. 되살릴 수 있는 범위는 최근 PITR_DAYS(deploy/config.env)일 안의 아무 시각(시각 지정 되살리기, deploy/common.sh db_protect).
# 실제 되살리기 순서: 저장 막기 표시(빈 DB <DB>_restoring)를 만들고 15분 자동 가져오기 멈춤(도는 회차가 끝날 때까지 기다림)
#   → 그 시각으로 복제본 만들기 → 복제본 자료를 파일로 내보내기 → 지금 운영 DB를 백업(되돌릴 길)
#   → 운영 DB를 비우고 파일을 들여오기 → 표시를 지우고 자동 가져오기 다시 켬 → 복제본 지움.
# 표시 DB 가 있는 동안 웹은 모든 저장을 막고 「자료를 되살리는 중」을 보인다(src/lib/restoreHold.ts, 12-24 사용자 결정 「되살리는 동안 보기만」).
# 직원에게 따로 알릴 필요가 없다. 끝나면 저절로 풀린다.
# 운영 DB 를 비우기 전에 실패하면 표시를 지우고 가져오기를 다시 켠다(운영 DB 는 그대로). 비운 뒤에 실패하면 반쯤 바뀐 DB 에
# 저장·가져오기가 들어가지 않게 막은 채 두고, 백업으로 되돌리는 명령과 --release 를 안내한다(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」).
# 운영 DB 이름·주소가 그대로라 웹·가져오기 설정을 바꿀 일이 없다. 그 시각 뒤에 들어온 입력은 사라진다(백업에는 남는다).
# 무엇이 사라졌는지는 비우기 전에 그 시각 뒤 변경 기록(app_audit_log)을 따로 받아 두었다가, 되살린 DB 의 변경 기록에 제목 앞
# 「[되살리기로 사라짐]」을 붙여 다시 넣는다. 관리팀은 변경 기록 화면에서 그 시각부터 보면 누가 무엇을 다시 넣어야 하는지 안다(지운 자료·추가한 값이 기록에 있다).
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

# 자동 가져오기 다시 켜기와 저장 막기 풀기. 끝난 되살리기와 --release 가 같은 이 함수를 쓴다.
# 되살리기 전에 이미 꺼져 있던 자동 가져오기는 켜지 않는다(PAUSED: 이 스크립트가 끈 때만 1, --release 는 되살리기가 끈 것이라 1)
PAUSED=0
# 끝날 때 정리(trap)에서도 불리므로 멈추지 않는다(gtry): 조회가 실패해도 나머지 정리를 마저 하고 --release 를 안내한다
release_hold() {
  local rc=0 ok=0
  if [ "$PAUSED" = 1 ]; then
    gtry gcloud scheduler jobs resume "$JOB" --location="$REGION" --quiet || rc=$?
    case "$rc" in 0) echo "자동 가져오기를 다시 켰습니다.";; 2) ;; *) ok=1; echo "자동 가져오기를 다시 켜지 못했습니다.";; esac
  fi
  rc=0
  gtry gcloud sql databases delete "$HOLD_DB" --instance="$INSTANCE" --quiet || rc=$?
  case "$rc" in 0) echo "저장 막기를 풀었습니다($HOLD_DB 지움).";; 2) ;; *) ok=1; echo "저장 막기 표시($HOLD_DB)를 지우지 못했습니다.";; esac
  [ "$ok" = 0 ] || { echo "다시 실행하세요: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
}

if [ "$RELEASE" = 1 ]; then
  # 운영 DB 가 없으면(비운 뒤 들여오기 전에 멈춤) 풀지 않는다: 풀면 웹·가져오기가 빈 DB 에 표를 새로 만든다
  gexists gcloud sql databases describe "$DB" --instance="$INSTANCE" \
    || { echo "운영 DB($DB)가 없습니다. 먼저 백업으로 되돌리세요(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」). 아무것도 바꾸지 않았습니다."; exit 1; }
  echo "운영 DB 자료를 확인했나요(백업으로 되돌렸거나 되살리기를 다시 끝까지 했나요)? 저장 막기를 풀려면 풀기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "풀기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  # 도중에 멈춘 되살리기가 끈 자동 가져오기다
  PAUSED=1
  NOW="$(lock_read)" || { echo "운영 잠금을 확인하지 못했습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 돌리세요."; exit 1; }
  case "$NOW" in ""|restore-*) ;; *) echo "$(_lock_name "${NOW%% *}")가 도는 중입니다. 끝난 뒤 다시 돌리세요. 아무것도 바꾸지 않았습니다."; exit 1 ;; esac
  # 도중에 멈춘 되살리기가 쥔 채 남긴 운영 잠금을 이어받아(새 이름표) 풀 때까지 쥔다. 표를 못 맞추면 저장 막기도 잠금도 그대로 둔다
  if [ -n "$NOW" ]; then lock_swap "${NOW%% *}" restore || exit 1; else lock_take restore || exit 1; fi
  if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
    migrate_db || { echo "되살린 자료의 표를 지금 버전에 맞추지 못해 저장 막기를 풀지 않았습니다. 잠시 뒤 다시 돌리고, 계속되면 개발 담당에게 위 오류를 보내 주세요."; exit 1; }
  fi
  release_hold || exit 1
  lock_drop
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
  # 배포·비밀 바꾸기와 겹치지 않게 운영 잠금부터 얻는다(common.sh lock_take). 남의 도중 상태를 읽지 않게 확인보다 먼저다
  trap lock_drop EXIT
  lock_take restore || exit 1
  # 앞선 되살리기가 도중에 멈춘 채면 그 상태부터 정리한다(그 DB 를 확인하지 않고 덮지 않게)
  if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
    echo "앞선 되살리기가 끝나지 않았습니다($HOLD_DB 있음). docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 정리한 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다."
    exit 1
  fi
fi

# 오래 걸리는 Cloud SQL 작업은 gcloud가 기다리다 먼저 그만둬도 작업은 계속 돈다 → 작업 번호를 받아 끝까지 기다린다
sqlop() {
  local op
  # if·&& 안에서 부르면 set -e 가 꺼지므로 실패를 스스로 돌려준다
  op="$("$@" --async --quiet --format='value(name)')" || return 1
  gcloud sql operations wait "$op" --timeout=unlimited >/dev/null
}

# 끝날 때(성공·실패·중단 모두) 할 일: 복제본에 준 버킷 권한 떼기, 복제본 지우기.
# 저장 막기·자동 가져오기 멈춤은 운영 DB 를 비우기 전(TOUCHED=0)이거나 끝까지 됐을 때만 푼다.
# 비운 뒤 실패하면 반쯤 바뀐 DB 에 직원 저장·가져오기가 들어가지 않게 막은 채 두고 할 일을 안내한다
HELD=0; TOUCHED=0; CLONED=0; CLONE_SA=""; LIVE_SA=""; BACKUP_NOTE=""
cleanup() {
  local rc=$?
  if [ "$HELD" = 1 ]; then
    if [ "$rc" = 0 ] || [ "$TOUCHED" = 0 ]; then
      release_hold || true
    else
      # 반쯤 바뀐 DB 에 새 버전이 뜨면 표를 새로 만든다. 운영 잠금도 쥔 채 두고 --release 가 함께 푼다
      LOCK_ID=""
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
  lock_drop
  if [ "$rc" != 0 ] && [ "$TOUCHED" = 0 ]; then echo "중간에 멈췄습니다(위 오류 참고). 운영 DB는 바꾸지 않았습니다."; fi
}
trap cleanup EXIT

if [ "$PRACTICE" = 0 ]; then
  step "0 저장 막기·자동 가져오기 멈춤"
  # 표시 DB 가 생기는 순간부터 웹은 저장을 막는다(src/lib/restoreHold.ts). 가져오기 작업도 이 표시를 보면 아무것도 하지 않는다
  HELD=1
  sqlop gcloud sql databases create "$HOLD_DB" --instance="$INSTANCE"
  if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION" \
    && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" != PAUSED ]; then
    # 멈추지 못하면 되살리지 않는다(아무것도 바꾸기 전이라 저장 막기를 풀고 끝난다)
    gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null || { echo "자동 가져오기를 멈추지 못해 되살리지 않습니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
    PAUSED=1
  fi
  # 이미 돌고 있는 회차(손으로 돌린 것 포함)는 끝날 때까지 기다린다(운영 DB 를 비우는 동안 그 회차가 쓰지 않게)
  if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
    RUNNING=""
    # 작업 한 회차의 시간 제한(60분, common.sh deploy_job --task-timeout)보다 조금 더 기다린다
    for _ in $(seq 1 130); do
      RUNNING="$(gcloud run jobs executions list --job="$JOB" --region="$REGION" --filter='NOT status.completionTime:*' --format='value(name)')"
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
set_lifecycle || echo "  (버킷 보관 기간을 맞추지 못했습니다. 되살리기는 계속합니다. 끝난 뒤 restore/ 의 파일을 지우세요)"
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
# 메일 보내는 곳(서버·계정·비밀번호)도 지금 것을 받아 둔다(비밀번호는 잠긴 글자 그대로, 비워 둔 것은 빈 채로). 까닭은 common.sh KEEP_SETTINGS
KEEP="$BUCKET/restore/${CLONE}-mail.csv"; KEEP_TABLE_SQL="$BUCKET/restore/${CLONE}-mail-table.sql"; KEEP_SQL="$BUCKET/restore/${CLONE}-mail.sql"
sqlop gcloud sql export csv "$INSTANCE" "$KEEP" --database="$DB" "${CSV_OPTS[@]}" --query="$(keep_query)"
gcloud storage objects describe "$KEEP" >/dev/null || { echo "메일 보내는 곳 파일을 확인하지 못해 되살리지 않습니다: $KEEP"; exit 1; }
keep_table_sql | gcloud storage cp - "$KEEP_TABLE_SQL" >/dev/null
keep_sql | gcloud storage cp - "$KEEP_SQL" >/dev/null

step "4 운영 DB를 비운 뒤 들여오기"
# 여기부터 실패하면 저장 막기·가져오기 멈춤을 풀지 않는다(cleanup)
TOUCHED=1
# 내보낸 파일은 복제본에 있던 표만 다시 만든다. 그 시각 뒤에 생긴 표·실행 기록이 섞여 남지 않게 DB를 통째 비우고 새로 만든다
# (만드는 방식은 setup-gcp.sh와 같다. 사용자 권한은 DB를 지워도 남는다)
locked gcloud sql databases delete "$DB" --instance="$INSTANCE" --quiet   # 짧은 작업이라 --async 없음(gcloud가 받지 않음)
sqlop gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
sqlop gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB"

step "4-2 메일 보내는 곳은 지금 것 그대로"
# 여기서 실패해도 자료는 이미 되살렸다: 다시 적을 곳을 알리고 계속한다
if sqlop gcloud sql import sql "$INSTANCE" "$KEEP_TABLE_SQL" --database="$DB" &&
  sqlop gcloud sql import csv "$INSTANCE" "$KEEP" --database="$DB" --table="$KEEP_TABLE" --columns="$KEEP_COLS" "${CSV_OPTS[@]}" &&
  sqlop gcloud sql import sql "$INSTANCE" "$KEEP_SQL" --database="$DB"; then
  echo "시스템 설정의 메일 서버·계정·비밀번호·보내는 주소를 되살리기 전 것 그대로 두었습니다."
else
  KEEP_NOTE="반려 메일 보내는 곳을 지금 것으로 되돌리지 못했습니다. 인트라넷 → 시스템 설정 → 반려 메일에서 서버·계정·비밀번호를 다시 저장하고 시험 발송으로 확인하세요."
  echo "$KEEP_NOTE"
fi

step "5 사라진 입력의 변경 기록 다시 넣기"
# 자료는 이미 되살렸다. 여기서 실패해도 되살리기는 끝난 것으로 보고(저장 막기는 푼다) 파일 위치만 알린다
LOST_WHO="$BUCKET/restore/${CLONE}-lost-who.csv"
put_back() {
  sqlop gcloud sql import sql "$INSTANCE" "$LOST_TABLE_SQL" --database="$DB" &&
  sqlop gcloud sql import csv "$INSTANCE" "$LOST" --database="$DB" --table="$LOST_TABLE" --columns="$LOST_COLS" "${CSV_OPTS[@]}" &&
  sqlop gcloud sql import sql "$INSTANCE" "$LOST_SQL" --database="$DB"
}
if put_back; then
  echo "변경 기록에 다시 넣었습니다. 인트라넷 → 변경 기록에서 기간을 $(TZ=Asia/Seoul date -d "@$WHEN_SEC" +%Y-%m-%d)부터로 두고 「${LOST_MARK}」 줄을 보면 누가 무엇을 다시 넣어야 하는지 압니다."
  if sqlop gcloud sql export csv "$INSTANCE" "$LOST_WHO" --database="$DB" "${CSV_OPTS[@]}" \
      --query="SELECT COALESCE(MAX(actor_name), actor_id), COUNT(*) FROM app_audit_log WHERE created_at >= '${LOST_FROM}' AND title LIKE '${LOST_MARK}%' AND actor_id <> 'system' GROUP BY actor_id UNION ALL SELECT '(끝)', 0" \
    && WHO="$(gcloud storage cat "$LOST_WHO")"; then
    echo "사라진 입력을 한 사람과 건수:"
    printf '%s\n' "$WHO" | tr -d '"' | grep -v '^(끝),' | sed 's/^/  /; s/,/: /' || echo "  없음"
  else
    echo "사람별 건수는 보이지 못했습니다. 변경 기록 화면에서 보세요."
  fi
else
  echo "변경 기록에 다시 넣지 못했습니다. 사라진 입력 목록 파일: $LOST (일주일 뒤 저절로 지워짐, 되살린 시각 한 시간 전 기록부터 들어 있음)"
fi

step "6 되살린 자료의 표를 지금 버전에 맞추기"
migrate_db || { echo "표를 맞추지 못했습니다. 자료는 되살렸습니다."; exit 1; }

echo
echo "완료: 운영 DB 자료를 $WHEN_KST 시점으로 되살렸습니다. 그 시각 뒤 입력은 위 5단계 안내대로 변경 기록에서 찾아 다시 넣습니다. 저장 막기는 곧 풀립니다. 인트라넷에 로그인해 그 시각 자료가 보이는지 확인하세요."
[ -z "${KEEP_NOTE:-}" ] || echo "할 일: $KEEP_NOTE"
echo "다음 가져오기 회차가 그때 반영한 예전 인트라넷 자료로 기준을 다시 만들고 그 뒤 변경을 다시 가져옵니다(시스템 설정 > 자료 가져오기·전환에서 확인)."
