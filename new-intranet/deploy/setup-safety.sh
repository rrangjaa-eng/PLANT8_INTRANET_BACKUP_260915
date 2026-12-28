#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 안전장치를 켠다. 여러 번 돌려도 된다(이미 있는 것은 같은 값으로 맞춘다).
#   bash deploy/setup-safety.sh <PROJECT_ID> <경보 받을 메일> [메일 ...]
# 메일 주소는 저장소에 적지 않는다(저장소가 공개라서). 여기서 받아 GCP 알림 설정에만 넣는다.
#
#   1. 운영 DB 보호: 삭제 보호, 지워도 백업 남김, 자동 백업 보관 개수(config.env BACKUP_DAYS), 시각 지정 되살리기 7일
#   2. 웹 전용 계정: 웹이 프로젝트 기본 계정 대신 전용 계정으로 돌게 바꾸고, 로그인 화면이 뜨는지 확인한 뒤
#      기본 계정의 비밀 읽기·DB 접속 권한을 뗀다. 자동 배포 계정 권한도 맞춘다(deploy/setup-github-deploy.sh 를 다시 돌림)
#   3. 경보: 로그인 화면 확인(5분마다), 서버 오류 기록, 자동 가져오기 실패·경고, DB 멈춤 → 위 메일로. 정의는 deploy/alerts/*.json
# 무엇을 할지는 docs/operations.md 에 적었다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; shift
[ "$#" -ge 1 ] || { echo "경보 받을 메일 주소를 하나 이상 적어 주세요: bash deploy/setup-safety.sh <PROJECT_ID> <메일>"; exit 1; }
for m in "$@"; do [[ "$m" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "메일 주소 모양이 아닙니다: $m"; exit 1; }; done
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
HERE="$(cd "$(dirname "$0")" && pwd)"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null
gexists gcloud run services describe "$SERVICE" --region="$REGION" || { echo "웹 서비스($SERVICE)가 아직 없습니다. 먼저 setup-gcp.sh 로 설치하세요."; exit 1; }

step "1/5 API 켜기(감시·기록)"
gcloud services enable monitoring.googleapis.com logging.googleapis.com iam.googleapis.com >/dev/null

# DB 설정·계정·권한을 바꾸기 전부터 마지막 경보를 만들 때까지 운영 잠금을 쥔다(배포·비밀 바꾸기·되살리기와 겹치지 않게)
web_account_new
trap lock_drop EXIT
lock_take setup || exit 1

step "2/5 운영 DB 보호(삭제 보호·백업 ${BACKUP_DAYS}개 보관)"
db_protect >/dev/null
check_db_protection

step "3/5 웹 전용 계정으로 바꾸기"
web_account
# 가장 새 설정이 아니라 지금 직원 접속을 받는 버전이 쓰는 계정을 본다: 접속이 이전 버전에 묶여 있으면 둘이 다르고,
# 그때 기본 계정 권한을 떼면 직원이 쓰는 버전이 DB·비밀을 못 읽는다
serving_sa() { local j; j="$(serving_json)" && jq -r '.spec.serviceAccountName // empty' <<<"$j"; }
URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
NOW_SA="$(serving_sa)" || { echo "직원 접속을 받는 버전을 확인하지 못해 멈춥니다(기본 계정 권한은 떼지 않았습니다)."; exit 1; }
if [ "$NOW_SA" != "$WEB_SA" ]; then
  WEB="$(web_json)"
  [ "$(_serving_rev "$WEB")" = "$(jq -r '.status.latestCreatedRevisionName' <<<"$WEB")" ] || {
    echo "직원 접속이 가장 새 버전으로 가고 있지 않아(배포가 도중에 멈췄거나 이전 버전으로 되돌림) 웹 전용 계정으로 바꾸지 않고 멈춥니다. 기본 계정 권한은 떼지 않았습니다."
    echo "GitHub Actions 「Run workflow」로 배포해 접속이 새 버전으로 넘어간 뒤 이 명령을 다시 돌리세요."; exit 1; }
  # 같은 이미지·설정 그대로 실행 계정만 바꾼 새 버전을 띄운다. 그 버전이 정말 접속을 받고 로그인 화면이 떠야 한다. 아니면 앞 계정으로 되돌리고 멈춘다
  locked gcloud run services update "$SERVICE" --region="$REGION" --service-account="$WEB_SA" --quiet >/dev/null
  if [ "$(serving_sa)" != "$WEB_SA" ] || ! curl -fsS --retry 5 --retry-delay 5 --retry-all-errors --max-time 30 "$URL/login" | grep -q "로그인 하기"; then
    echo "웹 전용 계정으로 바꾼 뒤 로그인 화면이 뜨지 않아 되돌립니다(기본 계정 권한은 떼지 않았습니다)."
    locked gcloud run services update "$SERVICE" --region="$REGION" --service-account="${NOW_SA:-$(run_default_sa)}" --quiet >/dev/null
    exit 1
  fi
  # 새 버전을 만들었으니 함께 도는 것도 다시 맞춘다. 못 맞추면 까닭을 적고, 다음 정해진 배포가 맞춘다
  follow_web || true
fi
echo "웹이 웹 전용 계정으로 돕니다: $URL"

step "4/5 기본 계정 권한 떼기·자동 배포 계정 맞추기"
# 자동 배포 계정부터 맞춘다(DB 설정 읽기·웹 계정 쓰기). 아래 기본 계정 점검에서 멈춰도 다음 자동 배포는 돌 수 있게
if gexists gcloud iam service-accounts describe "$DEPLOY_SA"; then
  LOCK_ID="$LOCK_ID" bash "$HERE/setup-github-deploy.sh" "$PROJECT_ID"
else
  echo "자동 배포 계정이 없어 건너뜁니다."
fi
RUN_SA="$(run_default_sa)"
roles_of_run_sa() {
  # 결과를 먼저 변수에 받는다(pipefail에서 grep -q가 일찍 끝나며 앞 명령이 실패로 잡히는 것 방지)
  local all
  all="$(gcloud projects get-iam-policy "$PROJECT_ID" --flatten="bindings[].members" --filter="bindings.members=serviceAccount:$RUN_SA" --format="value(bindings.role)")" || return 1
  printf '%s\n' "$all"
}
no_roles() { echo "기본 계정($RUN_SA)의 권한 목록을 읽지 못해 비밀·DB 권한을 뗐는지 확인하지 못했습니다. 프로젝트 소유자 계정으로 다시 실행하세요."; exit 1; }
NOW_ROLES="$(roles_of_run_sa)" || no_roles
for ROLE in roles/secretmanager.secretAccessor roles/cloudsql.client; do
  if printf '%s\n' "$NOW_ROLES" | grep -qx "$ROLE"; then
    gcloud projects remove-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$RUN_SA" --role="$ROLE" --all >/dev/null
  fi
done
LEFT="$(roles_of_run_sa)" || no_roles
LEFT="$(grep -E 'secretmanager|cloudsql|roles/editor|roles/owner' <<<"$LEFT" || true)"
if [ -n "$LEFT" ]; then
  # 웹은 이제 이 계정으로 돌지 않고 자동 배포 계정도 이 계정을 쓸 수 없다. 남은 넓은 권한은 손 배포 빌드에만 닿는다 → 멈추지 않고 알린다
  echo "참고: 프로젝트 기본 계정($RUN_SA)에 넓은 권한이 남아 있습니다: $(echo $LEFT)"
  echo "  웹·자동 배포는 이 계정을 쓰지 않아 당장 문제는 없습니다. 떼려면 콘솔 → IAM 및 관리자 → IAM 에서 이 계정 줄의 연필 → 해당 역할 삭제."
else
  echo "기본 계정에 비밀·DB 권한 없음 확인"
fi

# 경보까지 잠금을 쥔 채 만든다: 가져오기 작업이 있는지 본 뒤 stop-sync.sh 가 작업과 경보를 지우거나, 이 스크립트 둘이 같은 경보를 두 번 만들지 않게
step "5/5 경보"
TOKEN="$(gcloud auth print-access-token)"
API="https://monitoring.googleapis.com/v3/projects/${PROJECT_ID}"
api() { curl -fsS -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" "$@"; }
CHANNELS=()
EXISTING="$(api "$API/notificationChannels")"
for m in "$@"; do
  name="$(jq -r --arg m "$m" '[.notificationChannels[]? | select(.type == "email" and .labels.email_address == $m) | .name][0] // empty' <<<"$EXISTING")"
  if [ -z "$name" ]; then
    name="$(api -X POST "$API/notificationChannels" -d "$(jq -n --arg m "$m" '{type:"email", displayName:("인트라넷 경보 " + $m), labels:{email_address:$m}}')" | jq -r .name)"
  fi
  CHANNELS+=("$name")
done
CH_JSON="$(printf '%s\n' "${CHANNELS[@]}" | jq -R . | jq -s .)"
HOST="${URL#https://}"
CHECK="$(gcloud monitoring uptime list-configs --format=json | jq -r --arg h "$HOST" '[.[] | select(.monitoredResource.labels.host == $h and .httpCheck.path == "/login") | .name][0] // empty')"
if [ -z "$CHECK" ]; then
  gcloud monitoring uptime create "인트라넷 로그인 화면" --resource-type=uptime-url --resource-labels="host=${HOST},project_id=${PROJECT_ID}" \
    --protocol=https --path=/login --period=5 --timeout=30 --matcher-content="로그인 하기" --matcher-type=contains-string >/dev/null
  CHECK="$(gcloud monitoring uptime list-configs --format=json | jq -r --arg h "$HOST" '[.[] | select(.monitoredResource.labels.host == $h and .httpCheck.path == "/login") | .name][0] // empty')"
fi
[ -n "$CHECK" ] || { echo "로그인 화면 확인을 만들지 못했습니다."; exit 1; }
POLICIES="$(gcloud monitoring policies list --format=json)"
# 가져오기 작업이 없으면(전환 한 달 뒤 deploy/stop-sync.sh 로 지움) 그 작업을 보는 경보는 만들지 않는다(「멈춤」 경보가 늘 울린다)
HAS_JOB=0
gexists gcloud run jobs describe "$JOB" --region="$REGION" && HAS_JOB=1
for f in "$HERE"/alerts/*.json; do
  if [ "$HAS_JOB" = 0 ] && grep -q "__JOB__" "$f"; then echo "  건너뜀(가져오기 작업 없음): $(jq -r .displayName "$f")"; continue; fi
  body="$(sed -e "s|__PROJECT_ID__|${PROJECT_ID}|g" -e "s|__INSTANCE__|${INSTANCE}|g" -e "s|__SERVICE__|${SERVICE}|g" \
    -e "s|__UPLOAD_SVC__|${UPLOAD_SVC}|g" -e "s|__JOB__|${JOB}|g" -e "s|__CHECK_ID__|${CHECK##*/}|g" "$f" \
    | jq --argjson ch "$CH_JSON" '.notificationChannels = $ch')"
  title="$(jq -r .displayName <<<"$body")"
  tmp="$(mktemp)"; printf '%s' "$body" > "$tmp"
  old="$(jq -r --arg t "$title" '[.[] | select(.displayName == $t) | .name][0] // empty' <<<"$POLICIES")"
  if [ -n "$old" ]; then locked gcloud monitoring policies update "$old" --policy-from-file="$tmp" >/dev/null; echo "  고침: $title"
  else locked gcloud monitoring policies create --policy-from-file="$tmp" >/dev/null; echo "  만듦: $title"; fi
  rm -f "$tmp"
done
echo
echo "완료. 경보는 $* 로 갑니다."
echo "경보가 오면 할 일: new-intranet/docs/operations.md"
