# deploy/*.sh와 GitHub 자동 배포가 함께 쓰는 값·배포 명령. 직접 실행하지 않고 `. deploy/common.sh`로 읽는다.
# 값은 deploy/config.env 한 곳에 있다. 스크립트에 넘긴 PROJECT_ID가 설정과 다르면 멈춘다(다른 프로젝트에 반쯤 배포되지 않게).
_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_cfg() { sed -n "s/^$1=\\([^[:space:]]*\\)\$/\\1/p" "$_COMMON_DIR/config.env"; }
for _k in REGION INSTANCE SERVICE JOB UPLOAD_SVC AR_REPO DB DB_USER DB_VERSION DEPLOY_SA_NAME WIF_POOL WIF_PROVIDER JOB_SA_NAME JOB_ROLE EC2_SA_NAME SIGN_SA_NAME SECRET_DB_PASS SECRET_SESSION SECRET_UPLOAD_TOKEN WEB_SA_NAME BACKUP_DAYS PITR_DAYS CODE_REPO WORK_HOURS URGENT_LABEL PROJECT_NUMBER FILE_BUCKET_SUFFIX FILE_DELETE_DAYS FILE_SOFT_DELETE_DAYS; do
  _v="$(_cfg "$_k")"; [ -n "$_v" ] || { echo "deploy/config.env에 $_k 값이 없습니다." >&2; exit 1; }
  printf -v "$_k" '%s' "$_v"
done
if [ -n "${PROJECT_ID:-}" ] && [ "$PROJECT_ID" != "$(_cfg PROJECT_ID)" ]; then
  echo "넘긴 프로젝트($PROJECT_ID)가 deploy/config.env의 PROJECT_ID($(_cfg PROJECT_ID))와 다릅니다. 아무것도 바꾸지 않고 멈춥니다." >&2; exit 1
fi
PROJECT_ID="$(_cfg PROJECT_ID)"
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
# 첨부 파일 전용 버킷. 웹이 환경 변수 FILE_BUCKET 으로 이 이름을 받는다(deploy_service)
FILE_BUCKET="${PROJECT_ID}-${FILE_BUCKET_SUFFIX}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
sa_email() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$PROJECT_ID"; }
JOB_SA="$(sa_email "$JOB_SA_NAME")"; DEPLOY_SA="$(sa_email "$DEPLOY_SA_NAME")"
EC2_SA="$(sa_email "$EC2_SA_NAME")"; SIGN_SA="$(sa_email "$SIGN_SA_NAME")"
WEB_SA="$(sa_email "$WEB_SA_NAME")"
# 되살리는 동안 직원 화면을 '보기만'으로 막는 표시: 운영 DB 와 같은 인스턴스의 빈 DB 하나(운영 DB 를 지우고 다시 만들어도 남는다).
# 웹(src/lib/cutover.ts savesBlocked)과 가져오기 작업이 이 DB 가 있으면 저장·가져오기를 하지 않는다. 이름 규칙은 src/lib/restoreHold.ts 와 같다
HOLD_DB="${DB}_restoring"
# 처음 설치(setup-gcp.sh)가 도는 중이라는 표시: 같은 방식의 빈 DB. 운영 DB 를 만들기 전에 만들고 지문 대조까지 끝나면 지운다. 남아 있으면 도중에 멈춘 것이다
INSTALL_DB="${DB}_installing"
# 운영을 바꾸는 일(배포·비밀 바꾸기·DB 되살리기·설정 스크립트)이 겹치지 않게 하는 잠금 하나. 아래 lock_take·lock_drop
LOCK_JOB="${SERVICE}-lock"
LOCK_ID="${LOCK_ID:-}"
# 되살리기로 사라진 입력의 변경 기록을 되살린 DB 에 다시 넣을 때 제목 앞에 붙이는 표시(restore-db.sh). 글자는 src/lib/restoreHold.ts RESTORE_LOST_MARK 와 같다
LOST_MARK="[되살리기로 사라짐] "
# 비밀번호를 바꾼 변경 기록의 메모(lost_who_query). 글자는 src/lib/audit.ts PASS_CHANGED_NOTE 와 같다
PASS_NOTE="비밀번호를 바꿨습니다(값은 남기지 않음)."
# 메모를 한 값으로 맞추기 전의 복구 명령(recover-admin.ts)이 남긴 글. 이미 적힌 기록은 그대로이므로 함께 찾는다
PASS_NOTE_OLD="비밀번호를 새로 정함(값은 남기지 않음)."
# 그 기록을 받아 두는 임시 표와 다시 넣는 SQL(restore-db.sh finish 가 되살린 DB 에서 돌린다).
# 기록은 번호(id)까지 그대로 받아 그 번호로 다시 넣는다. 번호가 같은 기록인지로 견주므로 같은 초·같은 내용의 기록이 여럿이어도 건수가 맞고,
# 여러 번 되살리거나 도중에 멈춰 다시 돌려도 같은 기록이 두 번 들어가지 않는다
LOST_TABLE=app_audit_restore_tmp
LOST_COLS="id,created_at,actor_id,actor_name,kind,action,target_num,pro_num,title,detail"
# 맨 끝의 표시 줄(action = 표시)은 기록이 하나도 없어도 파일이 늘 생기게 하고, 파일이 끝까지 왔는지도 알려 준다
lost_query() { printf "SELECT %s FROM app_audit_log UNION ALL SELECT 9000000000000000000,'2000-01-01 00:00:00','system',NULL,'login','표시',NULL,NULL,'',NULL" "$LOST_COLS"; }
# lost = 이번 되살리기로 사라진 입력, here = 1 이미 있음 · 2 그 번호를 다른 기록이 씀, gone = 딸린 프로젝트가 되살린 자료에 없음
# oid = 처음 적힌 번호. 그 번호를 다른 기록이 쓰고 있어 새 번호로 넣을 때 detail 의 restoreId 에 적어 둔다. 몇 번을 되살리고 되돌려도
# 같은 기록인지는 늘 이 번호로 견준다(새 번호로 견주면 원래 기록이 살아 돌아와도 「사라짐」 줄이 하나 더 생긴다)
lost_table_sql() {
  cat <<SQL
DROP TABLE IF EXISTS ${LOST_TABLE};
CREATE TABLE ${LOST_TABLE} LIKE app_audit_log;
ALTER TABLE ${LOST_TABLE} ADD COLUMN lost TINYINT NOT NULL DEFAULT 0, ADD COLUMN here TINYINT NOT NULL DEFAULT 0, ADD COLUMN gone TINYINT NOT NULL DEFAULT 0, ADD COLUMN oid BIGINT NULL;
SQL
}
#   lost_sql <1 = 메일 보내는 곳을 지금 것으로 두었음, 0 = 못 두었음>
# 표시를 붙이지 않는 것: 로그인·열람, 앞선 되살리기가 이미 표시한 것(그때의 손실이다), 지금 것으로 둔 메일 보내는 곳만 바꾼 설정 기록(그 변경은 살아 있다).
# 사라진 프로젝트의 번호는 되살린 뒤 새 프로젝트가 다시 받는다. 그대로 두면 그 기록이 새 프로젝트의 것으로 보이므로 연결을 끊고 번호는 글로 남긴다
lost_sql() {
  local same="a.created_at = t.created_at AND a.actor_id = t.actor_id AND a.kind = t.kind AND a.action = t.action"
  # 되살린 DB 의 기록 a 가 받아 둔 기록 t 와 같은 기록인가. 새 번호로 들어간 것은 때(created_at 색인)로 찾는다
  local twin="(a.id = t.oid OR CASE WHEN JSON_VALID(a.detail) THEN JSON_EXTRACT(a.detail, '\$.restoreId') END = t.oid) AND ${same}"
  local cols="actor_id, actor_name, kind, action, target_num, pro_num, title, detail"
  local put="t.actor_id, t.actor_name, t.kind, t.action, IF(t.gone = 1 AND t.kind = 'project', NULL, t.target_num), IF(t.gone = 1, NULL, t.pro_num),
       IF(t.lost = 1, LEFT(CONCAT('${LOST_MARK}', t.title), 255), t.title)"
  local detail="CASE WHEN t.gone = 0 THEN t.detail
            WHEN t.detail IS NULL THEN JSON_OBJECT('note', CONCAT('되살린 자료에 없는 프로젝트입니다(원래 번호 ', t.pro_num, ').'))
            WHEN JSON_VALID(t.detail) THEN JSON_SET(t.detail, '\$.note', CONCAT_WS(' ', JSON_UNQUOTE(JSON_EXTRACT(t.detail, '\$.note')), CONCAT('되살린 자료에 없는 프로젝트입니다(원래 번호 ', t.pro_num, ').')))
            ELSE t.detail END"
  cat <<SQL
START TRANSACTION;
INSERT INTO ${LOST_TABLE} (created_at, actor_id, kind, action, title) SELECT NULL, '', '', '', '' FROM (SELECT 1 one) o WHERE NOT EXISTS (SELECT 1 FROM ${LOST_TABLE} x WHERE x.action = '표시');
DELETE FROM ${LOST_TABLE} WHERE action = '표시';
UPDATE ${LOST_TABLE} t SET t.oid = COALESCE(CASE WHEN JSON_VALID(t.detail) THEN JSON_EXTRACT(t.detail, '\$.restoreId') END, t.id);
UPDATE ${LOST_TABLE} t SET
  t.lost = t.kind <> 'login' AND t.action <> '열람' AND t.title NOT LIKE '${LOST_MARK}%'
    AND NOT ($1 = 1 AND t.kind = 'setting' AND CASE WHEN JSON_VALID(t.detail) THEN COALESCE(JSON_CONTAINS('["${KEEP_SETTINGS// /\",\"}"]', JSON_KEYS(t.detail, '\$.changes')), 0) ELSE 0 END)
    AND NOT EXISTS (SELECT 1 FROM app_audit_log a WHERE ${twin} AND a.title NOT LIKE '${LOST_MARK}%'),
  t.gone = t.pro_num IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fone_project p WHERE p.pro_num = t.pro_num);
UPDATE ${LOST_TABLE} t SET t.here = CASE
  WHEN EXISTS (SELECT 1 FROM app_audit_log a WHERE ${twin}) THEN 1
  WHEN NOT EXISTS (SELECT 1 FROM app_audit_log a WHERE a.id = t.id) THEN 0
  ELSE 2 END;
UPDATE ${LOST_TABLE} t SET t.detail = JSON_SET(CASE WHEN t.detail IS NULL THEN '{}' WHEN JSON_VALID(t.detail) THEN t.detail ELSE JSON_OBJECT('note', t.detail) END, '\$.restoreId', t.oid) WHERE t.here = 2;
INSERT INTO app_audit_log (id, created_at, ${cols})
SELECT t.id, t.created_at, ${put}, ${detail}
  FROM ${LOST_TABLE} t WHERE t.here = 0 ORDER BY t.id;
INSERT INTO app_audit_log (created_at, ${cols})
SELECT t.created_at, ${put}, ${detail}
  FROM ${LOST_TABLE} t WHERE t.here = 2 ORDER BY t.id;
