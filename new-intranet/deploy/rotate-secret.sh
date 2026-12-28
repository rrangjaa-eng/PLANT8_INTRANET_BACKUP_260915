#!/usr/bin/env bash
# Google Cloud Shell에서 실행: 비밀 판(버전) 고정·바꾸기. 비밀이 새어 나갔다고 의심될 때만, 밤 시간에.
#
#   bash deploy/rotate-secret.sh <PROJECT_ID> pin       # 지금 최신 판 번호로 웹·가져오기를 고정만 한다(값은 그대로)
#   bash deploy/rotate-secret.sh <PROJECT_ID> session   # 로그인 서명 키를 새로: 모두 다시 로그인한다. 반려 메일 비밀번호는 그대로 읽힌다
#   bash deploy/rotate-secret.sh <PROJECT_ID> db        # DB 비밀번호를 새로: 바꾸는 1~2분 동안 저장이 실패할 수 있다
#
# 왜 판을 고정하나: 「:latest」로 두면 서버 한 대가 켜질 때마다 그때 최신 판을 읽어, 새 판을 넣은 뒤엔 서버마다 다른 값을 쓸 수 있다.
# 배포(deploy/common.sh secret_ver)는 운영 웹이 지금 쓰는 판을 이어 쓰고, 판을 바꾸는 일은 이 스크립트 한 곳에서만 한다.
#
# 로그인 서명 키는 반려 메일 비밀번호(시스템 설정에 저장된 값)를 잠그는 데도 쓴다(src/lib/secretBox.ts).
# 새 키로 바꾸는 동안 예전 키를 SESSION_SECRET_PREV 로 함께 넣어 두면, 서버가 켤 때 예전 키로 잠긴 값을 새 키로 다시 잠근다
# (src/lib/settings.ts sealStoredSecrets). 그 뒤 예전 키를 뺀다. 다시 잠그다 실패하면 예전 키를 빼지 않고 멈춘다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; WHAT="${2:?pin | session | db}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
gcloud config set project "$PROJECT_ID" >/dev/null

latest_ver() { gcloud secrets versions describe latest --secret="$1" --project="$PROJECT_ID" --format='value(name)' | sed 's#.*/##'; }
add_ver() { gcloud secrets versions add "$1" --project="$PROJECT_ID" --data-file=- --format='value(name)' | sed 's#.*/##'; }
job_exists() { gexists gcloud run jobs describe "$JOB" --project="$PROJECT_ID" --region="$REGION"; }
web_update() { gcloud run services update "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --quiet "$@" >/dev/null; }
job_db_ver() { gcloud run jobs update "$JOB" --project="$PROJECT_ID" --region="$REGION" --quiet --update-secrets="DB_PASSWORD=${SECRET_DB_PASS}:$1" >/dev/null; }
# 새 판이 뜬 뒤 로그인 화면이 열리는지(서버가 켤 때 표 맞추기·비밀 다시 잠그기를 마친 뒤에야 화면을 내준다)
login_ok() {
  local url; url="$(gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --format='value(status.url)')"
  curl -fsS --retry 5 --retry-delay 5 --retry-all-errors --max-time 60 -o /dev/null "$url/login"
}

gexists gcloud run services describe "$SERVICE" --project="$PROJECT_ID" --region="$REGION" \
  || { echo "운영 웹($SERVICE)이 없습니다. 먼저 배포하세요. 바뀐 것은 없습니다."; exit 1; }

case "$WHAT" in
pin)
  S="$(latest_ver "$SECRET_SESSION")"; D="$(latest_ver "$SECRET_DB_PASS")"
  echo "로그인 서명 키 ${S}판, DB 비밀번호 ${D}판으로 고정합니다(값은 그대로)."
  web_update --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${S},DB_PASSWORD=${SECRET_DB_PASS}:${D}"
  if job_exists; then job_db_ver "$D"; fi
  login_ok && echo "끝. 로그인 화면이 열립니다."
  ;;
session)
  OLD="$(secret_ver SESSION_SECRET "$SECRET_SESSION")"
  [ "$OLD" != latest ] || OLD="$(latest_ver "$SECRET_SESSION")"
  echo "로그인 서명 키를 새로 만듭니다. 바꾸면 모든 직원이 다시 로그인해야 합니다."
  read -r -p "계속하려면 yes 를 적고 Enter: " OK
  [ "$OK" = "yes" ] || { echo "그만둡니다. 바뀐 것은 없습니다."; exit 1; }
  NEW="$(openssl rand -base64 48 | tr -d '\n' | add_ver "$SECRET_SESSION")"
  echo "1/3 새 키 ${NEW}판을 쓰고, 예전 키 ${OLD}판은 다시 잠그기용으로 함께 넣습니다."
  SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  web_update --update-secrets="SESSION_SECRET=${SECRET_SESSION}:${NEW},SESSION_SECRET_PREV=${SECRET_SESSION}:${OLD}"
  login_ok || { echo "새 판에서 로그인 화면이 열리지 않습니다. 예전 키를 빼지 않고 멈춥니다(반려 메일 비밀번호는 그대로 읽힘)."; exit 1; }
  echo "2/3 반려 메일 비밀번호를 새 키로 다시 잠갔는지 봅니다."
  sleep 20
  FAIL="$(gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=${SERVICE} AND severity>=ERROR AND jsonPayload.message:\"[settings]\" AND timestamp>=\"${SINCE}\"" \
    --project="$PROJECT_ID" --limit=1 --format='value(jsonPayload.message)')"
  [ -z "$FAIL" ] || { echo "다시 잠그기에 실패했습니다: $FAIL"; echo "예전 키를 빼지 않고 멈춥니다. 개발 담당과 함께 원인을 본 뒤 이 스크립트를 다시 돌리세요."; exit 1; }
  echo "3/3 예전 키를 뺍니다."
  web_update --remove-secrets=SESSION_SECRET_PREV
  login_ok && echo "끝. 로그인 서명 키 ${NEW}판. 모든 직원이 다시 로그인합니다."
  ;;
db)
  echo "DB 비밀번호를 새로 만듭니다. 바꾸는 1~2분 동안 저장·가져오기가 실패할 수 있습니다(밤 시간에)."
  read -r -p "계속하려면 yes 를 적고 Enter: " OK
  [ "$OK" = "yes" ] || { echo "그만둡니다. 바뀐 것은 없습니다."; exit 1; }
  PASS="$(openssl rand -base64 24 | tr -d '\n')"
  NEW="$(printf '%s' "$PASS" | add_ver "$SECRET_DB_PASS")"
  echo "1/2 DB 사용자 비밀번호를 바꿉니다(새 판 ${NEW})."
  gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --project="$PROJECT_ID" --password="$PASS" >/dev/null
  echo "2/2 웹과 자동 가져오기를 새 판으로 옮깁니다."
  web_update --update-secrets="DB_PASSWORD=${SECRET_DB_PASS}:${NEW}"
  if job_exists; then job_db_ver "$NEW"; fi
  login_ok && echo "끝. DB 비밀번호 ${NEW}판."
  ;;
*) echo "pin, session, db 가운데 하나를 적어 주세요."; exit 1 ;;
esac
