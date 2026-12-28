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
# 새 키로 바꾸는 동안 예전 키를 SESSION_SECRET_PREV 로 함께 넣어 두면, 서버가 켤 때 예전 키를 「버린 키」로 적고 예전 키로 잠긴 값을 새 키로 다시 잠근다
# (src/lib/settings.ts sealStoredSecrets). 그 뒤로 옛 서버는 메일 비밀번호를 저장하지 못하므로, 서버가 「모두 지금 열쇠로 풀림」(settings.ts SECRETS_OK)이라고
# 남긴 것을 본 뒤에는 예전 키로 잠긴 값이 다시 생기지 않는다. 그때 예전 키를 뺀다.
# DB 비밀번호는 새것을 넣을 때 예전 것도 함께 통하게 두었다가(MySQL 비밀번호 둘), 웹과 가져오기가 모두 새것으로 옮긴 뒤 예전 것을 막는다.
#
# 중간에 멈췄으면 같은 명령을 다시 돌린다. 어디까지 했는지는 웹에서 짐작하지 않고 비밀 바꾸기 기록(common.sh ROTATE_JOB) 하나로 정한다:
# 단계마다 하기 전에 적고, 다 확인한 뒤에만 지운다. 배포도 이 기록을 보고 써야 할 판을 고른다(common.sh rotating_ver).
# 비밀을 바꾸기 전에 웹·가져오기를 지금 판 번호로 먼저 고정하고, 시험 주소(배포 때 붙는 태그)도 없앤다: 직원 접속을 받지 않는 옛 버전이 그 주소로 옛 비밀을 계속 쓴다.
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
confirm() { local ok; read -r -p "계속하려면 yes 를 적고 Enter: " ok; [ "$ok" = yes ] || { echo "그만둡니다. 이번에 바뀐 것은 없습니다."; exit 1; }; }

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
# 옮기는 명령이 실패로 답했을 때 할 말. 답만 끊기고 일은 된 것일 수 있으므로 지금 정말 쓰는 판을 다시 읽어 말한다: which_ver <누구> <읽은 판>
which_ver() {
  case "$2" in
    "$NEW") echo "$1 이미 새 판(${NEW}판)을 씁니다." ;;
    "$OLD") echo "$1 아직 예전 판(${OLD}판)을 씁니다." ;;
    *) echo "$1 지금 어느 판을 쓰는지 확인하지 못했습니다. 이미 새 판으로 바뀌었을 수 있습니다." ;;
  esac
}
web_which() { local v=""; if read_web >/dev/null; then v="$(web_ver "$1")"; fi; which_ver 웹은 "$v"; }
job_which() { local v; v="$(job_ver)" || v=""; which_ver "자동 가져오기는" "$v"; }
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
  pin_now || { echo "지금 판 번호로 고정한 것을 확인하지 못해 멈춥니다. 비밀은 바꾸지 않았습니다."; exit 1; }
  drop_tags || { echo "시험 주소를 없앤 것을 확인하지 못해 멈춥니다. 비밀은 바꾸지 않았습니다."; exit 1; }
}

# 바꾸는 동안 배포·되살리기가 끼어들지 못하게 운영 잠금(common.sh lock_take)을 얻고 끝날 때 푼다. 잠금을 얻은 뒤에 웹 상태를 읽는다
trap lock_drop EXIT
hold() {
  lock_take rotate || exit 1
  if db_exists "$HOLD_DB"; then
    echo "DB 되살리기가 끝나지 않았습니다($HOLD_DB 있음). 끝난 뒤 다시 돌리세요. 바뀐 것은 없습니다."; exit 1
  fi
}

gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
  || { echo "운영 웹($SERVICE)이 없습니다. 먼저 배포하세요. 바뀐 것은 없습니다."; exit 1; }