COMMIT;
SQL
}
# 되살릴 자료(복제본)에 「지금까지의 로그인을 모두 끊음」을 적는 SQL. 복제본을 내보내기 전에 돌려, 운영 DB 에 들어오는 자료가 처음부터 이것을 담고 있게 한다:
# 들어온 뒤에 끊으면 그사이(표 맞추기가 실패하면 고칠 때까지) 그 시각 뒤에 막은 직원의 옛 로그인이 다시 통한다.
# 적는 값은 src/lib/repo/members.ts cutAllSessions 와 같다(tests/after-restore.test.ts 가 둘 다 실제로 돌린다). 표는 sql/ 파일로 만든다(그 표가 생기기 전 시각일 때).
# 시각은 DB 시계가 아니라 돌리는 곳의 시계로 적는다(tests/no-db-clock.test.ts)
cut_all_sql() {
  cat "$_COMMON_DIR/../sql/010_session_cut.sql"
  cat <<SQL
INSERT INTO app_session_cut (neo_id, cut_at)
  SELECT * FROM (SELECT '*' neo_id, GREATEST($(date +%s), COALESCE(MAX(cut_at), 0) + 1) cut_at FROM app_session_cut) n ON DUPLICATE KEY UPDATE cut_at = n.cut_at;
SQL
}
# 되살리기 끝에 보여 줄 목록(이번에 사라진 것만). 줄 첫 칸이 종류:
#   사람 = 이름(아이디)과 건수, 가장 이른 날짜. 이름은 그 사람의 가장 최근 기록의 이름이다
#   계정 = 되돌아간 직원 계정 일(로그인 막기·비밀번호·팀·결재 역할·추가·삭제)의 대상, 바뀐 뒤 값, 때. 되돌아가면 막은 계정이 다시 열리므로 관리팀이 다시 한다.
#          이름만 바꾼 것·잠금 풀기는 뺀다. 가운데 칸에는 쉼표를 넣지 않는다(restore-db.sh finish 가 뒤에서부터 칸을 가른다)
#   끝   = 끝까지 받았다는 줄
lost_who_query() {
  # 바뀐 뒤 값. 그 칸이 안 바뀌었으면 NULL 이라 아래 CONCAT 이 통째로 빠진다. 비운 것은 '없음'
  local after="(CASE WHEN JSON_EXTRACT(m.d, '\$.changes.%s') IS NOT NULL THEN COALESCE(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(m.d, '\$.changes.%s[1]')), 'null'), ''), '없음') END)"
  tr '\n' ' ' <<SQL
SELECT '사람', COALESCE(CONCAT(NULLIF(SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(t.actor_name, '') ORDER BY t.created_at DESC, t.id DESC SEPARATOR '|'), '|', 1), ''), ' (', t.actor_id, ')'), t.actor_id),
       COUNT(*), DATE_FORMAT(MIN(t.created_at), '%Y-%m-%d')
  FROM ${LOST_TABLE} t WHERE t.lost = 1 AND t.actor_id <> 'system' GROUP BY t.actor_id
UNION ALL
SELECT '계정', w.title, w.what, w.at FROM (
  SELECT m.title, m.at, REPLACE(CONCAT_WS(' · ',
         CASE WHEN m.action IN ('추가', '삭제') THEN m.action END,
         CASE $(printf "$after" neo_auth neo_auth) WHEN '1' THEN '로그인 허용' WHEN '0' THEN '로그인 차단' END,
         CONCAT('팀 ', $(printf "$after" neo_subteam neo_subteam)),
         CONCAT('결재 역할 ', $(printf "$after" neo_manager neo_manager)),
         CASE WHEN JSON_EXTRACT(m.d, '\$.note') LIKE '%${PASS_NOTE}%' OR JSON_EXTRACT(m.d, '\$.note') LIKE '%${PASS_NOTE_OLD}%' THEN '비밀번호 바꿈' END), ',', ' ') what
    FROM (SELECT t.title, t.action, DATE_FORMAT(t.created_at, '%Y-%m-%d %H:%i') at, CASE WHEN JSON_VALID(t.detail) THEN t.detail END d
            FROM ${LOST_TABLE} t WHERE t.lost = 1 AND t.kind = 'member') m) w
 WHERE w.what <> ''
UNION ALL SELECT '끝', '', '', ''
SQL
}
# 지금 살아 있는 저장 건수. 진행 중 표와 「도중에 꺼진 것으로 보는 때」는 src/lib/saveGate.ts(SAVE_MAX_MIN)와 같다. 시각은 앱과 같이 한국 시간으로 준다
saves_query() { printf "SELECT COUNT(*) FROM app_save_running WHERE started_at >= '%s'" "$(TZ=Asia/Seoul date -d '-6 min' '+%Y-%m-%d %H:%M:%S')"; }
# 되살려도 지금 것을 그대로 두는 설정: 시스템 설정의 메일 보내는 곳(서버·포트·계정·비밀번호·보내는 주소) 한 벌.
# 비밀번호는 로그인 서명 키로 잠겨 있어, 되살릴 시각 뒤에 키를 바꿨으면 그때의 값은 아무도 풀 수 없다. 비밀번호만 지금 것으로 두면
# 그때의 서버·계정과 짝이 맞지 않으므로 한 벌을 함께 둔다. 이름은 src/lib/settingsRules.ts MAIL_LINK_KEYS 와 같다
KEEP_SETTINGS="smtpHost smtpPort smtpUser smtpPass mailFrom"
KEEP_TABLE=app_setting_restore_tmp
KEEP_COLS="k,v,updated_at,updated_by"
_keep_in() { printf "'%s'" "${KEEP_SETTINGS// /\',\'}"; }
# 맨 끝 표시 줄(_none)은 저장된 것이 하나도 없어도 파일이 늘 생기게 하고, 들여온 표가 끝까지 온 것인지도 알려 준다
keep_query() { printf "SELECT %s FROM app_setting WHERE k IN (%s) UNION ALL SELECT '_none','','2000-01-01 00:00:00',NULL" "$KEEP_COLS" "$(_keep_in)"; }
keep_table_sql() {
  cat <<SQL
DROP TABLE IF EXISTS ${KEEP_TABLE};
CREATE TABLE ${KEEP_TABLE} LIKE app_setting;
SQL
}
# 지금 비워 둔 것·없던 것도 그대로여야 하므로 되살린 한 벌을 지우고 넣는다. 지우기와 넣기는 함께 확정한다(하나라도 실패하면 되살린 한 벌 그대로).
# 표시 줄이 오지 않았으면(파일이 끝까지 오지 않음) 첫 문장이 오류로 끝나 아무것도 바꾸지 않는다
keep_sql() {
  cat <<SQL
START TRANSACTION;
INSERT INTO ${KEEP_TABLE} (k, v, updated_at) SELECT NULL, '', '2000-01-01 00:00:00' FROM (SELECT 1 one) o WHERE NOT EXISTS (SELECT 1 FROM ${KEEP_TABLE} x WHERE x.k = '_none');
DELETE FROM app_setting WHERE k IN ($(_keep_in));
INSERT INTO app_setting (${KEEP_COLS}) SELECT ${KEEP_COLS} FROM ${KEEP_TABLE} t WHERE t.k <> '_none';
COMMIT;
DROP TABLE ${KEEP_TABLE};
SQL
}
# 한 달 뒤 정리(sync-job.ts closeAfterCutover)를 마친 때. 이 사실은 되살아나는 운영 DB 안에만 있어, 정리 전 시각으로 되살리면 정리로 지운 예전 비밀번호 지문·적어 둔 업체 이름이
# 돌아오고 정리는 안 한 것이 된다. 정리는 다시 돌릴 수 없다(가져오기 작업을 지웠다). 그래서 비우기 전에 받아 두었다가 되살린 DB 에 그 결과를 다시 적는다.
# 「전환 상태|전환이 끝난 때|정리를 마친 때」 한 줄(없는 것은 빈 칸)과 표시 줄(끝). 전환이 끝난 때는 어느 전환을 정리한 것인지 가른다
closed_query() { echo "SELECT CONCAT(status, '|', COALESCE(DATE_FORMAT(finished_at, '%Y-%m-%d %H:%i:%s'), ''), '|', COALESCE(DATE_FORMAT(closed_at, '%Y-%m-%d %H:%i:%s'), '')) FROM app_cutover WHERE id = 1 UNION ALL SELECT '끝'"; }
#   closed_sql <전환이 끝난 때> <정리를 마친 때>
# 지우는 것은 scripts/sync-job.ts clearPasswordNotes·clearPartnerKeep, src/lib/cutover.ts noteCutoverClosed 와 같다(tests/after-restore.test.ts 가 실제로 돌린다).
# 그 전환이 끝나기 전으로 되살렸거나 그 뒤 다시 한 다른 전환이면 아무것도 하지 않는다: 전환을 다시 하거나 한 달 동안 견줄 때 그 지문과 적어 둔 업체 이름을 쓴다
closed_sql() {
  local done="EXISTS (SELECT 1 FROM app_cutover c WHERE c.id = 1 AND c.status = 'done' AND c.finished_at = '$1')"
  cat <<SQL
START TRANSACTION;
DELETE FROM app_cutover_pass WHERE ${done};
DELETE FROM app_partner_account_keep WHERE ${done};
UPDATE app_partner_info SET com_name = NULL, base_name = NULL, has_base = 0 WHERE ${done};
UPDATE app_sync_state SET old_input_sig = NULL WHERE id = 1 AND ${done};
UPDATE app_cutover SET closed_at = '$2' WHERE id = 1 AND status = 'done' AND finished_at = '$1' AND closed_at IS NULL;
COMMIT;
SQL
}
# 올리는 코드의 커밋. 웹·가져오기 작업·받는 곳에 APP_COMMIT 으로 넣어 화면과 「운영이 main 보다 뒤처졌나」 확인이 쓴다.
# 자동 배포는 GitHub 가 받은 커밋, Cloud Shell 손 배포는 받아 둔 코드의 커밋이다
APP_COMMIT="${APP_COMMIT:-$(git -C "$_COMMON_DIR" rev-parse HEAD 2>/dev/null || echo unknown)}"

