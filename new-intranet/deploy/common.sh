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
# 처음 설치(setup-gcp.sh)가 도는 중이라는 표시: 같은 방식의 빈 DB. 운영 DB 를 만들기 전에 만들고 지문 대조까지 끝나면 지운다. 남아 있으면 도중에 멈춘 것이다
INSTALL_DB="${DB}_installing"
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
# 받아 둔 기록(t) 가운데 되살린 DB 에 없는 것 = 이번에 사라진 것. 다시 넣기와 안내 목록이 같은 조건을 쓴다
_lost_new() {
  cat <<SQL
t.action <> '표시'
   AND NOT EXISTS (
     SELECT 1 FROM app_audit_log a
      WHERE a.created_at = t.created_at AND a.actor_id = t.actor_id AND a.kind = t.kind AND a.action = t.action
        AND a.target_num <=> t.target_num AND a.pro_num <=> t.pro_num AND a.detail <=> t.detail
        AND $(_lost_title a.title) = $(_lost_title t.title))
SQL
}
lost_sql() {
  cat <<SQL
INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail)
SELECT t.created_at, t.actor_id, t.actor_name, t.kind, t.action, t.target_num, t.pro_num,
       CASE WHEN t.kind = 'login' OR t.action = '열람' THEN t.title ELSE $(_lost_title t.title) END, t.detail
  FROM ${LOST_TABLE} t
 WHERE $(_lost_new)
 ORDER BY t.created_at, t.id;
DROP TABLE ${LOST_TABLE};
SQL
}
# 되살리기 끝에 보여 줄 목록. 받아 둔 기록을 다시 넣기 전에(임시 표가 있을 때) 묻는다. 첫 글자로 종류를 가른다:
#   W = 입력이 사라진 사람과 건수. 이름은 그 사람의 가장 최근 기록의 이름. 앞선 되살리기 때 이미 표시한 기록은 이번에 사라진 입력이 아니라 세지 않는다
#   A = 되돌아간 직원 로그인·비밀번호·권한(팀·팀장)·추가·삭제·모든 기기 로그아웃. 되살리면 막은 사람의 로그인이 다시 풀리므로 관리팀이 보고 다시 한다
#   Z = 끝까지 받았다는 줄
lost_list_sql() {
  # 바뀐 뒤 값. 그 칸이 안 바뀌었으면 NULL 이라 아래 CONCAT 이 통째로 빠진다. 비운 것은 '없음'
  local new after="(CASE WHEN JSON_EXTRACT(m.d, '\$.changes.%s') IS NOT NULL THEN COALESCE(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(m.d, '\$.changes.%s[1]')), 'null'), ''), '없음') END)"
  new="$(_lost_new) AND t.title NOT LIKE '${LOST_MARK}%'"
  tr '\n' ' ' <<SQL
SELECT CONCAT('W', SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(t.actor_name, '') ORDER BY t.created_at DESC, t.id DESC SEPARATOR '|'), '|', 1), ' (', t.actor_id, '): ', COUNT(*), '건')
  FROM ${LOST_TABLE} t
 WHERE ${new} AND t.kind <> 'login' AND t.action <> '열람' AND t.actor_id <> 'system'
 GROUP BY t.actor_id
UNION ALL
SELECT CONCAT('A', m.at, ' ', m.who, ' → ', m.title, ': ', m.what) FROM (
  SELECT m.at, m.who, m.title, CONCAT_WS(', ',
         CASE WHEN m.kind = 'login' OR m.action IN ('추가', '삭제') THEN m.action END,
         CASE $(printf "$after" neo_auth neo_auth) WHEN '1' THEN '로그인 허용' WHEN '0' THEN '로그인 차단' END,
         CONCAT('팀 ', $(printf "$after" neo_subteam neo_subteam)),
         CONCAT('결재 역할 ', $(printf "$after" neo_manager neo_manager)),
         CASE WHEN JSON_EXTRACT(m.d, '\$.note') LIKE '%비밀번호를 바꿨습니다%' THEN '비밀번호 바꿈' END) what
    FROM (SELECT DATE_FORMAT(t.created_at, '%Y-%m-%d %H:%i') at, COALESCE(t.actor_name, t.actor_id) who, t.title, t.kind, t.action,
                 CASE WHEN JSON_VALID(t.detail) THEN t.detail END d
            FROM ${LOST_TABLE} t
           WHERE ${new} AND (t.kind = 'member' OR (t.kind = 'login' AND t.action = '모든 기기 로그아웃'))) m) m
 WHERE m.what <> ''