hold
read_web || { echo "이번에 바뀐 것은 없습니다. 먼저 main 을 다시 배포해(Actions 「Run workflow」) 새 버전이 접속을 받게 한 뒤 다시 돌리세요."; exit 1; }
RUN_S="$(running_ver SESSION_SECRET "$SECRET_SESSION")"
RUN_D="$(running_ver DB_PASSWORD "$SECRET_DB_PASS")"

# 비밀 바꾸기 기록이 생기기 전의 이 스크립트가 적던 꼬리표: DB 비밀번호 비밀의 db-rotate = 「예전 판-새 판」, 막는 중이면 뒤에 -close
old_mark() { local j; j="$(gcloud secrets describe "$SECRET_DB_PASS" --project="$PROJECT_ID" --format=json)" || return 1; jq -r '.labels["db-rotate"] // empty' <<<"$j"; }
# 하던 바꾸기를 기록 한 줄로 답한다. 없으면 빈 값, 읽지 못하거나 뜻을 모르면 실패.
# 기록이 없으면 예전 스크립트가 하다 멈춘 것인지 본다. 아래 말고는 처음부터 해도 된다: 웹이 지금 쓰는 판을 「예전 판」으로 끝까지 함께 두므로 잃는 것이 없다
# (새 판만 만들고 멈췄거나, DB 에 새 비밀번호만 들어간 상태. DB 에는 예전 것부터 다시 넣는다)
progress() {
  local r prev last job=""
  r="$(rotation_read "$1")" || return 1
  [ -z "$r" ] || { printf '%s' "$r"; return 0; }
  if [ "$1" = session ]; then
    prev="$(web_ver SESSION_SECRET_PREV)"
    [ -n "$prev" ] || return 0
    last="$(latest_ver "$SECRET_SESSION")" && [[ "$prev-$last" =~ ^[0-9]+-[0-9]+$ ]] || { echo "로그인 서명 키의 판을 읽지 못했습니다. 바뀐 것은 없습니다." >&2; return 1; }
    # 웹이 두 키를 쥐고 있다 = 메일 비밀번호를 다시 잠그는 중. 두 키가 같으면 새 키(마지막 판)로 뜨지 못한 채 다시 배포된 것이고, 그 서버가 새 키로 이미 다시 잠갔을 수 있다
    if [ "$prev" -lt "$RUN_S" ]; then printf '%s-%s-move' "$prev" "$RUN_S"
    elif [ "$prev" = "$RUN_S" ]; then [ "$last" -le "$RUN_S" ] || printf '%s-%s-move' "$RUN_S" "$last"
    else echo "웹이 함께 쥔 예전 로그인 서명 키(${prev}판)가 지금 키(${RUN_S}판)보다 새것입니다. 아무것도 바꾸지 않고 멈춥니다. 시스템 담당에게 이 화면을 보내 주세요." >&2; return 1; fi
    return 0
  fi
  r="$(tryread old_mark)" || { echo "DB 비밀번호 비밀의 꼬리표를 읽지 못했습니다. 바뀐 것은 없습니다." >&2; return 1; }
  if job_exists; then job="$(job_ver)" || return 1; fi
  if [ -z "$r" ]; then
    # 웹은 옮겼는데 가져오기가 예전 판에 남아 있다
    if [[ "$job" =~ ^[0-9]+$ ]] && [ "$job" -lt "$RUN_D" ]; then printf '%s-%s-move' "$job" "$RUN_D"; fi
  elif [[ "$r" =~ ^[0-9]+-[0-9]+-close$ ]]; then printf '%s' "$r"
  elif [[ "$r" =~ ^[0-9]+-[0-9]+$ ]]; then
    # 새 판을 쓰는 곳이 있으면 DB 에 이미 들어간 것이라 다시 넣지 않는다
    if [ "${r#*-}" = "$RUN_D" ] || [ "${r#*-}" = "$job" ]; then printf '%s-move' "$r"; else printf '%s-set' "$r"; fi
  else echo "DB 비밀번호 비밀의 꼬리표(db-rotate=$r)를 알 수 없습니다. 아무것도 바꾸지 않고 멈춥니다. 시스템 담당에게 이 화면을 보내 주세요." >&2; return 1; fi
}
REC=""
for K in session db; do
  R="$(progress "$K")" || exit 1
  if [ "$K" = "$WHAT" ]; then REC="$R"
  elif [ -n "$R" ]; then echo "앞서 하던 비밀 바꾸기($K)가 끝나지 않았습니다. 먼저 끝내세요: bash deploy/rotate-secret.sh $PROJECT_ID $K. 이번에 바뀐 것은 없습니다."; exit 1; fi