# 근무 시간 배포 미루기(2026-12-28 사용자 결정, src/lib/deployWindow.ts 와 같은 규칙). GitHub 자동 배포의 「배포 시각 확인」이 부른다.
# 새 버전이 뜨면 직원이 열어 둔 화면의 저장이 실패하므로, 평일(공휴일도 평일처럼) 근무 시간에 합친 것은 근무가 끝난 뒤 정해진 배포가 올린다.
# 근무 시간인지는 main 에 들어온 때(합친 커밋의 시각)로 본다: GitHub 가 늦게 시작해도 배포 뒤처짐 경고(src/lib/deployLag.ts)와 같은 예정 시각이 나오게.
#   deploy_window <이벤트> <합친 때 유닉스 초> <그 커밋 PR 의 표시들, 줄마다 하나>  → 첫 줄 go 또는 wait, 둘째 줄 까닭
deploy_window() {
  local ev="$1" at="$2" labels="$3" from="${WORK_HOURS%-*}" to="${WORK_HOURS#*-}" dow h
  case "$ev" in
    workflow_dispatch) printf 'go\n손으로 돌림(Run workflow): 곧바로 배포합니다.\n'; return ;;
    schedule) printf 'go\n근무가 끝난 뒤 정해진 배포입니다.\n'; return ;;
  esac
  if printf '%s\n' "$labels" | grep -qxF "$URGENT_LABEL"; then printf 'go\nPR 에 「%s」 표시가 있어 곧바로 배포합니다.\n' "$URGENT_LABEL"; return; fi
  dow="$(TZ=Asia/Seoul date -d "@$at" +%u)"; h="$(TZ=Asia/Seoul date -d "@$at" +%H)"
  if [ "$dow" -le 5 ] && [ "$((10#$h))" -ge "$((10#$from))" ] && [ "$((10#$h))" -lt "$((10#$to))" ]; then
    printf 'wait\n평일 근무 시간(%s~%s시)이라 %s시 뒤 정해진 배포가 올립니다. 급하면 Actions 「Run workflow」로 곧바로 배포하세요.\n' "$((10#$from))" "$((10#$to))" "$((10#$to))"
  else
    printf 'go\n근무 시간이 아니라 곧바로 배포합니다.\n'
  fi
}
# 그 커밋을 만든 PR 에 합칠 때 「급함」 표시가 있었으면 그 표시 이름, 아니면 빈 값. 읽지 못하면 실패.
# 판정은 배포 뒤처짐 경고와 같은 함수 하나(src/lib/deployWindow.ts urgentAtMerge)다: 합친 뒤에 떼거나 붙인 것은 상관없다. Node 22 가 있어야 한다
#   urgent_label <저장소> <합친 커밋>
urgent_label() {
  local pulls n ev all='[]'
  pulls="$(tryread gh api "repos/$1/commits/$2/pulls")" || return 1
  # 쓰는 칸만 남긴다(PR 본문이 길면 아래 환경 변수로 넘길 수 없다)
  pulls="$(jq -c --arg s "$2" 'map(select(.merge_commit_sha == $s) | {number, merge_commit_sha, merged_at, labels: [.labels[]? | {name}]})' <<<"$pulls")" || return 1
  for n in $(jq -r '.[].number' <<<"$pulls"); do
    ev="$(tryread gh api --paginate "repos/$1/issues/$n/events?per_page=100" --jq '.[]')" || return 1
    all="$(jq -cs --argjson all "$all" --argjson n "$n" '$all + map(select(.event == "labeled" or .event == "unlabeled") | {event, created_at, label, issue: {number: $n}})' <<<"$ev")" || return 1
  done
  PULLS="$pulls" EVENTS="$all" node --experimental-strip-types --no-warnings --input-type=module -e '
    const { urgentAtMerge, URGENT_LABEL } = await import(process.argv[1]);
    if (urgentAtMerge(JSON.parse(process.env.PULLS), JSON.parse(process.env.EVENTS)).has(process.argv[2])) console.log(URGENT_LABEL);
  ' "$_COMMON_DIR/../src/lib/deployWindow.ts" "$2"
}
# 읽기 명령을 세 번까지 다시 해 본다(뒤에 조금씩 쉬며). 끝내 안 되면 실패: 부른 쪽이 「없음」으로 넘겨짚지 않는다
tryread() {
  local i out
  for i in 1 2 3; do
    if out="$("$@")"; then printf '%s' "$out"; return 0; fi
    [ "$i" = 3 ] || sleep "${READ_WAIT_SEC:-10}"
  done
  return 1
}
# 운영 웹 전체(JSON). 운영 웹이 아직 없으면 빈 값, 읽지 못하면 실패
web_json() {
  local rc=0
  gtry gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" || rc=$?
  [ "$rc" != 2 ] || return 0
  [ "$rc" = 0 ] || return 1
  gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json
}
# 그 버전에 든 커밋(APP_COMMIT). 그 버전에 값이 없으면 빈 값, 읽지 못하면 실패
rev_commit() {
  local json
  [ -n "$1" ] || return 0
  json="$(gcloud run revisions describe "$1" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
  jq -r '[.spec.containers[].env[]? | select(.name == "APP_COMMIT") | .value][0] // empty' <<<"$json"
}
# 지금 직원 접속을 받는 버전 이름 하나(운영 웹 JSON 에서). 한 번도 접속을 받은 적이 없으면(첫 배포가 뜨지 못함) 빈 값.
# 접속이 여러 버전으로 나뉘었거나 어디로 가는지 적혀 있지 않으면 하나를 짐작하지 않고 실패한다: 엉뚱한 버전의 비밀·표·커밋을 따르게 된다
_serving_rev() {
  jq -r '([.status.traffic[]? | select((.percent // 0) > 0) | .revisionName] | unique) as $r
    | if ($r | length) == 1 and $r[0] != null then $r[0]
      elif ($r | length) == 0 and (.status.latestReadyRevisionName // "") == "" then ""
      else error("직원 접속을 받는 버전이 하나로 정해져 있지 않습니다: " + ($r | tostring)) end' <<<"$1"
}
# 지금 직원 접속을 받는 버전 전체(JSON). 운영 웹이 없거나 접속을 받는 버전이 없으면 빈 값
serving_json() {
  local json rev
  json="$(web_json)" || return 1
  [ -n "$json" ] || return 0
  rev="$(_serving_rev "$json")" || return 1
  [ -n "$rev" ] || return 0
  gcloud run revisions describe "$rev" --project="$PROJECT_ID" --region="$REGION" --format=json
}
# 버전·작업·서비스 JSON(표준 입력)에서 환경 변수 값 하나
_env_of() { jq -r --arg n "$1" '[.. | objects | select(.name? == $n) | .value? // empty][0] // empty'; }
# 지금 직원 접속을 받는 운영 버전의 커밋
serving_commit() { local json; json="$(serving_json)" || return 1; [ -z "$json" ] || _env_of APP_COMMIT <<<"$json"; }
# 버전·작업 JSON(표준 입력)의 이미지. 버전은 정말 도는 이미지의 지문(digest)을 답한다: 꼬리표(…:커밋)는 같은 커밋을 다시 빌드하면 다른 이미지를 가리킨다
_img_of() { jq -r '(.status.imageDigest? // ([.spec | .. | objects | .image? // empty][0])) // empty'; }
_same_img() { [ "${1##*@}" = "${2##*@}" ]; }
# 예전 서버 덤프 받는 곳에서 지금 정말 올리기를 받는 버전의 「이미지 커밋」. 설정에 적힌 새 버전이 뜨지 못했으면 둘이 다르다.
# 받는 버전이 하나로 정해져 있지 않으면 빈 값(맞춰야 할 것으로 본다), 읽지 못하면 실패
_upload_at() {
  local json rev
  json="$(gcloud run services describe "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
  rev="$(_serving_rev "$json" 2>/dev/null)" || rev=""
  [ -n "$rev" ] || return 0
  json="$(gcloud run revisions describe "$rev" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
  printf '%s %s' "$(_img_of <<<"$json")" "$(_env_of APP_COMMIT <<<"$json")"
}
# 자동 가져오기 작업과 예전 서버 덤프 받는 곳을 지금 직원 접속을 받는 웹에 맞춘다(같은 이미지·커밋). 셋은 한 이미지로 만든 한 벌이다.
# 이번 실행이 잘됐는지나 설정에 적힌 값이 아니라, 셋이 정말 쓰는 이미지 지문과 커밋을 읽어 견준다(커밋을 모르는 손 배포도 이미지로 맞춘다).
# 배포가 어디서 끝나든(성공·실패·취소), 이전 버전으로 되돌린 뒤에도, 손 배포 뒤에도, 정해진 배포가 건너뛸 때도 이것 하나로 맞춘다.
# 이미 맞으면 아무것도 하지 않으므로 도중에 끊겼으면 다시 돌리면 이어서 맞춘다.
# 작업의 WEB_COMMIT 은 「운영이 main 보다 뒤처졌나」를 볼 때 쓰는 직원 접속을 받는 웹의 커밋이다(scripts/sync-job.ts).
#   follow_web        → 다른 것만 고친다(운영 잠금 필요)
#   follow_web check  → 고치지 않고 다른 것의 이름만 적는다. 다 맞으면 빈 값
follow_web() {
  local web c img json bad=0 up
  web="$(tryread serving_json)" || { echo "직원 접속을 받는 버전을 확인하지 못했습니다." >&2; return 1; }
  [ -n "$web" ] || return 0
  c="$(_env_of APP_COMMIT <<<"$web")"; c="${c:-unknown}"
  img="$(_img_of <<<"$web")"; [ -n "$img" ] || { echo "직원 접속을 받는 버전의 이미지를 읽지 못했습니다." >&2; return 1; }
  if gexists gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION"; then
    json="$(gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
    if _same_img "$(_img_of <<<"$json")" "$img" && [ "$(_env_of APP_COMMIT <<<"$json")" = "$c" ] && [ "$(_env_of WEB_COMMIT <<<"$json")" = "$c" ]; then :
    elif [ "${1:-}" = check ]; then echo "자동 가져오기 작업"
    else
      locked gcloud run jobs update "$JOB" --project="$PROJECT_ID" --region="$REGION" --quiet --image="$img" --update-env-vars="APP_COMMIT=${c},WEB_COMMIT=${c}" >/dev/null \
        && echo "자동 가져오기 작업을 웹과 같은 버전(${c:0:7})으로 맞췄습니다." || bad=1
    fi
  fi
  if gexists gcloud run services describe "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION"; then
    up="$(_upload_at)" || return 1
    if _same_img "${up% *}" "$img" && [ "${up##* }" = "$c" ]; then :
    elif [ "${1:-}" = check ]; then echo "예전 서버 덤프 받는 곳"
    else
      # 고친 뒤 정말 새 버전이 올리기를 받는지 다시 읽어 본다
      if APP_COMMIT="$c" update_upload --image="$img" >/dev/null && up="$(_upload_at)" && _same_img "${up% *}" "$img" && [ "${up##* }" = "$c" ]; then
        echo "예전 서버 덤프 받는 곳을 웹과 같은 버전(${c:0:7})으로 맞췄습니다."
      else bad=1; fi
    fi
  fi
  [ "$bad" = 0 ] || echo "웹과 함께 도는 것(자동 가져오기·예전 서버 덤프 받는 곳)을 같은 버전으로 맞추지 못했습니다. 권한 오류면 Cloud Shell 에서 bash deploy/setup-github-deploy.sh $PROJECT_ID 를 다시 돌리세요. 다음 정해진 배포(평일 저녁)가 다시 맞춥니다." >&2
  return "$bad"
}
# 가져오기 작업·받는 곳을 새로 만들 때(setup-sync.sh) 따로 빌드하지 않고 지금 웹의 이미지·커밋을 쓴다 → WEB_IMAGE·APP_COMMIT
use_web_build() {
  local web
  web="$(tryread serving_json)" && [ -n "$web" ] && WEB_IMAGE="$(_img_of <<<"$web")" && [ -n "$WEB_IMAGE" ] \
    || { echo "직원 접속을 받는 웹 버전을 읽지 못해 멈춥니다. 웹이 아직 없으면 먼저 setup-gcp.sh 를 돌리세요." >&2; return 1; }
  APP_COMMIT="$(_env_of APP_COMMIT <<<"$web")"; APP_COMMIT="${APP_COMMIT:-unknown}"
}
# 이전 버전으로 되돌린 때(유닉스 초). 되돌린 적이 없으면 빈 값, 읽지 못하면 실패.
# 자동 배포가 그 전에 합쳐진 코드를 저절로 다시 올리지 않게 한다(deploy_skip). 잠금처럼 실행하지 않는 빈 작업의 꼬리표에 적는다:
# 자동 배포 계정이 이미 읽을 수 있고, 웹에 새 버전을 만들지 않는다. 그 뒤 합친 코드는 시각으로 가려지므로 지울 일이 없다
ROLLBACK_JOB="${SERVICE}-rollback"
rollback_at() {
  local rc=0
  gtry gcloud run jobs describe "$ROLLBACK_JOB" --project="$PROJECT_ID" --region="$REGION" || rc=$?
  [ "$rc" != 2 ] || return 0
  [ "$rc" = 0 ] || return 1
  gcloud run jobs describe "$ROLLBACK_JOB" --project="$PROJECT_ID" --region="$REGION" --format=json | jq -er '.metadata.labels["p8-at"]'
}
rollback_note() {
  locked gcloud run jobs deploy "$ROLLBACK_JOB" --project="$PROJECT_ID" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/job:latest \
    --service-account="$WEB_SA" --labels="p8-at=$1" --quiet >/dev/null
}
# ── 운영 잠금 ──
# 배포·비밀 바꾸기·되살리기는 서로의 도중 상태를 읽으면 안 된다(예: 빌드가 도는 사이 비밀이 바뀌면 막힌 비밀번호로 새 버전이 뜬다).
# 일마다 따로 표시를 두고 「상대 표시가 없나」를 보면 둘이 같은 순간에 시작했을 때 둘 다 지나가므로, 잠금은 하나만 둔다:
# 이름이 같은 Cloud Run 작업($LOCK_JOB, 실행하지 않는 빈 작업)은 둘이 동시에 만들어도 하나만 만들어진다. 만든 쪽이 잠금을 얻는다.
# 자동 배포 계정도 이미 가진 권한(run.developer)으로 만들고 지울 수 있다. 실행하지 않으므로 요금은 없다.
# 누가 언제 잡았는지는 작업의 꼬리표(p8-lock = 종류-잡은 때-무작위)에 있다. 창이 닫혀 잠금만 남았으면 deploy/unlock.sh 로 푼다.
#   lock_take <deploy|github|rotate|restore|rollback|setup>  → 0 이면 얻음(LOCK_ID 에 내 이름표). 못 얻으면 누가 잡았는지 적고 1
#     되살리기가 끝나지 않았으면(표시 DB $HOLD_DB 있음) 되살리기 말고는 얻지 못한다.
#     부른 스크립트가 LOCK_ID 를 넘겨주었으면 그 잠금을 함께 쓴다(푸는 것은 부른 쪽)
#   lock_mine  → 아직 내가 잡고 있으면 0    locked <명령>  → 아직 내가 잡고 있을 때만 그 명령을 돌린다(운영을 바꾸는 gcloud 는 모두 이것으로 부른다)
#   lock_swap <이름표> <종류>  → 끝난 작업이 남긴 그 잠금을 넘겨받는다. 지우고 다시 만들지 않고 이름표만 바꿔 빈틈이 없다
#   lock_drop  → 내가 잡은 것만 푼다(여러 번 불러도 됨. 끝날 때 정리에서 부른다)
_lock_name() {
  case "$1" in deploy-*) echo "손 배포" ;; github-*) echo "GitHub 자동 배포" ;; rotate-*) echo "비밀 바꾸기(rotate-secret.sh)" ;; restore-*) echo "DB 되살리기(restore-db.sh)" ;; rollback-*) echo "이전 버전으로 되돌리기(rollback.sh)" ;; setup-*) echo "운영 설정 스크립트" ;; *) echo "알 수 없는 작업($1)" ;; esac
}
# 같은 종류 둘이 같은 순간에 시작해도 다른 이름표가 되게 무작위 12바이트를 붙인다(이름표가 같으면 못 얻은 쪽도 제 것으로 안다)
_lock_id() { printf '%s-%s-%s' "$1" "$(date +%s)" "$(openssl rand -hex 12)"; }
# 「이름표 잡은시각」 한 줄. 넘겨받은 잠금은 작업을 만든 때가 아니라 넘겨받은 때를 보인다(이름표 가운데 숫자). 잠금이 없으면 빈 값, 읽지 못하면 실패
lock_read() {
  local i rc
  for i in 1 2 3; do
    rc=0; gtry gcloud run jobs describe "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" || rc=$?
    [ "$rc" != 2 ] || return 0
    if [ "$rc" = 0 ]; then
      gcloud run jobs describe "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" --format=json \
        | jq -er '(.metadata.labels["p8-lock"] // "unknown") as $id | "\($id) \((($id | capture("^[a-z]+-(?<t>[0-9]{10})-").t | tonumber | todate)? ) // .metadata.creationTimestamp // "")"' && return 0
    fi
    [ "$i" = 3 ] || sleep "${READ_WAIT_SEC:-10}"
  done
  return 1
}
# 그 이름표의 잠금일 때만 지우거나(새 이름표 없음) 이름표를 바꾼다(새 이름표를 줌). 읽은 뒤 바꾸기 전에 달라졌으면(상태 표시 etag 가 다름) Cloud Run 이 거절한다.
# 거절은 남이 가져갔다는 뜻만은 아니다(만든 직후 Cloud Run 이 상태를 고쳐도 달라짐): 다시 읽어 여전히 그 이름표면 새 상태 표시로 다시 한다.
# gcloud 명령에는 이 조건이 없어 Cloud Run 주소를 바로 부른다.  0 = 됨, 2 = 그 이름표의 잠금이 없음(이미 풀렸거나 남의 것), 1 = 실패
_lock_change() {
  local want="$1" new="${2:-}" url="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/${LOCK_JOB}" tok body code now i sent=0
  [ -n "$want" ] || return 2
  tok="$(gcloud auth print-access-token)" || return 1
  # 접속 표는 명령줄(다른 사람이 볼 수 있음)이 아니라 입력으로 준다
  _run_api() { printf 'header = "Authorization: Bearer %s"\n' "$tok" | curl -sS --max-time 60 -K - -w '\n%{http_code}' "$@"; }
  for i in 1 2 3 4 5 6; do
    [ "$i" = 1 ] || sleep "${LOCK_WAIT_SEC:-5}"
    body="$(_run_api "$url")" || continue
    code="${body##*$'\n'}"; body="${body%$'\n'*}"
    # 지운 답만 끊긴 것이면 내가 지운 것이다
    [ "$code" != 404 ] || { [ "$sent" = 1 ] && return 0; return 2; }
    [ "$code" = 200 ] || { echo "운영 잠금을 읽지 못했습니다(응답 $code)." >&2; continue; }
    now="$(jq -r '.labels["p8-lock"] // "unknown"' <<<"$body")" || continue
    # 앞서 바뀌었는데 답만 끊겼으면 이미 새 이름표다
    [ -z "$new" ] || [ "$now" != "$new" ] || return 0
    [ "$now" = "$want" ] || return 2
    # 지우는 중이면 없어지기를 기다린다
    [ "$(jq -r '.deleteTime // empty' <<<"$body")" = "" ] || continue
    if [ -n "$new" ]; then
      body="$(_run_api -X PATCH -H 'Content-Type: application/json' --data "$(jq -c --arg id "$new" '.labels["p8-lock"] = $id' <<<"$body")" "$url")" || continue
    else
      sent=1
      body="$(_run_api -X DELETE "${url}?etag=$(jq -r '.etag | @uri' <<<"$body")")" || continue
    fi
    code="${body##*$'\n'}"
    case "$code" in 200) ;; 404|409|412) sent=0 ;; *) echo "운영 잠금을 바꾸지 못했습니다(응답 $code)." >&2 ;; esac
    [ "$code" = 200 ] || continue
    # 접수된 뒤 몇 초 걸리고, 접수된 뒤 실패할 수도 있다. 답이 아니라 정말 바뀌었는지를 본다
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
      body="$(lock_read)" || return 1
      now="${body%% *}"
      if [ -n "$new" ]; then [ "$now" != "$new" ] || return 0; else [ "$now" = "$want" ] || return 0; fi
      sleep "${LOCK_WAIT_SEC:-5}"
    done
    return 1
  done
  return 1
}
_lock_delete() { _lock_change "$1"; }
# 되살리기가 끝나지 않은 DB 로 다른 운영 작업을 하지 않는다. 잠금을 얻은 바로 뒤에 보고, 표시가 있거나 확인하지 못하면 잠금을 도로 푼다
_lock_checked() {
  local rc=1 i
  [ "$1" != restore ] || return 0
  for i in 1 2 3; do
    rc=0; db_has "$HOLD_DB" || rc=$?
    [ "$rc" != 2 ] || return 0
    [ "$rc" != 0 ] || break
    [ "$i" = 3 ] || sleep "${READ_WAIT_SEC:-10}"
  done
  if [ "$rc" = 0 ]; then echo "DB 되살리기가 끝나지 않았습니다($HOLD_DB 있음). 아무것도 바꾸지 않았습니다. docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 끝낸 뒤 다시 돌리세요." >&2
  else echo "DB 를 되살리는 중인지 확인하지 못해 시작하지 않습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 돌리세요." >&2; fi
  lock_drop
  return 1
}
lock_swap() {
  local rc=0 id
  id="$(_lock_id "$2")"
  _lock_change "$1" "$id" || rc=$?
  case "$rc" in
    0) LOCK_ID="$id"; _lock_checked "$2" ;;
    2) lock_take "$2" new ;;
    *) echo "남아 있던 운영 잠금을 넘겨받지 못해 멈춥니다. 아무것도 바꾸지 않았습니다." >&2; return 1 ;;
  esac
}
locked() { lock_mine && "$@"; }
LOCK_SHARED=0
lock_take() {
  local who="$1" id now holder at
  if [ -n "$LOCK_ID" ]; then LOCK_SHARED=1; lock_mine; return; fi
  id="$(_lock_id "$who")"
  if gcloud run jobs create "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/job:latest \
    --service-account="$WEB_SA" --labels="p8-lock=${id}" --async --quiet >/dev/null 2>/tmp/p8-lock.err; then
    LOCK_ID="$id"; _lock_checked "$who"; return
  fi
  now="$(lock_read)" || now=""
  [ -n "$now" ] || { echo "운영 잠금을 얻지 못했습니다. 아무것도 바꾸지 않고 멈춥니다. 잠시 뒤 다시 돌리세요." >&2; cat /tmp/p8-lock.err >&2; return 1; }
  holder="${now%% *}"; at="${now#* }"
  # 만들어졌는데 답만 끊겼으면 내 이름표가 붙어 있다
  if [ "$holder" = "$id" ]; then LOCK_ID="$id"; _lock_checked "$who"; return; fi
  # 자동 배포는 GitHub 가 한 번에 하나만 돌리므로(concurrency) 남아 있는 자동 배포 잠금은 끝난 실행의 것이다. 이름표를 그대로 물려받지 않고
  # 새 이름표로 바꾼다: 그대로면 unlock.sh 가 「남은 잠금」으로 읽어 둔 것과 구별되지 않아, 지금 도는 배포의 잠금을 풀어 버린다
  if [ "$who/${holder%%-*}" = github/github ] && [ "${2:-}" != new ]; then lock_swap "$holder" github; return; fi
  echo "$(_lock_name "$holder")가 도는 중이라 시작하지 않습니다($(TZ=Asia/Seoul date -d "$at" '+%m월 %d일 %H:%M' 2>/dev/null || echo "$at")부터). 아무것도 바꾸지 않았습니다. 끝난 뒤 다시 돌리세요." >&2
  echo "도는 창이나 실행이 없으면(도중에 닫힘) Cloud Shell 에서 bash deploy/unlock.sh $PROJECT_ID 로 잠금을 푼 뒤 다시 돌리세요." >&2
  return 1
}
lock_mine() {
  local now
  [ -n "$LOCK_ID" ] || { echo "운영 잠금을 얻지 않은 채 운영을 바꾸려 해 멈춥니다(lock_take 먼저)." >&2; return 1; }
  now="$(lock_read)" || { echo "운영 잠금을 확인하지 못해 멈춥니다." >&2; return 1; }
  [ "${now%% *}" = "$LOCK_ID" ] || { echo "운영 잠금이 풀렸거나 다른 작업으로 넘어가 멈춥니다." >&2; return 1; }
}
lock_drop() {
  local rc=0
  [ -n "$LOCK_ID" ] && [ "$LOCK_SHARED" = 0 ] || return 0
  _lock_delete "$LOCK_ID" || rc=$?
  LOCK_ID=""
  case "$rc" in
    1) echo "운영 잠금을 풀지 못했습니다. 풀 때까지 배포·비밀 바꾸기·되살리기가 멈춥니다: bash deploy/unlock.sh $PROJECT_ID" ;;
    2) echo "운영 잠금이 끝나기 전에 이미 풀렸거나 다른 작업으로 넘어가 있었습니다(남의 잠금은 건드리지 않음)." ;;
  esac
  return 0
}
# 가장 새로 만든 버전의 커밋(직원 접속을 받는지는 상관없음)
latest_commit() {
  local json rev
  json="$(web_json)" || return 1
  [ -n "$json" ] || return 0
  rev="$(jq -r '.status.latestCreatedRevisionName // empty' <<<"$json")" || return 1
  rev_commit "$rev"
}

