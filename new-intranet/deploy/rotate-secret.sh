#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 비밀 판(버전) 고정·바꾸기. 비밀이 새어 나갔다고 의심될 때만, 밤 시간에.
#
#   bash deploy/rotate-secret.sh <PROJECT_ID> pin       # 웹·가져오기가 쓰는 판을 번호로 고정만 한다(값은 그대로)
#   bash deploy/rotate-secret.sh <PROJECT_ID> session   # 로그인 서명 키를 새로: 모두 다시 로그인한다. 반려 메일 비밀번호는 그대로 읽힌다
#   bash deploy/rotate-secret.sh <PROJECT_ID> db        # DB 비밀번호를 새로: 옮기는 동안 예전 것도 함께 통해 저장이 끊기지 않는다
#
# 왜 판을 고정하나: 「:latest」로 두면 서버 한 대가 켜질 때마다 그때 최신 판을 읽어, 새 판을 넣은 뒤엔 서버마다 다른 값을 쓸 수 있다.
# 배포(deploy/common.sh secret_ver)는 운영 웹이 지금 쓰는 판을 이어 쓰고, 판을 바꾸는 일은 이 스크립트 한 곳에서만 한다.
#
# 로그인 서명 키는 반려 메일 비밀번호(시스템 설정에 저장된 값)를 잠그는 데도 쓴다(src/lib/secretBox.ts).
# 새 키로 바꾸는 동안 예전 키를 SESSION_SECRET_PREV 로 함께 넣어 두면, 서버가 켤 때 예전 키로 잠긴 값을 새 키로 다시 잠근다
# (src/lib/settings.ts sealStoredSecrets). 서버가 「모두 지금 열쇠로 풀림」(settings.ts SECRETS_OK)이라고 남긴 것을 본 뒤에만 예전 키를 뺀다.
#
# 중간에 멈췄으면 같은 명령을 다시 돌린다. 하던 것을 이어서 한다(또 새 값을 만들면 예전 키가 밀려나 잠긴 값을 못 푼다).
# 비밀을 바꾸기 전에 웹·가져오기를 지금 판 번호로 먼저 고정한다: 「latest」로 돌던 중에 새 판을 넣고 멈추면 어느 것이 쓰던 판인지 알 수 없게 된다.
# 시험 주소(배포 때 붙는 태그)도 먼저 없앤다: 직원 접속을 받지 않는 옛 버전이 그 주소로 옛 비밀을 계속 쓴다.
# DB 비밀번호는 새것을 넣을 때 예전 것도 함께 통하게 두었다가(MySQL 비밀번호 둘), 웹과 가져오기가 모두 새것으로 옮긴 뒤 예전 것을 막는다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; WHAT="${2:?pin | session | db}"
case "$WHAT" in pin|session|db) ;; *) echo "pin, session, db 가운데 하나를 적어 주세요."; exit 1 ;; esac
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
gcloud config set project "$PROJECT_ID" >/dev/null
STEP_SEC="${ROTATE_STEP_SEC:-10}"   # 기록·회차를 다시 볼 때까지 기다리는 초(시험은 0)