done

# 기록을 적는다: record <단계>  /  지운다: record_done
record() {
  STAGE="$1"
  local label="p8-${WHAT}=${OLD}-${NEW}-${STAGE}" verb
  verb=(create --image=us-docker.pkg.dev/cloudrun/container/job:latest --service-account="$WEB_SA" --labels="$label")
  if gexists gcloud run jobs describe "$ROTATE_JOB" --project="$PROJECT_ID" --region="$REGION"; then verb=(update --update-labels="$label"); fi
  locked gcloud run jobs "${verb[0]}" "$ROTATE_JOB" --project="$PROJECT_ID" --region="$REGION" --quiet "${verb[@]:1}" >/dev/null \
    || { echo "어디까지 했는지 적은 것을 확인하지 못해 멈춥니다. 같은 명령을 다시 돌리세요."; exit 1; }
}
# 지우는 명령이 실패로 나와도 답만 끊긴 것일 수 있어 다시 읽어 정한다: 지워졌는데 다시 돌리라고 하면 비밀을 한 번 더 바꾼다.
# 예전 꼬리표(db-rotate)를 먼저 지운다: 기록이 남아 있는 동안 멈춰야 다시 돌릴 때 이어진다
record_done() {
  local left again="다 바꿨지만 끝났다고 적지 못했습니다. 같은 명령을 다시 돌리면 이어서 끝냅니다."
  if [ "$WHAT" = db ]; then
    left="$(tryread old_mark)" || { echo "$again"; exit 1; }
    if [ -n "$left" ] && ! locked gcloud secrets update "$SECRET_DB_PASS" --project="$PROJECT_ID" --remove-labels=db-rotate >/dev/null; then
      left="$(tryread old_mark)" && [ -z "$left" ] || { echo "$again"; exit 1; }
    fi
  fi
  locked gcloud run jobs update "$ROTATE_JOB" --project="$PROJECT_ID" --region="$REGION" --quiet --remove-labels="p8-${WHAT}" >/dev/null && return 0
  left="$(rotation_read "$WHAT")" || { echo "비밀은 ${NEW}판으로 다 바꿨습니다. 끝났다고 적혔는지만 확인하지 못했습니다. 잠시 뒤 같은 명령을 다시 돌려, 「이어서 합니다」가 나오면 yes 를 적고, 「새로 만듭니다」가 나오면 이미 끝난 것이니 yes 를 적지 말고 그만두세요."; exit 1; }
  [ -z "$left" ] || { echo "$again"; exit 1; }
}
# 하던 것이 있으면 그 기록에서, 없으면 처음부터 시작해 OLD·NEW·STAGE 를 정하고 새 판까지 만든다
#   begin <비밀 이름> <지금 웹이 쓰는 판> <새 판을 만든 다음 단계> <안내>
begin() {
  local secret="$1" run="$2" next="$3" rec="$REC" now
  if [ -n "$rec" ]; then
    IFS=- read -r OLD NEW STAGE <<<"$rec"
    if [ "$run" != "$OLD" ] && { [ "$STAGE" = add ] || [ "$run" != "$NEW" ]; }; then
      echo "앞서 하던 바꾸기의 기록(${rec})과 지금 웹이 쓰는 ${run}판이 맞지 않습니다. 아무것도 바꾸지 않고 멈춥니다. 시스템 담당에게 이 화면을 보내 주세요."; exit 1
    fi
    echo "앞서 하던 바꾸기를 이어서 합니다(기록: ${rec})."
    confirm
    # 예전 스크립트가 하던 것이면 기록부터 옮겨 적는다: 여기서부터 멈춰도, 그사이 배포해도 이 기록을 따른다
    now="$(rotation_read "$WHAT")" || exit 1
    [ -n "$now" ] || record "$STAGE"
    drop_tags || { echo "시험 주소를 없앤 것을 확인하지 못해 멈춥니다. 같은 명령을 다시 돌리세요."; exit 1; }
  else
    echo "$4"
    confirm
    prepare
    OLD="$run"; NEW="$(latest_ver "$secret")"
    [[ "$NEW" =~ ^[0-9]+$ ]] || { echo "$secret 의 마지막 판을 읽지 못했습니다. 비밀은 바꾸지 않았습니다."; exit 1; }
    record add
  fi
  [ "$STAGE" = add ] || return 0
  # 만들기 전 마지막 판보다 새 판이 있으면 앞서 만들고 적지 못한 것이다(새 판은 이 스크립트만 만든다). 또 만들지 않고 그것을 쓴다
  now="$(latest_ver "$secret")"
  if ! [[ "$now" =~ ^[0-9]+$ ]] || [ "$now" -le "$NEW" ]; then now="$(openssl rand -base64 48 | tr -d '\n' | add_ver "$secret")" || now=""; fi
  [[ "$now" =~ ^[0-9]+$ ]] || { echo "새 판을 만든 것을 확인하지 못했습니다. 같은 명령을 다시 돌리세요. 이미 만들어졌으면 그것을 이어서 씁니다."; exit 1; }
  NEW="$now"
  record "$next"
}