# 이 커밋을 운영에 올리지 않아도 되는 까닭(한 줄). 올려야 하면 빈 값. 관문(배포 시각 확인), 배포 작업이 차례를 얻은 바로 뒤, 새 버전을 다 만든 뒤(deploy_called_off)에 부른다:
# 배포는 한 번에 하나씩 돌지만 먼저 시작한 쪽이 먼저 끝난다는 보장이 없어, 기다리는 사이 더 새 커밋이 올라갔을 수 있다.
# 운영 버전이나 main 을 끝내 읽지 못하면 실패한다(배포를 멈춤): 모르는 채 올리면 더 새 버전을 옛 코드로 덮을 수 있다
#   deploy_skip <이벤트> <올리려는 커밋> [again]   (저장소 커밋 기록이 있는 폴더에서)   again = 이 배포가 새 버전을 이미 올려 둔 뒤 다시 봄
deploy_skip() {
  local ev="$1" sha="$2" run new main at root c paths=(new-intranet .github/workflows/deploy-intranet.yml)
  root="$(git -C "$_COMMON_DIR" rev-parse --show-toplevel)"
  tryread git -C "$root" fetch --quiet origin main && main="$(git -C "$root" rev-parse FETCH_HEAD)" && run="$(tryread serving_commit)" || {
    echo "운영에 올라가 있는 버전을 확인하지 못해 배포하지 않습니다(운영은 그대로). 잠시 뒤 Run workflow 로 다시 돌리세요." >&2; return 1; }
  _known() { [ -n "$1" ] && git -C "$root" cat-file -e "$1^{commit}" 2>/dev/null; }
  _in() { git -C "$root" merge-base --is-ancestor "$1" "$2"; }
  _same() { git -C "$root" diff --quiet "$1" "$2" -- "${paths[@]}"; }
  if ! _in "$sha" "$main"; then
    printf '이 커밋(%s)은 지금 main 에 없어 건너뜁니다. main 의 최신 코드를 올리려면 Run workflow.' "${sha:0:7}"; return
  fi
  if _known "$run" && [ "$run" != "$sha" ] && _in "$sha" "$run"; then
    printf '운영에 이미 더 새 버전(%s)이 있어 건너뜁니다.' "${run:0:7}"; return
  fi
  # 운영이 main 에 없는 코드(손 배포)면 앞뒤를 견줄 수 없다. 옛 실행을 다시 돌린 것이 운영을 옛 코드로 덮지 않게 main 의 최신 코드만 올린다
  if { ! _known "$run" || ! _in "$run" "$sha"; } && ! _same "$sha" "$main"; then
    printf '운영 버전(%s)과 앞뒤를 견줄 수 없고 이 커밋이 main 의 최신 코드가 아니라 건너뜁니다. main 의 최신 코드를 올리려면 Run workflow.' "${run:0:7}"; return
  fi
  # 이 커밋 뒤에 main 이 지금 운영과 같은 코드로 돌아간 적이 있으면 이 커밋의 변경은 취소된 것이다. 취소한 커밋은 운영과 같아 배포를 건너뛰므로,
  # 검사가 늦게 끝난 이 커밋을 올리면 취소한 코드가 운영에 남는다. (뒤에 들어온 것이 운영과 다르면 그것이 제 차례에 올라가며 바로잡는다)
  if _known "$run"; then
    for c in $(git -C "$root" rev-list --first-parent "$sha..$main" -- "${paths[@]}"); do
      ! _same "$run" "$c" || { printf '이 커밋(%s)의 변경은 뒤에 합친 것(%s)이 운영과 같게 되돌려 건너뜁니다.' "${sha:0:7}" "${c:0:7}"; return; }
    done
  fi
  # 같은 코드를 또 올리면 직원이 열어 둔 화면만 다시 낡는다. 일부러 다시 올리는 것은 Run workflow 뿐이다
  [ "$ev" != workflow_dispatch ] || return 0
  if _known "$run" && _same "$run" "$sha"; then
    printf '운영 버전(%s)에 배포 대상 변경이 이미 다 들어 있어 건너뜁니다.' "${run:0:7}"; return
  fi
  # 합쳐진 때는 배포 대상을 마지막으로 바꾼 합침의 시각이다(되돌린 뒤 저장소의 다른 문서만 바뀐 것은 고친 것이 아니다).
  # 이전 버전으로 되돌리기(rollback.sh) 전에 합쳐진 것에는 되돌린 까닭이 된 코드가 들어 있다. 기다리던 배포·정해진 배포가 저절로 다시 올리지 않는다
  at="$(tryread rollback_at)" || { echo "이전 버전으로 되돌린 적이 있는지 확인하지 못해 배포하지 않습니다(운영은 그대로). 잠시 뒤 Run workflow 로 다시 돌리세요." >&2; return 1; }
  if [ -n "$at" ] && [ "$(git -C "$root" log -1 --first-parent --format=%ct "$sha" -- "${paths[@]}")" -le "$at" ]; then
    printf '이전 버전으로 되돌리기(%s) 전에 합쳐진 코드라 저절로 올리지 않습니다. 고친 코드를 합치면 자동으로 올라가고, 그대로 올리려면 Run workflow.' "$(TZ=Asia/Seoul date -d "@$at" '+%m월 %d일 %H:%M')"; return
  fi
  [ "$ev" = schedule ] && [ "${3:-}" != again ] || return 0
  # 이미 올려 본 코드인데 접속을 받지 않는다 = 시험 접속에서 멈췄거나 배포가 도중에 끊겼다. 정해진 배포가 문제 있는 버전을 날마다 저절로 다시 올리지 않는다
  new="$(tryread latest_commit)" || { echo "가장 새로 만든 버전을 확인하지 못해 배포하지 않습니다(운영은 그대로). 잠시 뒤 Run workflow 로 다시 돌리세요." >&2; return 1; }
  if _known "$new" && [ "$new" != "$run" ] && _same "$new" "$sha"; then
    printf '이미 올려 본 버전(%s)인데 직원 접속을 받고 있지 않습니다(시험 접속 실패 또는 배포가 도중에 멈춤). 저절로 다시 올리지 않습니다. 앞선 실행의 기록을 본 뒤 다시 올리려면 Run workflow.' "${new:0:7}"
  fi
}