UNION ALL SELECT 'Z'
SQL
}
# 되살려도 지금 것을 그대로 두는 비밀 칸(시스템 설정의 메일 비밀번호). 로그인 서명 키로 잠겨 있어, 되살릴 시각 뒤에 키를 바꿨으면
# 그때의 값은 아무도 풀 수 없다. 메일 서버의 비밀번호이므로 지난 값보다 지금 값이 맞기도 하다. 이름은 src/lib/settingsRules.ts SECRET_KEYS 와 같다
SECRET_SETTINGS="smtpPass"
SECRET_TABLE=app_setting_restore_tmp
SECRET_COLS="k,v,updated_at,updated_by"
# 맨 끝 표시 줄(_none)은 저장된 비밀이 없어도 파일이 늘 생기게 한다
secret_query() { printf "SELECT %s FROM app_setting WHERE k IN ('%s') AND v <> '' UNION ALL SELECT '_none','','2000-01-01 00:00:00',NULL" "$SECRET_COLS" "${SECRET_SETTINGS// /\',\'}"; }
secret_table_sql() {
  cat <<SQL
DROP TABLE IF EXISTS ${SECRET_TABLE};
CREATE TABLE ${SECRET_TABLE} LIKE app_setting;
SQL
}
secret_sql() {
  cat <<SQL
INSERT INTO app_setting (${SECRET_COLS}) SELECT ${SECRET_COLS} FROM ${SECRET_TABLE} t WHERE t.k <> '_none'
  ON DUPLICATE KEY UPDATE v = t.v, updated_at = t.updated_at, updated_by = t.updated_by;
DROP TABLE ${SECRET_TABLE};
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
# 지금 직원 접속을 받는 운영 버전의 커밋
serving_commit() {
  local json rev
  json="$(web_json)" || return 1
  [ -n "$json" ] || return 0
  rev="$(jq -r '[.status.traffic[]? | select((.percent // 0) > 0) | .revisionName][0] // empty' <<<"$json")" || return 1
  rev_commit "$rev"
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
# 번호를 읽지 못하면 실패한다(「-compute@…」 같은 없는 계정을 보고 「권한 없음」이라 하지 않게)
run_default_sa() { local n; n="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')" && [ -n "$n" ] && printf '%s-compute@developer.gserviceaccount.com' "$n"; }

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

# 비밀 판(버전) 고정. 「:latest」는 서버 한 대가 켜질 때마다 그때의 최신 판을 읽는다. 그래서 비밀에 새 판을 넣은 뒤로는
# 새로 켜진 서버와 이미 켜져 있던 서버가 서로 다른 값을 쓸 수 있다(로그인 서명 키면 요청이 어느 서버로 가느냐에 따라 로그아웃).
# 배포는 지금 운영 웹이 쓰는 판을 그대로 이어 쓰고, 판을 바꾸는 일은 deploy/rotate-secret.sh 한 곳에서만 한다.
# 운영 웹이 있는데 상태를 읽지 못하면 넘겨짚지 않고 실패한다(아직 DB 에 넣지 않은 최신 비밀번호로 배포하지 않게).
# 운영 웹이 아직 없거나 「latest」로 돌고 있으면 지금 최신 판 번호로 정한다. 그 번호를 읽을 권한이 없으면(자동 배포 계정) 예전처럼 latest 로 두고 알린다
#   secret_ver <웹 환경 변수 이름> <비밀 이름>  → 판 번호(또는 latest)
secret_ver() {
  local v="" json
  if gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION"; then
    json="$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json)" || return 1
    v="$(printf '%s' "$json" | jq -r --arg n "$1" '[.spec.template.spec.containers[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty')"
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

# 웹 서비스 배포. 뒤에 붙인 인자로 소스·이미지와 그때만 다른 것(--no-traffic 등)을 준다.
# --update-* 를 쓴다: 나중에 따로 넣은 설정(메일 SMTP_* 등)이 재배포 때 지워지지 않게
# 실행 계정은 웹 전용 계정 하나. 프로젝트 기본 계정으로 돌면 프로젝트의 모든 비밀(업로드 열쇠 포함)을 읽을 수 있었다
deploy_service() {
  local s d
  s="$(secret_ver SESSION_SECRET "$SECRET_SESSION")" && d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" || return 1
  gcloud run deploy "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
    --service-account="$WEB_SA" \
    --add-cloudsql-instances="$CONN" \
    --update-env-vars="DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},APP_COMMIT=${APP_COMMIT}" \
    --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${s},DB_PASSWORD=${SECRET_DB_PASS}:${d}" \
    --min-instances=0 --max-instances=2 --memory=512Mi --quiet "$@"
}
# 15분 자동 가져오기 작업 배포. 뒤에 --source 또는 --image
# DB 비밀번호 판은 웹과 같은 판(secret_ver 가 운영 웹에서 읽음): 웹과 가져오기가 서로 다른 비밀번호를 쓰지 않게
deploy_job() {
  local d
  d="$(secret_ver DB_PASSWORD "$SECRET_DB_PASS")" || return 1
  gcloud run jobs deploy "$JOB" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-job.cjs \
    --set-cloudsql-instances="$CONN" \
    --set-env-vars="PROJECT_ID=${PROJECT_ID},BUCKET=${BUCKET_NAME},INSTANCE=${INSTANCE},DB_SOCKET=/cloudsql/${CONN},DB_USER=${DB_USER},DB_NAME=${DB},PITR_DAYS=${PITR_DAYS},CODE_REPO=${CODE_REPO},APP_COMMIT=${APP_COMMIT}" \
    --set-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${d}" \
    --service-account="$JOB_SA" --max-retries=0 --task-timeout=60m --memory=512Mi --quiet "$@"
}

# 예전 서버 덤프 받는 곳(업로드 통로) 배포. 처음 만들 때·토큰을 바꿀 때는 setup-sync.sh 가 뒤에 --set-env-vars·--set-secrets 등을 더해 부르고,
# 자동 배포는 이미지와 커밋만 바꾼다(update_upload). 코드가 바뀌어도 받는 곳만 옛 버전으로 남지 않게 둘 다 여기 한 곳을 쓴다
deploy_upload() {
  gcloud run deploy "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" \
    --command=node --args=dist/sync-upload.cjs \
    --service-account="$EC2_SA" --allow-unauthenticated --min-instances=0 --max-instances=1 --memory=512Mi --quiet "$@"
}
update_upload() {
  gcloud run services update "$UPLOAD_SVC" --project="$PROJECT_ID" --region="$REGION" --update-env-vars="APP_COMMIT=${APP_COMMIT}" --quiet "$@"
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
  # 권한 오류는 「없거나 권한이 없습니다」처럼 없음 문구를 함께 담기도 하므로 먼저 거른다
  if ! printf '%s' "$out" | grep -qiE "PERMISSION_DENIED|permission|forbidden|unauthenticated"; then
    if printf '%s' "$out" | grep -qiE "NOT_FOUND|could not be found|cannot find|does not exist|not found: 404|matched no objects"; then return 2; fi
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