case "$WHAT" in
pin)
  pin_now
  echo "끝."
  ;;
session)
  begin "$SECRET_SESSION" "$RUN_S" move "로그인 서명 키를 새로 만듭니다. 바꾸면 모든 직원이 다시 로그인해야 합니다."
  echo "1/3 새 키 ${NEW}판을 쓰고, 예전 키 ${OLD}판은 다시 잠그기용으로 함께 넣습니다."
  # SECRETS_CHECK 는 이어서 할 때도 서버를 새로 켜 다시 잠그게 하려는 값(쓰는 코드는 없음)
  web_update --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${NEW},SESSION_SECRET_PREV=${SECRET_SESSION}:${OLD}" --update-env-vars="SECRETS_CHECK=$(date +%s)" \
    || { echo "새 키로 다 바꾼 것을 확인하지 못했습니다. $(web_which SESSION_SECRET) 예전 키를 빼지 않고 멈춥니다. 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  echo "2/3 반려 메일 비밀번호를 새 키로 다시 잠갔는지 서버 기록에서 확인합니다(최대 3분)."
  secrets_ok || {
    echo "다시 잠갔다는 확인 글을 찾지 못했습니다. 예전 키를 빼지 않고 멈춥니다."
    echo "반려 메일이 나가는지는 확인하지 못했습니다. 시스템 설정 → 반려 메일의 시험 발송으로 확인하세요."
    echo "서버 로그의 [settings] 글을 보고, 「지금 열쇠로 풀리지 않음」이면 시스템 설정에서 메일 비밀번호를 다시 저장한 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  echo "3/3 예전 키를 뺍니다."
  web_update --remove-secrets=SESSION_SECRET_PREV --remove-env-vars=SECRETS_CHECK && secrets_ok \
    && [ "$(web_ver SESSION_SECRET)" = "$NEW" ] && [ -z "$(web_ver SESSION_SECRET_PREV)" ] && drop_tags \
    || { echo "예전 키를 뺀 것을 확인하지 못해 멈춥니다. 같은 명령을 다시 돌리면 두 키를 함께 넣고 다시 확인합니다(새 키를 또 만들지 않습니다)."; exit 1; }
  record_done
  echo "끝. 로그인 서명 키 ${NEW}판. 모든 직원이 다시 로그인합니다."
  ;;
db)
  set_pass() { local v; v="$(gcloud secrets versions access "$1" --secret="$SECRET_DB_PASS" --project="$PROJECT_ID")" && [ -n "$v" ] \
    && locked gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --project="$PROJECT_ID" --password="$v" --retain-password >/dev/null; }
  # 예전 것을 막기 바로 앞에 본다: 돌던 가져오기 회차는 예전 비밀번호를 쥐고 있으므로 끝날 때까지 기다리고(한 회차 최대 60분), 그 뒤 웹과 가져오기 설정을 다시 읽는다
  none_on_old() {
    local running="" job="$NEW"
    if job_exists; then
      for _ in $(seq 1 390); do
        running="$(running_execs)" || return 1
        [ -n "$running" ] || break
        sleep "$STEP_SEC"
      done
      [ -z "$running" ] || { echo "가져오기 회차가 끝나지 않았습니다."; return 1; }
      job="$(job_ver)" || return 1
    fi
    read_web && [ "$(web_ver DB_PASSWORD)" = "$NEW" ] && [ "$job" = "$NEW" ] || { echo "웹이나 자동 가져오기가 새 판을 쓰고 있지 않습니다."; return 1; }
  }
  begin "$SECRET_DB_PASS" "$RUN_D" set "DB 비밀번호를 새로 만듭니다. 옮기는 동안 예전 비밀번호도 함께 통해 저장은 끊기지 않습니다."
  if [ "$STAGE" = set ]; then
    echo "1/3 DB 에 새 비밀번호(${NEW}판)를 넣습니다(예전 것도 함께 통함)."
    # 앞서 새것이 들어갔는지 몰라도 되게 예전 것 → 새것 차례로 넣는다: 어느 상태에서 시작해도, 도중에 멈춰도 웹·가져오기가 쓰는 예전 것은 늘 통한다.
    # 새 판을 쓰기 시작한 뒤(move)에는 다시 넣지 않는다: 예전 것을 넣는 순간 쓰고 있는 새것이 밀려날 수 있다
    set_pass "$OLD" && set_pass "$NEW" || { echo "DB 에 새 비밀번호를 넣은 것을 확인하지 못했습니다(이미 들어갔을 수 있습니다). 웹과 자동 가져오기가 쓰는 예전 비밀번호는 그대로 통합니다. 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
    record move
  fi
  echo "2/3 웹과 자동 가져오기를 새 판으로 옮깁니다."
  # 앞서 웹까지 옮기고 멈췄으면 바꿀 것이 없어 새 버전이 생기지 않는다. 그때는 열리는지만 본다
  { if [ "$(web_ver DB_PASSWORD)" = "$NEW" ]; then web_opens; else web_update --update-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${NEW}"; fi; } \
    || { echo "웹을 새 비밀번호로 다 옮긴 것을 확인하지 못했습니다. $(web_which DB_PASSWORD) 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }
  if job_exists; then job_db_ver "$NEW" || { echo "자동 가져오기를 새 판으로 옮긴 것을 확인하지 못했습니다. $(job_which) 원인을 본 뒤 같은 명령을 다시 돌리세요."; exit 1; }; fi
  echo "3/3 돌던 가져오기 회차가 끝나기를 기다린 뒤 예전 비밀번호를 막습니다."
  record close
  none_on_old || { echo "예전 비밀번호를 막지 않고 멈춥니다. 같은 명령을 다시 돌리세요."; exit 1; }
  # 막을 것이 없어도 되는 명령이라 몇 번 다시 해도 된다
  locked gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --project="$PROJECT_ID" --discard-dual-password >/dev/null \
    || { echo "예전 비밀번호를 막은 것을 확인하지 못했습니다(이미 막혔을 수 있습니다). 웹과 자동 가져오기는 새 비밀번호를 씁니다. 같은 명령을 다시 돌리세요."; exit 1; }
  record_done
  echo "끝. DB 비밀번호 ${NEW}판."
  ;;
esac