# 자동 배포가 가져오기 작업이나 직원 접속을 바꾸기 바로 앞에 부른다: 빌드하고 시험하는 몇 분 사이 main 에서 이 커밋이 취소됐으면 0(바꾸지 않고 알림), 그대로면 1.
# 취소한 커밋은 운영과 같은 코드라 배포를 건너뛰므로, 여기서 넘기면 취소한 코드가 운영에 남는다. 읽지 못하면 멈춘다(운영은 기존 버전 그대로)
deploy_called_off() {
  local why
  why="$(deploy_skip "$GITHUB_EVENT_NAME" "$GITHUB_SHA" again)" || exit 1
  [ -n "$why" ] || return 1
  echo "$why"
  printf '### 배포를 멈춤\n새 버전을 만들었지만 직원 접속을 넘기지 않았습니다(운영은 기존 버전 그대로). %s\n' "$why" >> "$GITHUB_STEP_SUMMARY"
  echo "CALLED_OFF=1" >> "$GITHUB_ENV"
}

# 버킷 보관 기간. 옛 비밀번호·계좌가 든 파일이 기한 없이 남지 않게 한다. 그 폴더에 파일을 만드는 스크립트(setup-sync.sh·restore-db.sh)가 만들기 전에 부른다. 폴더마다 날수는 deploy/bucket-folders.json 한 곳에서 읽는다.
# 지우는 대상은 폴더(접두어)로만 정한다: 이름 끝(.sql.gz 등)으로 정하면 같은 끝을 가진 다른 파일까지 지워진다
set_lifecycle() {
jq '{rule: [.folders[] | select(.days != null) | {action: {type: "Delete"}, condition: {age: .days, matchesPrefix: [.prefix]}}]}' \
  "$_COMMON_DIR/bucket-folders.json" > /tmp/lifecycle.json &&
gcloud storage buckets update "$BUCKET" --lifecycle-file=/tmp/lifecycle.json >/dev/null
}

# 방금 만든 계정은 1~2분 동안 "없다"고 나올 수 있어 권한 주기를 몇 번 다시 시도한다(설치 스크립트들이 함께 쓴다)
retry() { local i; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do "$@" && return 0; echo "  권한이 퍼지는 중이라 10초 뒤 다시 시도 ($i/12)" >&2; sleep 10; done; return 1; }

# 프로젝트 기본 계정(…-compute@). 웹은 이 계정으로 돌지 않는다. 손 배포(--source)의 빌드만 이 계정으로 돈다
# 번호를 읽지 못하면 실패한다(「-compute@…」 같은 없는 계정을 보고 「권한 없음」이라 하지 않게)
run_default_sa() { local n; n="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')" && [ -n "$n" ] && printf '%s-compute@developer.gserviceaccount.com' "$n"; }

# 계정이 있나(sa_ready <주소>), 없으면 만들기(sa_make <주소> <이름> <설명>). 이번 실행에서 있음을 보았거나 만든 계정은 SA_SEEN 에 적어 둔다:
# 방금 만든 계정은 1~2분 동안 조회하면 「없다」고 나오므로, 적어 둔 계정은 다시 조회해 「없음」으로 넘겨짚지 않는다(deploy_acts_as)
SA_SEEN=" "
sa_ready() { gexists gcloud iam service-accounts describe "$1" --project="$PROJECT_ID" || return 1; SA_SEEN+="$1 "; }
sa_make() {
  sa_ready "$1" && return 0
  gcloud iam service-accounts create "$2" --project="$PROJECT_ID" --display-name="$3" >/dev/null || return 1
  SA_SEEN+="$1 "
}

# 웹 전용 계정 만들기·권한: 웹이 읽는 비밀과 DB 접속만 준다(첨부 파일 버킷 권한은 file_bucket_protect 가 그 버킷에만 준다). 여러 번 돌려도 된다.
# 이미 돌고 있는 서비스가 따로 더 읽는 비밀(손으로 넣은 메일 비밀번호 등)이 있으면 그것도 준다(바꾸자마자 그 비밀을 못 읽어 멈추지 않게)
# 계정만 만드는 것(web_account_new)은 잠금을 얻기 전에 부른다: 잠금 작업이 이 계정으로 만들어진다. 아직 쓰는 곳이 없어 운영에 닿지 않는다
web_account_new() { sa_make "$WEB_SA" "$WEB_SA_NAME" "새 인트라넷 웹 서버(비밀 둘·DB·첨부 파일 버킷만)"; }
web_account() {
  web_account_new
  local s list=("$SECRET_DB_PASS" "$SECRET_SESSION")
  if gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION"; then
    while read -r s; do [ -n "$s" ] && list+=("$s"); done < <(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json \
      | jq -r '[.spec.template.spec.containers[].env[]? | .valueFrom.secretKeyRef.name // empty] | unique | .[]')
  fi
  for s in $(printf '%s\n' "${list[@]}" | sort -u); do
    retry gcloud secrets add-iam-policy-binding "$s" --project="$PROJECT_ID" --member="serviceAccount:$WEB_SA" --role=roles/secretmanager.secretAccessor >/dev/null
  done
  retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$WEB_SA" --role=roles/cloudsql.client --condition=None >/dev/null
}