latest_ver() { gcloud secrets versions describe latest --secret="$1" --project="$PROJECT_ID" --format='value(name)' | sed 's#.*/##'; }
add_ver() { gcloud secrets versions add "$1" --project="$PROJECT_ID" --data-file=- --format='value(name)' | sed 's#.*/##'; }
job_exists() { gexists gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION"; }
job_ver() { gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION" --format=json | jq -r '[.. | objects | select(.name? == "DB_PASSWORD") | .valueFrom.secretKeyRef.key // empty][0] // empty'; }
job_db_ver() { locked gcloud run jobs update "$JOB" --project="$PROJECT_ID" --region="$REGION" --quiet --update-secrets="DB_PASSWORD=${SECRET_DB_PASS}:$1" >/dev/null; }
confirm() { local ok; read -r -p "계속하려면 yes 를 적고 Enter: " ok; [ "$ok" = yes ] || { echo "그만둡니다. 바뀐 것은 없습니다."; exit 1; }; }

# 지금 웹을 읽어 WEB(전체)·REV(직원 접속을 받는 버전)를 채운다. 접속이 가장 새 버전으로 가고 있지 않으면 실패:
# 배포가 시험 접속에서 멈췄거나 손으로 이전 버전으로 되돌린 상태다. 이때 비밀을 바꾸면 새 버전만 바뀌고 직원이 쓰는 버전은 옛 비밀 그대로 남는다
WEB=""; REV=""
read_web() {
  WEB="$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format=json)" || { echo "운영 웹 상태를 읽지 못했습니다."; return 1; }
  REV="$(jq -r '.status as $s | [$s.traffic[]? | select((.percent // 0) > 0)] as $t
    | if ($t | length) > 0 and ($t | all(.latestRevision == true)) and $s.latestCreatedRevisionName == $s.latestReadyRevisionName then $s.latestReadyRevisionName else "" end' <<<"$WEB")"
  [ -n "$REV" ] || { echo "직원 접속이 가장 새 버전으로 가고 있지 않습니다(배포가 도중에 멈췄거나 이전 버전으로 되돌린 상태)."; return 1; }
}
# 운영 웹이 쓰는 비밀 판(번호 또는 latest). 그런 비밀이 없으면 빈 값
web_ver() { jq -r --arg n "$1" '[.spec.template.spec.containers[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty' <<<"$WEB"; }
# 번호로 답한다. latest 로 돌고 있으면 지금 최신 판 번호. 못 읽으면 멈춘다(넘겨짚어 다른 판으로 옮기지 않게)
running_ver() {
  local v; v="$(web_ver "$1")"
  [ "$v" != latest ] || v="$(latest_ver "$2")"
  [[ "$v" =~ ^[0-9]+$ ]] || { echo "운영 웹이 쓰는 $2 판을 읽지 못했습니다. 바뀐 것은 없습니다." >&2; return 1; }
  printf '%s' "$v"
}
# 웹을 고친 뒤 새 버전이 실제로 직원 접속을 받는지, 로그인 화면이 열리는지까지 본다
# (서버는 켤 때 DB 접속·표 맞추기·비밀 다시 잠그기를 마친 뒤에야 화면을 내준다)
web_update() {
  local before="$REV"
  locked gcloud run services update "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --quiet "$@" >/dev/null || return 1
  read_web || return 1
  [ "$REV" != "$before" ] || { echo "새 버전이 만들어지지 않았습니다."; return 1; }
  web_opens
}
web_opens() {
  local url; url="$(jq -r '.status.url' <<<"$WEB")"
  curl -fsS --retry 5 --retry-delay 5 --retry-all-errors --max-time 60 -o /dev/null "$url/login" || { echo "로그인 화면이 열리지 않습니다."; return 1; }
}
# 지금 버전(REV)의 서버가 켜지며 「모두 지금 열쇠로 풀림」을 남겼는지. 글은 src/lib/settings.ts SECRETS_OK 와 같다(tests/ops-secrets.test.ts)
SECRETS_OK="[settings] 비밀 칸 확인: 모두 지금 열쇠로 풀림"
secrets_ok() {
  local hit
  for _ in $(seq 1 18); do
    hit="$(gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=${SERVICE} AND resource.labels.revision_name=${REV} AND textPayload:\"${SECRETS_OK}\"" \
      --project="$PROJECT_ID" --limit=1 --format='value(textPayload)')" || return 1
    [ -z "$hit" ] || return 0
    sleep "$STEP_SEC"
  done
  return 1
}

# 웹·가져오기를 지금 쓰는 판 번호로 고정한다. 이미 번호면 웹은 그대로 둔다(더 새 판이 있어도 옮기지 않는다)
pin_now() {
  if [ "$(web_ver SESSION_SECRET)" = "$RUN_S" ] && [ "$(web_ver DB_PASSWORD)" = "$RUN_D" ]; then
    echo "웹은 이미 고정돼 있습니다: 로그인 서명 키 ${RUN_S}판, DB 비밀번호 ${RUN_D}판."
  else
    echo "로그인 서명 키 ${RUN_S}판, DB 비밀번호 ${RUN_D}판으로 고정합니다(값은 그대로)."
    web_update --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${RUN_S},DB_PASSWORD=${SECRET_DB_PASS}:${RUN_D}" || return 1
    [ "$(web_ver SESSION_SECRET)" = "$RUN_S" ] && [ "$(web_ver DB_PASSWORD)" = "$RUN_D" ] || { echo "고정됐는지 확인하지 못했습니다."; return 1; }
  fi
  if job_exists; then job_db_ver "$RUN_D" || return 1; fi
}
# 직원 접속과 따로 열리는 시험 주소(태그)를 모두 없애고 없어졌는지 본다
drop_tags() {
  local q='[.status.traffic[]? | .tag // empty] | join(",")'
  [ -n "$(jq -r "$q" <<<"$WEB")" ] || return 0
  locked gcloud run services update-traffic "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --clear-tags --quiet >/dev/null || return 1
  read_web || return 1
  [ -z "$(jq -r "$q" <<<"$WEB")" ]
}
# 비밀을 바꾸기 전 준비. 실패하면 새 판을 만들지 않는다
prepare() {
  pin_now || { echo "지금 판 번호로 고정하지 못해 멈춥니다. 비밀은 바꾸지 않았습니다."; exit 1; }
  drop_tags || { echo "시험 주소를 없애지 못해 멈춥니다. 비밀은 바꾸지 않았습니다."; exit 1; }
}

# 바꾸는 동안 배포·되살리기가 끼어들지 못하게 운영 잠금(common.sh lock_take)을 얻고 끝날 때 푼다. 잠금을 얻은 뒤에 웹 상태를 읽는다
trap lock_drop EXIT
hold() {
  lock_take rotate || exit 1
  if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE" --project="$PROJECT_ID"; then
    echo "DB 되살리기가 끝나지 않았습니다($HOLD_DB 있음). 끝난 뒤 다시 돌리세요. 바뀐 것은 없습니다."; exit 1
  fi
}

gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
  || { echo "운영 웹($SERVICE)이 없습니다. 먼저 배포하세요. 바뀐 것은 없습니다."; exit 1; }
hold
read_web || { echo "바뀐 것은 없습니다. 먼저 main 을 다시 배포해(Actions 「Run workflow」) 새 버전이 접속을 받게 한 뒤 다시 돌리세요."; exit 1; }
RUN_S="$(running_ver SESSION_SECRET "$SECRET_SESSION")"
RUN_D="$(running_ver DB_PASSWORD "$SECRET_DB_PASS")"
PREV="$(web_ver SESSION_SECRET_PREV)"

case "$WHAT" in
pin)
  pin_now
  echo "끝."
  ;;
