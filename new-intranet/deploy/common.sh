# deploy/*.sh와 GitHub 자동 배포가 함께 쓰는 값·배포 명령. 직접 실행하지 않고 `. deploy/common.sh`로 읽는다.
# 값은 deploy/config.env 한 곳에 있다. 스크립트에 넘긴 PROJECT_ID가 설정과 다르면 멈춘다(다른 프로젝트에 반쯤 배포되지 않게).
_COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_cfg() { sed -n "s/^$1=\\([^[:space:]]*\\)\$/\\1/p" "$_COMMON_DIR/config.env"; }
for _k in REGION INSTANCE SERVICE JOB UPLOAD_SVC AR_REPO DB DB_USER DB_VERSION DEPLOY_SA_NAME WIF_POOL WIF_PROVIDER JOB_SA_NAME JOB_ROLE EC2_SA_NAME SIGN_SA_NAME SECRET_DB_PASS SECRET_SESSION SECRET_UPLOAD_TOKEN WEB_SA_NAME BACKUP_DAYS PITR_DAYS CODE_REPO WORK_HOURS URGENT_LABEL; do
  _v="$(_cfg "$_k")"; [ -n "$_v" ] || { echo "deploy/config.env에 $_k 값이 없습니다." >&2; exit 1; }
  printf -v "$_k" '%s' "$_v"
done
if [ -n "${PROJECT_ID:-}" ] && [ "$PROJECT_ID" != "$(_cfg PROJECT_ID)" ]; then
  echo "넘긴 프로젝트($PROJECT_ID)가 deploy/config.env의 PROJECT_ID($(_cfg PROJECT_ID))와 다릅니다. 아무것도 바꾸지 않고 멈춥니다." >&2; exit 1
fi
PROJECT_ID="$(_cfg PROJECT_ID)"
BUCKET_NAME="${PROJECT_ID}-intranet-migrate"; BUCKET="gs://${BUCKET_NAME}"
CONN="${PROJECT_ID}:${REGION}:${INSTANCE}"
sa_email() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$PROJECT_ID"; }
JOB_SA="$(sa_email "$JOB_SA_NAME")"; DEPLOY_SA="$(sa_email "$DEPLOY_SA_NAME")"
EC2_SA="$(sa_email "$EC2_SA_NAME")"; SIGN_SA="$(sa_email "$SIGN_SA_NAME")"
WEB_SA="$(sa_email "$WEB_SA_NAME")"
# 되살리는 동안 직원 화면을 '보기만'으로 막는 표시: 운영 DB 와 같은 인스턴스의 빈 DB 하나(운영 DB 를 지우고 다시 만들어도 남는다).
# 웹(src/lib/cutover.ts savesBlocked)과 가져오기 작업이 이 DB 가 있으면 저장·가져오기를 하지 않는다. 이름 규칙은 src/lib/restoreHold.ts 와 같다
HOLD_DB="${DB}_restoring"
# 운영을 바꾸는 일(배포·비밀 바꾸기·DB 되살리기·설정 스크립트)이 겹치지 않게 하는 잠금 하나. 아래 lock_take·lock_drop
LOCK_JOB="${SERVICE}-lock"
LOCK_ID="${LOCK_ID:-}"
# 되살리기로 사라진 입력의 변경 기록을 되살린 DB 에 다시 넣을 때 제목 앞에 붙이는 표시(restore-db.sh). 글자는 src/lib/restoreHold.ts RESTORE_LOST_MARK 와 같다
LOST_MARK="[되살리기로 사라짐] "
# 그 기록을 받아 두는 임시 표와 다시 넣는 SQL(restore-db.sh 5단계가 되살린 DB 에서 돌린다). 두 번 돌려도 같은 기록이 두 번 들어가지 않는다
LOST_TABLE=app_audit_restore_tmp
lost_table_sql() {
  cat <<SQL
DROP TABLE IF EXISTS ${LOST_TABLE};
CREATE TABLE ${LOST_TABLE} LIKE app_audit_log;
SQL
}
# 표시는 어느 쪽에 붙어 있어도 떼고 견준다: 앞선 되살리기가 표시한 기록을 두 번째 되살리기가 그 전 시각으로 되돌리면, 되살린 DB 에는 표시 없는 원래 기록(살아 있는 입력)이 있다
_lost_title() { printf "CASE WHEN %s LIKE '%s%%' THEN %s ELSE LEFT(CONCAT('%s', %s), 255) END" "$1" "$LOST_MARK" "$1" "$LOST_MARK" "$1"; }
lost_sql() {
  cat <<SQL
INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail)
SELECT t.created_at, t.actor_id, t.actor_name, t.kind, t.action, t.target_num, t.pro_num,
       CASE WHEN t.kind = 'login' OR t.action = '열람' THEN t.title ELSE $(_lost_title t.title) END, t.detail
  FROM ${LOST_TABLE} t
 WHERE t.action <> '표시'
   AND NOT EXISTS (
     SELECT 1 FROM app_audit_log a
      WHERE a.created_at = t.created_at AND a.actor_id = t.actor_id AND a.kind = t.kind AND a.action = t.action
        AND a.target_num <=> t.target_num AND a.pro_num <=> t.pro_num AND a.detail <=> t.detail
        AND $(_lost_title a.title) = $(_lost_title t.title))
 ORDER BY t.created_at, t.id;