# 자동 배포 계정이 그 계정으로 도는 작업·서비스를 올릴 수 있게 한다. 자동 배포 설정(setup-github-deploy.sh)과 가져오기 설치(setup-sync.sh)
# 어느 것을 나중에 돌려도 권한이 빠지지 않게 둘 다 부른다. 자동 배포 계정이나 그 계정이 아직 없으면 건너뛴다(없는 쪽을 만드는 스크립트가 다시 부른다).
# 이번 실행에서 만든 계정(SA_SEEN)은 건너뛰지 않는다: 권한 주기를 되풀이하고 끝내 안 되면 실패한다
deploy_acts_as() {
  local a
  for a in "$DEPLOY_SA" "$1"; do [[ "$SA_SEEN" == *" $a "* ]] || sa_ready "$a" || return 0; done
  retry gcloud iam service-accounts add-iam-policy-binding "$1" --project="$PROJECT_ID" --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser >/dev/null
}

# ── 비밀 바꾸기 기록 ──
# 하던 비밀 바꾸기(rotate-secret.sh)가 어디까지 갔는지는 이 기록 한 곳에만 적는다. 웹 버전에서 짐작하지 않는다: 이전 버전으로 되돌리거나 다시 배포하면 사라진다.
# 자동 배포 계정도 읽을 수 있게(비밀 보관함은 못 읽음) 실행하지 않는 빈 Cloud Run 작업의 꼬리표 p8-session·p8-db 에 둔다. 요금은 없다. 바꾸는 중이 아니면 꼬리표가 없다.
# 모양 「예전 판-새 판-단계」. 단계를 하기 **전에** 적고, 모두 확인한 뒤에만 지운다:
#   add   새 판을 만드는 중(둘째 번호는 만들기 전 마지막 판)
#   set   (db) DB 에 새 비밀번호를 넣는 중. 아직 아무도 새 판을 쓰지 않는다
#   move  둘 다 통한다. 웹·가져오기를 새 판으로 옮기고 확인하는 중
#   close (db) 예전 비밀번호를 막는 중. 이때부터 예전 판은 쓰지 않는다
ROTATE_JOB="${SERVICE}-rotate"
_rotation_json() {
  local rc=0
  gtry gcloud run jobs describe "$ROTATE_JOB" --project="$PROJECT_ID" --region="$REGION" || rc=$?
  [ "$rc" != 2 ] || { echo '{}'; return 0; }
  [ "$rc" = 0 ] || return 1
  gcloud run jobs describe "$ROTATE_JOB" --project="$PROJECT_ID" --region="$REGION" --format=json
}
# rotation_read <session|db>  → 기록 한 줄. 바꾸는 중이 아니면 빈 값, 읽지 못하면 실패(없음으로 넘겨짚지 않는다)
rotation_read() { local j; j="$(tryread _rotation_json)" || { echo "비밀 바꾸기 기록을 읽지 못했습니다." >&2; return 1; }; jq -r --arg k "p8-$1" '.metadata.labels[$k] // empty' <<<"$j"; }
# 비밀을 바꾸는 중이라 지금 버전의 판을 이어 쓰면 안 될 때 써야 하는 판. 이어 써도 되면 빈 값.
# 로그인 서명 키는 새 서버가 메일 비밀번호를 이미 새 키로 다시 잠갔을 수 있어 새 판과 예전 판을 함께 넣는다. DB 비밀번호는 예전 것이 막혔을 수 있는 때(close)만 새 판
#   rotating_ver <SESSION_SECRET | SESSION_SECRET_PREV | DB_PASSWORD>
rotating_ver() {
  local kind=session r old new
  [ "$1" != DB_PASSWORD ] || kind=db
  r="$(rotation_read "$kind")" || return 1
  IFS=- read -r old new r <<<"$r"
  case "$1/$r" in SESSION_SECRET/move|DB_PASSWORD/close) printf '%s' "$new" ;; SESSION_SECRET_PREV/move) printf '%s' "$old" ;; esac
}
# 직원 접속을 그 버전으로 넘겨도 비밀이 통하는가(이전 버전으로 되돌리기 전에 부른다). 비밀을 바꾼 뒤의 옛 버전은 막힌 DB 비밀번호나 버린 로그인 서명 키를 쥐고 있다
#   rev_secrets_ok <버전 이름>  → 0 이면 됨, 아니면 까닭을 적고 1
rev_secrets_ok() {
  local json now to n want have r old new secret prev need
  json="$(web_json)" && now="$(gcloud run revisions describe "$(_serving_rev "$json")" --project="$PROJECT_ID" --region="$REGION" --format=json)" \
    && to="$(gcloud run revisions describe "$1" --project="$PROJECT_ID" --region="$REGION" --format=json)" || { echo "버전이 쓰는 비밀을 읽지 못했습니다." >&2; return 1; }
  _env_ver() { jq -r --arg n "$1" '[.spec.containers[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty' <<<"$2"; }
  # 예전 로그인 서명 키(SESSION_SECRET_PREV)는 없는 것까지 같아야 한다: 바꾸는 중에는 있어야 메일 비밀번호가 풀리고, 다 바꾼 뒤에는 뺀 키가 운영에 다시 들어오면 안 된다.
  # 지금 키와 같은 판이면 서버가 없는 것으로 본다(secretBox.ts)
  _prev_ver() { local p; p="$(_env_ver SESSION_SECRET_PREV "$1")"; [ "$p" = "$(_env_ver SESSION_SECRET "$1")" ] || printf '%s' "$p"; }
  need="$(rotating_ver SESSION_SECRET_PREV)" || return 1
  [ -n "$need" ] || need="$(_prev_ver "$now")"
  prev="$(_prev_ver "$to")"
  for n in SESSION_SECRET DB_PASSWORD; do
    secret="$SECRET_SESSION"; [ "$n" != DB_PASSWORD ] || secret="$SECRET_DB_PASS"
    have="$(_env_ver "$n" "$to")"; want="$(rotating_ver "$n")" || return 1
    [ -n "$want" ] || want="$(_env_ver "$n" "$now")"
    # 고정하기 전 버전은 latest 로 돈다: 켜질 때 읽을 번호로 견준다
    if [ "$have" = latest ] && [ "$want" != latest ]; then have="$(gcloud secrets versions describe latest --secret="$secret" --project="$PROJECT_ID" --format='value(name)' | sed 's#.*/##')" || return 1; fi
    [ "$have" != "$want" ] || continue
    if [ "$n" = DB_PASSWORD ]; then
      r="$(rotation_read db)" || return 1
      IFS=- read -r old new r <<<"$r"
      # 옮기는 중에는 둘 다 통한다
      if [ "$r" = move ] && { [ "$have" = "$old" ] || [ "$have" = "$new" ]; }; then continue; fi
    fi
    echo "$1 버전은 비밀을 바꾸기 전 버전이라($n ${have:-없음}판, 지금은 ${want}판) 접속을 넘기지 않습니다. 고친 코드를 새로 배포하세요." >&2; return 1
  done
  [ "$prev" = "$need" ] || { echo "$1 버전은 로그인 서명 키를 바꾸는 단계가 지금과 다릅니다(함께 넣은 예전 키 ${prev:-없음}, 지금은 ${need:-없음}). 접속을 넘기지 않습니다. 고친 코드를 새로 배포하세요." >&2; return 1; }
}

# 비밀 판(버전) 고정. 「:latest」는 서버 한 대가 켜질 때마다 그때의 최신 판을 읽는다. 그래서 비밀에 새 판을 넣은 뒤로는
# 새로 켜진 서버와 이미 켜져 있던 서버가 서로 다른 값을 쓸 수 있다(로그인 서명 키면 요청이 어느 서버로 가느냐에 따라 로그아웃).
# 배포는 지금 운영 웹이 쓰는 판을 그대로 이어 쓰고, 판을 바꾸는 일은 deploy/rotate-secret.sh 한 곳에서만 한다.
# 운영 웹이 있는데 상태를 읽지 못하면 넘겨짚지 않고 실패한다(아직 DB 에 넣지 않은 최신 비밀번호로 배포하지 않게).
# 운영 웹이 아직 없거나 「latest」로 돌고 있으면 지금 최신 판 번호로 정한다. 그 번호를 읽을 권한이 없으면(자동 배포 계정) 예전처럼 latest 로 두고 알린다
#   secret_ver <웹 환경 변수 이름> <비밀 이름>  → 판 번호(또는 latest)
secret_ver() {
  local v="" json rev
  json="$(web_json)" || return 1
  if [ -n "$json" ]; then
    v="$(rotating_ver "$1")" || return 1
    [ -z "$v" ] || { printf '%s' "$v"; return 0; }
    # 가장 새 설정이 아니라 지금 직원 접속을 받는 버전에서 읽는다: 접속을 못 넘긴 새 버전이 다른 판을 적어 두었을 수 있다
    # 접속을 받는 버전이 하나로 정해지지 않으면 실패한다. 한 번도 뜬 적이 없을 때만 설정에서 읽는다
    rev="$(_serving_rev "$json")" || return 1
    [ -z "$rev" ] || json="$(gcloud run revisions describe "$rev" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
    v="$(jq -r --arg n "$1" '[(.spec.template.spec.containers // .spec.containers)[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty' <<<"$json")" || return 1
  fi
  if [ -z "$v" ] || [ "$v" = latest ]; then
    v="$(gcloud secrets versions describe latest --secret="$2" --project="$PROJECT_ID" --format='value(name)' 2>/dev/null | sed 's#.*/##')"
  fi
  if [ -z "$v" ]; then
    echo "  $2 비밀의 판 번호를 읽지 못해 latest 로 둡니다(판 고정은 Cloud Shell 에서 bash deploy/rotate-secret.sh <PROJECT_ID> pin)." >&2
    v=latest
  fi
  printf '%s' "$v"
}

# 지금 운영 웹이 쓰는 판의 DB 비밀번호. 운영 DB 에 붙는 스크립트는 이것만 쓴다(가장 새 판은 아직 DB 에 넣지 않은 것일 수 있다)
db_pass() { local v; v="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" && gcloud secrets versions access "$v" --secret="$SECRET_DB_PASS" --project="$PROJECT_ID"; }