session)
  # 새 키로 뜨지 못한 채 다시 배포되면 두 키가 같은 판으로 남는다. 그때는 하던 것이 아니라 처음부터다
  if [ -n "$PREV" ] && [ "$PREV" != "$RUN_S" ]; then
    NEW="$RUN_S"; OLD="$PREV"
    echo "앞서 하던 바꾸기를 이어서 합니다: 새 키 ${NEW}판, 예전 키 ${OLD}판(새 키를 또 만들지 않습니다)."
    confirm
    drop_tags || { echo "시험 주소를 없애지 못해 멈춥니다. 예전 키를 빼지 않았습니다."; exit 1; }
  else
    OLD="$RUN_S"
    echo "로그인 서명 키를 새로 만듭니다. 바꾸면 모든 직원이 다시 로그인해야 합니다."
    confirm
    prepare
    NEW="$(openssl rand -base64 48 | tr -d '\n' | add_ver "$SECRET_SESSION")"
  fi
  echo "1/3 새 키 ${NEW}판을 쓰고, 예전 키 ${OLD}판은 다시 잠그기용으로 함께 넣습니다."
  # SECRETS_CHECK 는 이어서 할 때도 서버를 새로 켜 다시 잠그게 하려는 값(쓰는 코드는 없음)
  web_update --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${NEW},SESSION_SECRET_PREV=${SECRET_SESSION}:${OLD}" --update-env-vars="SECRETS_CHECK=$(date +%s)" \
    || { echo "새 키로 바꾸지 못했습니다. 예전 키를 빼지 않고 멈춥니다. 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  echo "2/3 반려 메일 비밀번호를 새 키로 다시 잠갔는지 서버 기록에서 확인합니다(최대 3분)."
  secrets_ok || {
    echo "다시 잠갔다는 확인 글을 찾지 못했습니다. 예전 키를 빼지 않고 멈춥니다(반려 메일은 그대로 나갑니다)."
    echo "서버 로그의 [settings] 글을 보고, 「지금 열쇠로 풀리지 않음」이면 시스템 설정에서 메일 비밀번호를 다시 저장한 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  echo "3/3 예전 키를 뺍니다."
  # 바꾸는 사이 옛 서버가 예전 키로 저장한 값이 있을 수 있어, 뺀 뒤 한 번 더 확인하고 아니면 되돌려 넣는다
  if ! web_update --remove-secrets=SESSION_SECRET_PREV --remove-env-vars=SECRETS_CHECK || ! secrets_ok; then
    echo "예전 키를 뺀 뒤 확인하지 못해 예전 키를 다시 넣습니다."
    web_update --update-secrets="SESSION_SECRET_PREV=${SECRET_SESSION}:${OLD}" --update-env-vars="SECRETS_CHECK=$(date +%s)" \
      || echo "예전 키(${OLD}판)를 다시 넣지 못했습니다. 개발 담당에게 이 화면을 보내 주세요."
    echo "멈췄습니다. 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1
  fi
  # 바꾸는 사이 배포가 돌았으면 시험 주소가 또 붙었을 수 있다
  drop_tags || { echo "로그인 서명 키는 ${NEW}판으로 바꿨지만 시험 주소가 남았습니다. 지우세요: gcloud run services update-traffic $SERVICE --region=$REGION --clear-tags"; exit 1; }
  echo "끝. 로그인 서명 키 ${NEW}판. 모든 직원이 다시 로그인합니다."
  ;;
db)
  # 하던 바꾸기는 비밀의 꼬리표(db-rotate = 예전 판-새 판)에 적어 두고, 예전 비밀번호를 막는 데까지 끝나야 지운다.
  # 웹의 판만 보면 「웹은 옮겼고 가져오기는 아직」인 상태를 끝난 것으로 잘못 보고, 또 새로 바꿔 가져오기가 쓰는 비밀번호를 밀어낸다
  MARK="$(gcloud secrets describe "$SECRET_DB_PASS" --project="$PROJECT_ID" --format='value(labels.db-rotate)')"
  set_pass() { locked gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --project="$PROJECT_ID" --password="$1" --retain-password >/dev/null; }
  read_pass() { gcloud secrets versions access "$1" --secret="$SECRET_DB_PASS" --project="$PROJECT_ID"; }
  # 꼬리표: 「예전-새」 = 둘 다 통하는 채 옮기는 중, 「예전-새-close」 = 모두 옮긴 것을 확인했고 예전 것을 막는 중
  CLOSING=0
  case "$MARK" in *-close) CLOSING=1; MARK="${MARK%-close}" ;; esac
  # 마지막 단계: 예전 것을 막고 끝났다고 적는다. 막는 명령은 막을 것이 없어도 되는 명령이라 몇 번 다시 해도 된다
  close_old() {
    locked gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --project="$PROJECT_ID" --discard-dual-password >/dev/null \
      && gcloud secrets update "$SECRET_DB_PASS" --project="$PROJECT_ID" --remove-labels=db-rotate >/dev/null \
      || { echo "예전 비밀번호를 막고 끝났다고 적지 못했습니다. 같은 명령을 다시 돌리세요."; exit 1; }
    echo "끝. DB 비밀번호 $1판."
  }
  if [ "$CLOSING" = 1 ]; then
    # 예전 것이 이미 막혔을 수 있다. 여기서 비밀번호를 다시 넣으면 막은 예전 것이 되살아나므로 막기부터만 이어서 한다
    NEW="${MARK#*-}"; JOB_NOW="$NEW"; if job_exists; then JOB_NOW="$(job_ver)"; fi
    [ "$RUN_D" = "$NEW" ] && [ "$JOB_NOW" = "$NEW" ] || { echo "웹(${RUN_D}판)이나 자동 가져오기(${JOB_NOW}판)가 새 비밀번호 ${NEW}판을 쓰고 있지 않습니다. 아무것도 바꾸지 않고 멈춥니다. 개발 담당에게 이 화면을 보내 주세요."; exit 1; }
    echo "앞서 하던 바꾸기의 마지막 단계(예전 비밀번호 막기)를 이어서 합니다."
    confirm
    close_old "$NEW"
    exit 0
  fi
  if [ -n "$MARK" ]; then
    OLD="${MARK%-*}"; NEW="${MARK#*-}"
    [ "$RUN_D" = "$OLD" ] || [ "$RUN_D" = "$NEW" ] || { echo "앞서 하던 바꾸기(${OLD}판 → ${NEW}판)와 지금 웹이 쓰는 ${RUN_D}판이 맞지 않습니다. 아무것도 바꾸지 않고 멈춥니다. 개발 담당에게 이 화면을 보내 주세요."; exit 1; }
    echo "앞서 하던 바꾸기를 이어서 합니다: 예전 비밀번호 ${OLD}판, 새 비밀번호 ${NEW}판(또 만들지 않습니다)."
    confirm
    drop_tags || { echo "시험 주소를 없애지 못해 멈춥니다."; exit 1; }
    OLD_PASS="$(read_pass "$OLD")"; PASS="$(read_pass "$NEW")"
    # 앞서 새 비밀번호가 DB 에 들어갔는지 모른다. 새것을 바로 또 넣으면(들어가 있었을 때) 함께 통하던 예전 것이 밀려난다.
    # 예전 것 → 새것 차례로 넣으면 어느 상태에서 시작해도, 도중에 멈춰도 둘 다 통한다
    set_pass "$OLD_PASS"
  else
    echo "DB 비밀번호를 새로 만듭니다. 옮기는 동안 예전 비밀번호도 함께 통해 저장은 끊기지 않습니다."
    confirm
    prepare
    OLD="$RUN_D"
    PASS="$(openssl rand -base64 24 | tr -d '\n')"
    NEW="$(printf '%s' "$PASS" | add_ver "$SECRET_DB_PASS")"
    gcloud secrets update "$SECRET_DB_PASS" --project="$PROJECT_ID" --update-labels="db-rotate=${OLD}-${NEW}" >/dev/null
  fi
  echo "1/3 DB 에 새 비밀번호(${NEW}판)를 넣습니다(예전 것도 함께 통함)."
  set_pass "$PASS"
  echo "2/3 웹과 자동 가져오기를 새 판으로 옮깁니다."
  # 앞서 웹까지 옮기고 멈췄으면 바꿀 것이 없어 새 버전이 생기지 않는다. 그때는 열리는지만 본다
  { if [ "$(web_ver DB_PASSWORD)" = "$NEW" ]; then web_opens; else web_update --update-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${NEW}"; fi; } \
    || { echo "웹을 새 비밀번호로 옮기지 못했습니다. 예전 비밀번호가 아직 통하므로 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  if job_exists; then
    job_db_ver "$NEW" || { echo "자동 가져오기를 새 판으로 옮기지 못했습니다(예전 비밀번호가 아직 통해 가져오기는 계속됨). 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
    # 이미 돌던 회차는 예전 비밀번호를 쥐고 있다. 끝날 때까지 기다린 뒤 막는다(한 회차 최대 60분)
    for _ in $(seq 1 390); do
      RUNNING="$(gcloud run jobs executions list --job="$JOB" --project="$PROJECT_ID" --region="$REGION" --filter='NOT status.completionTime:*' --format='value(name)')"
      [ -n "$RUNNING" ] || break
      sleep "$STEP_SEC"
    done
    [ -z "$RUNNING" ] || { echo "가져오기 회차가 끝나지 않아 예전 비밀번호를 막지 않았습니다. 끝난 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  fi
  echo "3/3 예전 비밀번호를 막습니다."
  # 막기 바로 앞에 웹과 가져오기가 정말 새 판인지 다시 읽는다(기다리는 사이 손 배포가 예전 판으로 되돌렸을 수 있다)
  JOB_NOW="$NEW"; if job_exists; then JOB_NOW="$(job_ver)"; fi
  read_web && [ "$(web_ver DB_PASSWORD)" = "$NEW" ] && [ "$JOB_NOW" = "$NEW" ] \
    || { echo "웹이나 자동 가져오기가 새 판을 쓰고 있지 않아 예전 비밀번호를 막지 않았습니다. 같은 명령을 다시 돌리세요."; exit 1; }
  gcloud secrets update "$SECRET_DB_PASS" --project="$PROJECT_ID" --update-labels="db-rotate=${OLD}-${NEW}-close" >/dev/null \
    || { echo "어디까지 했는지 적지 못해 예전 비밀번호를 막지 않았습니다. 같은 명령을 다시 돌리세요."; exit 1; }
  close_old "$NEW"
  ;;
esac