DROP TABLE ${LOST_TABLE};
SQL
}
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
# 지금 비워 둔 것·없던 것도 그대로여야 하므로 되살린 한 벌을 먼저 지우고 넣는다. 표시 줄이 오지 않았으면 지우지 않는다
keep_sql() {
  cat <<SQL
DELETE FROM app_setting WHERE k IN ($(_keep_in)) AND EXISTS (SELECT 1 FROM ${KEEP_TABLE} t WHERE t.k = '_none');
INSERT INTO app_setting (${KEEP_COLS}) SELECT ${KEEP_COLS} FROM ${KEEP_TABLE} t WHERE t.k <> '_none'
  ON DUPLICATE KEY UPDATE v = t.v, updated_at = t.updated_at, updated_by = t.updated_by;
DROP TABLE ${KEEP_TABLE};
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
# 지금 직원 접속을 받는 버전 이름(운영 웹 JSON 에서)
_serving_rev() { jq -r '[.status.traffic[]? | select((.percent // 0) > 0) | .revisionName][0] // empty' <<<"$1"; }
# 지금 직원 접속을 받는 운영 버전의 커밋
serving_commit() {
  local json rev
  json="$(web_json)" || return 1
  [ -n "$json" ] || return 0
  rev="$(_serving_rev "$json")" || return 1
  rev_commit "$rev"
}
# 가져오기 작업에 지금 직원 접속을 받는 웹의 커밋을 적는다(WEB_COMMIT). 작업이 「운영이 main 보다 뒤처졌나」를 볼 때 쓴다:
# 작업 자신의 커밋으로 보면, 작업만 새것이고 웹 접속은 못 넘긴 배포를 다 된 것으로 본다. 접속을 넘기거나 되돌린 뒤마다 부른다
note_web_commit() {
  local c
  if ! gexists gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION"; then echo "자동 가져오기 작업($JOB)이 없어 건너뜁니다."; return 0; fi
  c="$(tryread serving_commit)" || { echo "직원 접속을 받는 버전을 확인하지 못했습니다." >&2; return 1; }
  locked gcloud run jobs update "$JOB" --project="$PROJECT_ID" --region="$REGION" --quiet --update-env-vars="WEB_COMMIT=${c:-unknown}" >/dev/null
}
# ── 운영 잠금 ──
# 배포·비밀 바꾸기·되살리기는 서로의 도중 상태를 읽으면 안 된다(예: 빌드가 도는 사이 비밀이 바뀌면 막힌 비밀번호로 새 버전이 뜬다).
# 일마다 따로 표시를 두고 「상대 표시가 없나」를 보면 둘이 같은 순간에 시작했을 때 둘 다 지나가므로, 잠금은 하나만 둔다:
# 이름이 같은 Cloud Run 작업($LOCK_JOB, 실행하지 않는 빈 작업)은 둘이 동시에 만들어도 하나만 만들어진다. 만든 쪽이 잠금을 얻는다.
# 자동 배포 계정도 이미 가진 권한(run.developer)으로 만들고 지울 수 있다. 실행하지 않으므로 요금은 없다.
# 누가 언제 잡았는지는 작업의 꼬리표(p8-lock)와 만든 시각에 있다. 창이 닫혀 잠금만 남았으면 deploy/unlock.sh 로 푼다.
#   lock_take <deploy|github|rotate|restore|setup>  → 0 이면 얻음(LOCK_ID 에 내 이름표). 못 얻으면 누가 잡았는지 적고 1
#   lock_mine  → 아직 내가 잡고 있으면 0    locked <명령>  → 아직 내가 잡고 있을 때만 그 명령을 돌린다(운영을 바꾸는 gcloud 는 모두 이것으로 부른다)
#   lock_swap <이름표> <종류>  → 끝난 작업이 남긴 그 잠금을 지우고 새 이름표로 다시 얻는다
#   lock_drop  → 내가 잡은 것만 푼다(여러 번 불러도 됨. 끝날 때 정리에서 부른다)
_lock_name() {
  case "$1" in deploy-*) echo "손 배포" ;; github-*) echo "GitHub 자동 배포" ;; rotate-*) echo "비밀 바꾸기(rotate-secret.sh)" ;; restore-*) echo "DB 되살리기(restore-db.sh)" ;; setup-*) echo "운영 설정 스크립트" ;; *) echo "알 수 없는 작업($1)" ;; esac
}
# 「이름표 만든시각」 한 줄. 잠금이 없으면 빈 값, 읽지 못하면 실패
lock_read() {
  local i rc
  for i in 1 2 3; do
    rc=0; gtry gcloud run jobs describe "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" || rc=$?
    [ "$rc" != 2 ] || return 0
    if [ "$rc" = 0 ]; then
      gcloud run jobs describe "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" --format=json \
        | jq -er '"\(.metadata.labels["p8-lock"] // "unknown") \(.metadata.creationTimestamp // "")"' && return 0
    fi
    [ "$i" = 3 ] || sleep "${READ_WAIT_SEC:-10}"
  done
  return 1
}
# 그 이름표의 잠금일 때만 지운다. 읽은 뒤 지우기 전에 다른 작업이 새로 얻었으면(상태 표시 etag 가 달라짐) Cloud Run 이 거절한다.
# gcloud 명령에는 이 조건이 없어 Cloud Run 주소를 바로 부른다.  0 = 지움, 2 = 그 이름표의 잠금이 없음(이미 풀렸거나 남의 것), 1 = 실패
_lock_delete() {
  local want="$1" url="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/${LOCK_JOB}" tok body code etag
  [ -n "$want" ] || return 2
  tok="$(gcloud auth print-access-token)" || return 1
  # 접속 표는 명령줄(다른 사람이 볼 수 있음)이 아니라 입력으로 준다
  _run_api() { printf 'header = "Authorization: Bearer %s"\n' "$tok" | curl -sS --max-time 60 -K - -w '\n%{http_code}' "$@"; }
  body="$(_run_api "$url")" || return 1
  code="${body##*$'\n'}"; body="${body%$'\n'*}"
  [ "$code" != 404 ] || return 2
  [ "$code" = 200 ] || { echo "운영 잠금을 읽지 못했습니다(응답 $code)." >&2; return 1; }
  [ "$(jq -r '.labels["p8-lock"] // "unknown"' <<<"$body")" = "$want" ] || return 2
  etag="$(jq -er '.etag | @uri' <<<"$body")" || return 1
  body="$(_run_api -X DELETE "${url}?etag=${etag}")" || return 1
  code="${body##*$'\n'}"
  case "$code" in 200) ;; 404|409|412) return 2 ;; *) echo "운영 잠금을 지우지 못했습니다(응답 $code)." >&2; return 1 ;; esac
  # 지우기는 접수된 뒤 몇 초 걸린다. 곧바로 새로 얻을 수 있게 없어질 때까지 본다
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    body="$(lock_read)" || return 1
    [ "${body%% *}" = "$want" ] || return 0
    sleep "${LOCK_WAIT_SEC:-5}"
  done
  return 1
}
lock_swap() {
  local rc=0
  _lock_delete "$1" || rc=$?
  [ "$rc" != 1 ] || { echo "남아 있던 운영 잠금을 지우지 못해 멈춥니다. 아무것도 바꾸지 않았습니다." >&2; return 1; }
  lock_take "$2" new
}
locked() { lock_mine && "$@"; }
lock_take() {
  local who="$1" id now holder at
  id="${who}-$(date +%s)-${RANDOM}"
  if gcloud run jobs create "$LOCK_JOB" --project="$PROJECT_ID" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/job:latest \
    --service-account="$WEB_SA" --labels="p8-lock=${id}" --async --quiet >/dev/null 2>/tmp/p8-lock.err; then
    LOCK_ID="$id"; return 0
  fi
  now="$(lock_read)" || now=""
  [ -n "$now" ] || { echo "운영 잠금을 얻지 못했습니다. 아무것도 바꾸지 않고 멈춥니다. 잠시 뒤 다시 돌리세요." >&2; cat /tmp/p8-lock.err >&2; return 1; }
  holder="${now%% *}"; at="${now#* }"
  # 만들어졌는데 답만 끊겼으면 내 이름표가 붙어 있다
  if [ "$holder" = "$id" ]; then LOCK_ID="$id"; return 0; fi
  # 자동 배포는 GitHub 가 한 번에 하나만 돌리므로(concurrency) 남아 있는 자동 배포 잠금은 끝난 실행의 것이다. 이름표를 그대로 물려받지 않고
  # 새로 얻는다: 그대로면 unlock.sh 가 「남은 잠금」으로 읽어 둔 것과 구별되지 않아, 지금 도는 배포의 잠금을 풀어 버린다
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
  [ -n "$LOCK_ID" ] || return 0
  _lock_delete "$LOCK_ID" || rc=$?
  LOCK_ID=""
  [ "$rc" != 1 ] || echo "운영 잠금을 풀지 못했습니다. 풀 때까지 배포·비밀 바꾸기·되살리기가 멈춥니다: bash deploy/unlock.sh $PROJECT_ID"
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

# 이 커밋을 운영에 올리지 않아도 되는 까닭(한 줄). 올려야 하면 빈 값. 관문(배포 시각 확인)과 배포 작업이 차례를 얻은 바로 뒤, 두 번 부른다:
# 배포는 한 번에 하나씩 돌지만 먼저 시작한 쪽이 먼저 끝난다는 보장이 없어, 기다리는 사이 더 새 커밋이 올라갔을 수 있다.
# 운영 버전이나 main 을 끝내 읽지 못하면 실패한다(배포를 멈춤): 모르는 채 올리면 더 새 버전을 옛 코드로 덮을 수 있다
#   deploy_skip <이벤트> <올리려는 커밋>   (저장소 커밋 기록이 있는 폴더에서)
deploy_skip() {
  local ev="$1" sha="$2" run new root paths=(new-intranet .github/workflows/deploy-intranet.yml)
  root="$(git -C "$_COMMON_DIR" rev-parse --show-toplevel)"
  tryread git -C "$root" fetch --quiet origin main && run="$(tryread serving_commit)" || {
    echo "운영에 올라가 있는 버전을 확인하지 못해 배포하지 않습니다(운영은 그대로). 잠시 뒤 Run workflow 로 다시 돌리세요." >&2; return 1; }
  _known() { [ -n "$1" ] && git -C "$root" cat-file -e "$1^{commit}" 2>/dev/null; }
  if _known "$run" && [ "$run" != "$sha" ] && git -C "$root" merge-base --is-ancestor "$sha" "$run"; then
    printf '운영에 이미 더 새 버전(%s)이 있어 건너뜁니다.' "${run:0:7}"; return
  fi
  [ "$ev" = schedule ] || return 0
  if _known "$run" && git -C "$root" diff --quiet "$run" "$sha" -- "${paths[@]}"; then
    printf '운영 버전(%s)에 배포 대상 변경이 이미 다 들어 있어 건너뜁니다.' "${run:0:7}"; return
  fi
  # 이미 올려 본 코드인데 접속을 받지 않는다 = 시험 접속에서 멈췄거나 손으로 이전 버전으로 되돌렸다. 정해진 배포가 문제 있는 버전을 저절로 다시 올리지 않는다
  new="$(tryread latest_commit)" || { echo "가장 새로 만든 버전을 확인하지 못해 배포하지 않습니다(운영은 그대로). 잠시 뒤 Run workflow 로 다시 돌리세요." >&2; return 1; }
  if _known "$new" && [ "$new" != "$run" ] && git -C "$root" diff --quiet "$new" "$sha" -- "${paths[@]}"; then
    printf '이미 올려 본 버전(%s)인데 직원 접속을 받고 있지 않습니다(시험 접속 실패 또는 이전 버전으로 되돌림). 저절로 다시 올리지 않습니다. 다시 올리려면 Run workflow.' "${new:0:7}"
  fi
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
run_default_sa() { printf '%s-compute@developer.gserviceaccount.com' "$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"; }

# 웹 전용 계정 만들기·권한: 웹이 읽는 비밀과 DB 접속만 준다. 여러 번 돌려도 된다.
# 이미 돌고 있는 서비스가 따로 더 읽는 비밀(손으로 넣은 메일 비밀번호 등)이 있으면 그것도 준다(바꾸자마자 그 비밀을 못 읽어 멈추지 않게)
web_account() {
  gexists gcloud iam service-accounts describe "$WEB_SA" --project="$PROJECT_ID" \
    || gcloud iam service-accounts create "$WEB_SA_NAME" --project="$PROJECT_ID" --display-name="새 인트라넷 웹 서버(비밀 둘·DB 접속만)" >/dev/null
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
  local json now to n want have r old new secret
  json="$(web_json)" && now="$(gcloud run revisions describe "$(_serving_rev "$json")" --project="$PROJECT_ID" --region="$REGION" --format=json)" \
    && to="$(gcloud run revisions describe "$1" --project="$PROJECT_ID" --region="$REGION" --format=json)" || { echo "버전이 쓰는 비밀을 읽지 못했습니다." >&2; return 1; }
  _env_ver() { jq -r --arg n "$1" '[.spec.containers[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty' <<<"$2"; }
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
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},APP_COMMIT=${APP_COMMIT}" \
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
shift_traffic() { locked gcloud run services update-traffic "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --to-latest --quiet; }

# 운영 DB 의 표를 지금 직원 접속을 받는 버전에 맞춘다(scripts/migrate.ts). 되살린 자료는 그 시각의 표 모양이라, 그 뒤 배포가 더한 표·칸이 없다.
# 이미 켜져 있는 웹 서버는 표를 다시 맞추지 않으므로 저장 막기를 풀기 전에 여기서 맞춘다. 웹과 같은 이미지로 한 번 도는 작업을 만들어 돌리고 지운다
migrate_db() {
  local json rev img d job="${SERVICE}-migrate" rc=0
  json="$(web_json)" && rev="$(_serving_rev "$json")" && [ -n "$rev" ] || { echo "운영 웹 버전을 읽지 못해 표를 맞추지 못했습니다." >&2; return 1; }
  img="$(gcloud run revisions describe "$rev" --project="$PROJECT_ID" --region="$REGION" --format=json | jq -er '.spec.containers[0].image')" \
    && d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" || return 1
  # 이 기능이 생기기 전 버전으로 되돌려 둔 때는 맞추는 파일이 없다: 그 버전은 켤 때 스스로 맞춘다
  locked gcloud run jobs deploy "$job" --project="$PROJECT_ID" --region="$REGION" --image="$img" \
    --command=sh --args='^@^-c@if [ -f dist/migrate.cjs ]; then exec node dist/migrate.cjs; fi' \
    --set-cloudsql-instances="$CONN" --set-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${d}" --service-account="$WEB_SA" --max-retries=0 --task-timeout=30m --memory=512Mi \
    --quiet --execute-now --wait >/dev/null || rc=1
  gtry gcloud run jobs delete "$job" --project="$PROJECT_ID" --region="$REGION" --quiet || true
  return "$rc"
}

# 예전 서버 덤프 받는 곳(업로드 통로) 배포. 처음 만들 때·토큰을 바꿀 때는 setup-sync.sh 가 뒤에 --set-env-vars·--set-secrets 등을 더해 부르고,
# 자동 배포는 이미지와 커밋만 바꾼다(update_upload). 코드가 바뀌어도 받는 곳만 옛 버전으로 남지 않게 둘 다 여기 한 곳을 쓴다
deploy_upload() {
  locked gcloud run deploy "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-upload.cjs \
    --service-account="$EC2_SA" --allow-unauthenticated --min-instances=0 --max-instances=1 --memory=512Mi --quiet "$@"
}
update_upload() {
  locked gcloud run services update "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --update-env-vars="APP_COMMIT=${APP_COMMIT}" --quiet "$@"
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
# gcloud 명령을 돌려 되었으면 0, 대상이 정말 없으면(NOT_FOUND) 2, 그 밖의 실패(권한·네트워크)는 오류를 보이고 1.
# 멈추지(exit) 않는다: 끝날 때 정리(trap)처럼 하나가 실패해도 나머지를 마저 해야 하는 곳이 쓴다(gexists 는 이것으로 판정하고 멈춘다)
gtry() {
  local out
  if out="$("$@" 2>&1 >/dev/null)"; then return 0; fi
  # 권한 오류는 「없거나 권한이 없습니다」처럼 없음 문구를 함께 담기도 하므로 먼저 거른다
  if ! printf '%s' "$out" | grep -qiE "PERMISSION_DENIED|permission|forbidden|unauthenticated"; then
    if printf '%s' "$out" | grep -qiE "NOT_FOUND|could not be found|cannot find|does not exist"; then return 2; fi
  fi
  printf '%s\n' "$out" >&2
  return 1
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