# 웹 서비스 배포. 뒤에 붙인 인자로 소스·이미지와 그때만 다른 것(--no-traffic 등)을 준다.
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
# 실행 계정은 웹 전용 계정 하나. 프로젝트 기본 계정으로 돌면 프로젝트의 모든 비밀(업로드 열쇠 포함)을 읽을 수 있었다
deploy_service() {
  local s d p
  # 잠금을 얻은 뒤에 비밀 판을 읽고, 빌드(--source)까지 끝날 때까지 쥐고 있으므로 그 사이 비밀이 바뀔 수 없다
  lock_mine || return 1
  s="$(secret_ver SESSION_SECRET "$SECRET_SESSION")" && d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" && p="$(rotating_ver SESSION_SECRET_PREV)" || return 1
  gcloud run deploy "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --service-account="$WEB_SA" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},FILE_BUCKET=${FILE_BUCKET},APP_COMMIT=${APP_COMMIT}" \
    --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${s},DB_PASSWORD=${SECRET_DB_PASS}:${d}${p:+,SESSION_SECRET_PREV=${SECRET_SESSION}:${p}}" \
    --min-instances=0 --max-instances=2 --memory=512Mi --quiet "$@" || return 1
  # 올리는 사이 누가 잠금을 손으로 풀었으면 접속을 넘기기 전에 멈춘다
  lock_mine
}
# 15분 자동 가져오기 작업 배포. 뒤에 --source 또는 --image
# DB 비밀번호 판은 웹과 같은 판(secret_ver 가 운영 웹에서 읽음): 웹과 가져오기가 서로 다른 비밀번호를 쓰지 않게
deploy_job() {
  local d web
  lock_mine || return 1
  d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" && web="$(serving_commit)" || return 1
  gcloud run jobs deploy "$JOB" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-job.cjs \
    --set-cloudsql-instances="$CONN" \
    --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},PITR_DAYS=${PITR_DAYS},CODE_REPO=${CODE_REPO},APP_COMMIT=${APP_COMMIT},WEB_COMMIT=${web:-unknown}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${d}" \
    --service-account="$JOB_SA" --max-retries=0 --task-timeout=60m --memory=512Mi --quiet "$@" || return 1
  lock_mine
}

# 직원 접속을 가장 새 버전으로 넘긴다. 넘기기 바로 앞에 잠금을 다시 본다(시험 접속·빌드 사이 잠금이 풀렸으면 넘기지 않는다)
# 잠깐의 오류로 다 올린 배포가 멈추지 않게 세 번까지 다시 한다(여러 번 해도 같은 결과)
shift_traffic() { tryread locked gcloud run services update-traffic "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --to-latest --quiet; }
# 배포 때 붙인 시험 주소를 뗀다. 잠금을 잃었으면 건드리지 않는다(지금 도는 다른 배포의 시험 주소일 수 있다)
drop_candidate() { locked gcloud run services update-traffic "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --remove-tags=candidate --quiet; }

# 지금 직원 접속을 받는 버전의 이미지로 명령 한 줄을 운영 DB 에 붙여 한 번 돌리고 지운다. 그 명령이 실패하면 실패
_web_once() {
  local json rev img d job="${SERVICE}-migrate" rc=0
  json="$(web_json)" && rev="$(_serving_rev "$json")" && [ -n "$rev" ] || { echo "운영 웹 버전을 읽지 못했습니다." >&2; return 1; }
  img="$(gcloud run revisions describe "$rev" --project="$PROJECT_ID" --region="$REGION" --format=json | _img_of)" && [ -n "$img" ] \
    && d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" || return 1
  locked gcloud run jobs deploy "$job" --project="$PROJECT_ID" --region="$REGION" --image="$img" \
    --command=sh --args="^@^-c@$1" \
    --set-cloudsql-instances="$CONN" --set-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${d}" --service-account="$WEB_SA" --max-retries=0 --task-timeout=30m --memory=512Mi \
    --quiet --execute-now --wait >/dev/null || rc=1
  gtry gcloud run jobs delete "$job" --project="$PROJECT_ID" --region="$REGION" --quiet || true
  return "$rc"
}
# 운영 DB 의 표를 지금 직원 접속을 받는 버전에 맞추고, 되살린 뒤 할 일을 한다(scripts/migrate.ts --after-restore). 되살린 자료는 그 시각의 표 모양이라
# 그 뒤 배포가 더한 표·칸이 없고, 이미 켜져 있는 웹 서버는 표를 다시 맞추지 않으므로 저장 막기를 풀기 전에 여기서 맞춘다
migrate_db() { _web_once "exec node dist/migrate.cjs --after-restore"; }
# 그 버전에 이 기능이 들어 있나. 없으면(예전 버전으로 되돌려 둠) 되살려도 표를 맞추지 못하므로 운영 DB 를 바꾸기 전에 본다
migrate_ready() { _web_once "grep -q after-restore dist/migrate.cjs"; }

# 예전 서버 덤프 받는 곳(업로드 통로) 배포. 처음 만들 때·토큰을 바꿀 때는 setup-sync.sh 가 뒤에 --set-env-vars·--set-secrets 등을 더해 부르고,
# 자동 배포는 이미지와 커밋만 바꾼다(update_upload). 코드가 바뀌어도 받는 곳만 옛 버전으로 남지 않게 둘 다 여기 한 곳을 쓴다
deploy_upload() {
  locked gcloud run deploy "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-upload.cjs \
    --service-account="$EC2_SA" --allow-unauthenticated --min-instances=0 --max-instances=1 --memory=512Mi --quiet "$@"
}
update_upload() {
  # 맞춘 때를 함께 넣는다: 뜨지 못한 앞 버전과 설정이 똑같으면 Cloud Run 이 새 버전을 만들지 않아 다시 해도 그대로다
  locked gcloud run services update "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --update-env-vars="APP_COMMIT=${APP_COMMIT},FOLLOWED_AT=$(date +%s)" --quiet "$@" \
    && locked gcloud run services update-traffic "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --to-latest --quiet
}

# 있는가 묻기: `gcloud ... describe` 를 돌려 있으면 0, 정말 없으면(NOT_FOUND) 1을 돌려준다.
# 권한·네트워크처럼 조회 자체가 실패하면 「없음」으로 넘겨짚지 않고 멈춘다(없다고 보고 새로 만들면 토큰이 바뀌거나 운영 DB를 덮는다).
#   예) if gexists gcloud secrets describe intranet-sync-upload-token; then ...
# 자동 배포(.github/workflows/deploy-intranet.yml)의 작업 조회도 같은 규칙이다.
gexists() {
  local rc=0
  gtry "$@" || rc=$?
  [ "$rc" = 0 ] && return 0
  [ "$rc" = 2 ] && return 1
  echo "확인하지 못했습니다: $*  (권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)" >&2
  exit 1
}
# 가져오기 작업의 회차 목록(JSON). 조회하지 못하면 실패
execs_json() { gcloud run jobs executions list --job="$JOB" --project="$PROJECT_ID" --region="$REGION" --format=json; }
# 아직 끝나지 않은 회차 이름(줄마다 하나, 없으면 빈 값). 조회하지 못하면 실패: 부른 쪽이 「없음」으로 넘겨짚지 않는다.
# gcloud 의 --filter 로 거르지 않는다: 끝난 시각은 날짜 칸이라 「*」·「null」과 견주면 끝난 회차가 하나만 있어도 오류로 끝난다(tests/ops-steps.test.ts)
running_execs() { local j; j="$(execs_json)" && jq -r '.[] | select(.status.completionTime == null) | .metadata.name' <<<"$j"; }

# gcloud 명령을 돌려 되었으면 0, 대상이 정말 없으면(NOT_FOUND) 2, 그 밖의 실패(권한·네트워크)는 오류를 보이고 1.
# 멈추지(exit) 않는다: 끝날 때 정리(trap)처럼 하나가 실패해도 나머지를 마저 해야 하는 곳이 쓴다(gexists 는 이것으로 판정하고 멈춘다)
gtry() {
  local out
  if out="$("$@" 2>&1 >/dev/null)"; then return 0; fi
  # 버킷이 없을 때 gcloud storage 는 「gs://… not found: 404.」라고만 한다
  # 권한 오류는 「없거나 권한이 없습니다」처럼 없음 문구를 함께 담기도 하므로 먼저 거른다
  if ! printf '%s' "$out" | grep -qiE "PERMISSION_DENIED|permission|forbidden|unauthenticated"; then
    if printf '%s' "$out" | grep -qiE "NOT_FOUND|could not be found|cannot find|does not exist|not found: 404|matched no objects"; then return 2; fi
  fi
  printf '%s\n' "$out" >&2
  return 1
}

# 운영 인스턴스에 그 이름의 DB 가 있나. 있으면 0, 없으면 2, 목록을 읽지 못하면 1(gtry 와 같은 뜻).
# describe 로 하나를 물어 오류 글로 「없음」을 가리지 않는다: 그 글(HTTPError 404 등)은 gcloud 판마다 다르다. 목록에서 똑같은 이름을 찾는다
db_names() { gcloud sql databases list --instance="$INSTANCE" --project="$PROJECT_ID" --format='value(name)'; }
db_has() {
  local all
  all="$(db_names)" || return 1
  grep -qxF -- "${1:--}" <<<"$all" || return 2
}
# if 로 묻는 곳이 쓴다: 읽지 못하면 「없음」으로 넘겨짚지 않고 멈춘다(gexists 와 같음)
db_exists() {
  local rc=0
  db_has "$1" || rc=$?
  [ "$rc" != 0 ] || return 0
  [ "$rc" != 2 ] || return 1
  echo "확인하지 못했습니다: DB 목록  (권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)" >&2
  exit 1
}
# 15분 자동 실행이 지금 저절로 돌지 않으면 그 까닭과 할 일 한 줄, 켜져 있으면 빈 값. 「다음 회차가 살핀다」고 알리기 전에 실제 상태를 본다.
# 꺼져 있는 것은 켜지 않는다: 누군가 일부러 껐거나(까닭은 스크립트가 알 수 없다) DB 되살리기가 도중에 멈춰 꺼 둔 것이다
sched_off() {
  local st rc=0
  if ! st="$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" || [ -z "$st" ]; then
    echo "15분 자동 실행이 켜져 있는지 확인하지 못했습니다. 콘솔 → Cloud Scheduler 에서 $JOB 의 상태를 보세요."; return 0
  fi
  [ "$st" != ENABLED ] || return 0
  db_has "$HOLD_DB" || rc=$?
  case "$rc" in
    0) echo "DB 되살리기가 끝나지 않아(${HOLD_DB}) 15분 실행을 켜지 않습니다. docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」를 보세요." ;;
    2) echo "15분 자동 실행은 꺼져 있던 그대로 두었습니다. 끈 까닭이 끝났으면 켜세요: gcloud scheduler jobs resume $JOB --location=$REGION" ;;
    *) echo "15분 자동 실행은 꺼져 있던 그대로 두었습니다. DB 되살리기가 끝나지 않아 꺼 둔 것인지는 확인하지 못했습니다. 잠시 뒤 다시 확인하세요." ;;
  esac
}
# 잠금이 내 것일 때 DB 지우기. 지웠으면 0, 처음부터 없으면 2, 못 지웠으면 1. 지운 답만 끊긴 것은 목록을 다시 보고 가린다
db_delete() {
  local rc=0
  db_has "$1" || rc=$?
  [ "$rc" = 0 ] || return "$rc"
  locked gcloud sql databases delete "$1" --instance="$INSTANCE" --project="$PROJECT_ID" --quiet >/dev/null && return 0
  rc=0; db_has "$1" || rc=$?
  [ "$rc" = 2 ] || return 1
}

# 운영 DB 보호 설정 확인. 자동 배포와 손 배포가 새 버전을 올리기 전에 부른다.
# 하나라도 꺼져 있으면 무엇이 꺼졌는지 적고 1을 돌려준다(배포는 멈추고 운영은 기존 버전 그대로).
# 켜기·고치기는 deploy/setup-safety.sh (db_protect). 설정은 처음 만들 때만 들어가던 것을 매번 본다.
check_db_protection() {
  local j bad=()
  j="$(gcloud sql instances describe "$INSTANCE" --project="$PROJECT_ID" --format=json)" \
    || { echo "DB 설정을 읽지 못했습니다(배포 계정에 Cloud SQL 보기 권한이 있는지: bash deploy/setup-safety.sh)." >&2; return 1; }
  [ "$(jq -r '.settings.deletionProtectionEnabled // false' <<<"$j")" = true ] || bad+=("삭제 보호가 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.enabled // false' <<<"$j")" = true ] || bad+=("자동 백업이 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.binaryLogEnabled // false' <<<"$j")" = true ] || bad+=("시각 지정 되살리기(바이너리 로그)가 꺼져 있음")
  [ "$(jq -r '.settings.backupConfiguration.backupRetentionSettings.retainedBackups // 0' <<<"$j")" -ge "$BACKUP_DAYS" ] \
    || bad+=("백업 보관이 ${BACKUP_DAYS}개보다 적음")
  # 되살리기 스크립트·안내서가 약속한 「최근 ${PITR_DAYS}일 안 아무 시각」이 실제로 되는지(되살릴 날에야 모자란 것을 알지 않게)
  [ "$(jq -r '.settings.backupConfiguration.transactionLogRetentionDays // 0' <<<"$j")" -ge "$PITR_DAYS" ] \
    || bad+=("시각 지정 되살리기 기간이 ${PITR_DAYS}일보다 짧음")
  if [ "${#bad[@]}" -gt 0 ]; then
    printf '운영 DB 보호 설정이 빠져 있어 배포하지 않습니다: %s\n' "${bad[@]}" >&2
    echo "Cloud Shell에서 bash deploy/setup-safety.sh <PROJECT_ID> <경보 받을 메일> 을 돌리면 다시 켭니다." >&2
    return 1
  fi
  echo "운영 DB 보호 설정 확인: 삭제 보호·자동 백업 ${BACKUP_DAYS}개·시각 지정 되살리기 ${PITR_DAYS}일 켜짐"
}
# 운영 DB 보호 설정 켜기. 이미 켜져 있어도 같은 값으로 다시 둔다(DB를 다시 시작하지 않는 설정만)
db_protect() {
  gcloud sql instances patch "$INSTANCE" --project="$PROJECT_ID" --quiet \
    --deletion-protection --retain-backups-on-delete \
    --backup-start-time=18:00 --retained-backups-count="$BACKUP_DAYS" --retained-transaction-log-days="$PITR_DAYS"
}

# 첨부 파일 버킷 설정 읽기(JSON). 자동 배포 계정은 버킷 단위 읽기(legacyBucketReader)만 있어 권한 목록까지 달라는
# `gcloud storage buckets describe` 대신 권한 목록을 뺀 조회(projection=noAcl)를 쓴다
file_bucket_json() {
  local t; t="$(gcloud auth print-access-token)" || return 1
  printf 'Authorization: Bearer %s\n' "$t" | curl -fsS --retry 3 --max-time 30 -H @- \
    "https://storage.googleapis.com/storage/v1/b/${FILE_BUCKET}?projection=noAcl"
}
# 첨부 파일 버킷 확인. 자동 배포와 손 배포가 새 버전을 올리기 전에 부른다(check_db_protection 과 같은 자리).
# 준비가 안 됐으면 무엇이 빠졌는지 적고 1을 돌려준다(배포는 멈추고 운영은 기존 버전 그대로). 만들기·고치기는 deploy/setup-files.sh
FILE_WEB_OK=checked
check_file_bucket() {
  local j bad=()
  if ! j="$(file_bucket_json)" || [ -z "$j" ]; then
    bad+=("버킷($FILE_BUCKET)이 없거나 설정을 볼 권한이 없음")
  else
    # 버킷 이름은 전 세계가 함께 써서 남이 먼저 만들었을 수 있다. 우리 프로젝트 것인지 본다
    [ "$(jq -r '.projectNumber // empty' <<<"$j")" = "$PROJECT_NUMBER" ] || bad+=("버킷($FILE_BUCKET)이 우리 프로젝트 것이 아님")
    [ "$(jq -r '.iamConfiguration.publicAccessPrevention // empty' <<<"$j")" = enforced ] || bad+=("공개 차단이 꺼져 있음")
    # 꺼져 있으면 파일마다 따로 권한을 줄 수 있어, 버킷 권한만 봐서는 누가 볼 수 있는지 알 수 없다
    [ "$(jq -r '.iamConfiguration.uniformBucketLevelAccess.enabled // false' <<<"$j")" = true ] || bad+=("권한을 버킷 단위로만 주는 설정(균일한 버킷 수준 액세스)이 꺼져 있음")
    # 규칙은 「올린 지 FILE_DELETE_DAYS일 지나면 삭제」 하나뿐이어야 한다(더 일찍 지우는 규칙이 섞여도 멈춘다)
    jq -e --argjson d "$FILE_DELETE_DAYS" '.lifecycle.rule == [{action: {type: "Delete"}, condition: {age: $d}}]' <<<"$j" >/dev/null \
      || bad+=("보관 기간 규칙이 「${FILE_DELETE_DAYS}일 뒤 삭제」 하나가 아님")
    [ "$(jq -r '.softDeletePolicy.retentionDurationSeconds // 0' <<<"$j")" -ge "$((FILE_SOFT_DELETE_DAYS * 86400))" ] \
      || bad+=("지운 파일을 되살릴 수 있는 기간이 ${FILE_SOFT_DELETE_DAYS}일보다 짧음")
    # 자동 배포 계정은 버킷의 권한 목록을 볼 수 없다. setup-files.sh 가 웹 전용 계정의 권한까지 확인한 뒤에만 붙이는 표시로 본다
    [ "$(jq -r '.labels["web-access"] // empty' <<<"$j")" = "$FILE_WEB_OK" ] || bad+=("웹 전용 계정의 파일 권한을 확인한 표시가 없음(setup-files.sh 를 끝까지 돌리지 않음)")
  fi
  if [ "${#bad[@]}" -gt 0 ]; then
    printf '첨부 파일 버킷이 준비되지 않아 배포하지 않습니다: %s\n' "${bad[@]}" >&2
    echo "Cloud Shell에서 bash deploy/setup-files.sh ${PROJECT_ID} 를 돌린 뒤 다시 배포하세요. 운영은 기존 버전 그대로입니다." >&2
    return 1
  fi
  echo "첨부 파일 버킷 확인: 공개 차단·버킷 단위 권한·${FILE_DELETE_DAYS}일 뒤 삭제·지운 파일 ${FILE_SOFT_DELETE_DAYS}일 되살리기 켜짐"
}
# 자동 배포 계정이 첨부 파일 버킷의 설정을 볼 수 있게 한다(설정·파일 이름만. 이 권한으로 파일 내용은 못 본다).
# 다만 자동 배포 계정은 웹을 웹 전용 계정으로 띄울 수 있어, 그 길로는 파일 내용에도 간접으로 닿는다.
# 계정과 버킷 가운데 무엇을 먼저 만들든 되게 setup-files.sh 와 setup-github-deploy.sh 가 함께 부른다
file_bucket_deploy_read() {
  retry gcloud storage buckets add-iam-policy-binding "gs://$FILE_BUCKET" --member="serviceAccount:$DEPLOY_SA" --role=roles/storage.legacyBucketReader --condition=None >/dev/null
}
# 첨부 파일 버킷이 우리 프로젝트에 있으면 0, 아직 아무 데도 없으면 1. 남이 그 이름을 쓰고 있거나 묻지 못하면 알리고 멈춘다.
# 버킷 이름은 전 세계가 함께 쓴다. 남의 버킷은 조회하면 「없음」이 아니라 권한 오류(403)가 나오므로 우리 프로젝트의 목록부터 본다
file_bucket_exists() {
  local names out rc=0
  names="$(gcloud storage buckets list --project="$PROJECT_ID" --format='value(name)')" \
    || { echo "우리 프로젝트의 버킷 목록을 읽지 못했습니다(권한·네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)." >&2; exit 1; }
  if grep -qxF -- "$FILE_BUCKET" <<<"$names"; then return 0; fi
  out="$(gtry gcloud storage buckets describe "gs://$FILE_BUCKET" 2>&1)" || rc=$?
  [ "$rc" = 2 ] && return 1
  if [ "$rc" = 0 ] || grep -qiE '403|permission|forbidden' <<<"$out"; then
    echo "버킷 이름($FILE_BUCKET)을 다른 프로젝트가 쓰고 있습니다. deploy/config.env 의 FILE_BUCKET_SUFFIX 를 바꿔야 합니다(개발 담당에게 알려 주세요)." >&2
  else
    printf '%s\n' "$out" >&2
    echo "첨부 파일 버킷($FILE_BUCKET)이 있는지 확인하지 못했습니다(네트워크 문제일 수 있습니다. 아무것도 새로 만들지 않고 멈춥니다)." >&2
  fi
  exit 1
}
bucket_has() { jq -e --arg m "serviceAccount:$1" --arg r "$2" 'any(.bindings[]?; .role == $r and any(.members[]; . == $m))' <<<"$POLICY" >/dev/null; } # POLICY 에 계정 $1 의 역할 $2 가 있는가
# 웹 전용 계정에 파일 권한이 들어갔는지 버킷의 권한 목록으로 확인하고, 자동 배포가 볼 표시를 붙인다(check_file_bucket 이 이 표시를 본다).
# 버킷을 준비하는 곳(setup-files.sh·setup-gcp.sh)이 file_bucket_protect 다음에 부른다. 읽은 권한 목록은 POLICY 에 남긴다
file_bucket_web_ok() {
  POLICY="$(gcloud storage buckets get-iam-policy "gs://$FILE_BUCKET" --format=json)" || return 1
  bucket_has "$WEB_SA" roles/storage.objectUser \
    || { echo "웹 전용 계정에 파일 권한이 들어가지 않았습니다." >&2; return 1; }
  gcloud storage buckets update "gs://$FILE_BUCKET" --update-labels="web-access=$FILE_WEB_OK" >/dev/null
}
# 첨부 파일 버킷 만들기·설정·권한. 여러 번 돌려도 같은 값으로 맞춘다. 웹 전용 계정이 먼저 있어야 한다
file_bucket_protect() {
  file_bucket_exists \
    || gcloud storage buckets create "gs://$FILE_BUCKET" --project="$PROJECT_ID" --location="$REGION" \
         --uniform-bucket-level-access --public-access-prevention --soft-delete-duration="${FILE_SOFT_DELETE_DAYS}d" >/dev/null
  local lc
  lc="$(mktemp)"
  jq -n --argjson d "$FILE_DELETE_DAYS" '{rule: [{action: {type: "Delete"}, condition: {age: $d}}]}' > "$lc"
  gcloud storage buckets update "gs://$FILE_BUCKET" --uniform-bucket-level-access --public-access-prevention \
    --soft-delete-duration="${FILE_SOFT_DELETE_DAYS}d" --lifecycle-file="$lc" >/dev/null
  rm -f "$lc"
  # 웹 전용 계정에는 이 버킷 권한만 준다(프로젝트 전체 권한이 아니라 버킷 단위. 파일 읽기·쓰기·지우기)
  retry gcloud storage buckets add-iam-policy-binding "gs://$FILE_BUCKET" --member="serviceAccount:$WEB_SA" --role=roles/storage.objectUser --condition=None >/dev/null
  if gexists gcloud iam service-accounts describe "$DEPLOY_SA" --project="$PROJECT_ID"; then file_bucket_deploy_read; fi
}
