#!/usr/bin/env bash
# Cloud Shell에서 실행: 새 버전에 문제가 있을 때 직원 접속을 이전 버전으로 되돌린다. 언제 되돌리면 안 되는지는 docs/operations.md 「이전 버전으로 되돌리기」.
#   bash deploy/rollback.sh <PROJECT_ID>                 최근 버전 목록(지금 직원 접속을 받는 버전 표시). 아무것도 바꾸지 않는다
#   bash deploy/rollback.sh <PROJECT_ID> <버전 이름>     그 버전으로 되돌린다
# Cloud Run 은 이전 버전을 지우지 않고 두므로 접속만 옮긴다. 자동 가져오기 작업과 예전 서버 덤프 받는 곳도 그 버전으로 함께 맞춘다. DB 자료와 표는 되돌아가지 않는다.
# 되돌린 때를 적어 두어, 그 전에 합쳐진 코드는 기다리던 배포나 정해진 배포가 저절로 다시 올리지 않는다(common.sh deploy_skip).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; TO="${2:-}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
gcloud config set project "$PROJECT_ID" >/dev/null

if [ -z "$TO" ]; then
  WEB="$(web_json)" && [ -n "$WEB" ] || { echo "운영 웹을 읽지 못했습니다."; exit 1; }
  NOW="$(_serving_rev "$WEB")" || NOW=""
  echo "만든 때(한국)      커밋     버전 이름"
  gcloud run revisions list --service="$SERVICE" --project="$PROJECT_ID" --region="$REGION" --sort-by="~metadata.creationTimestamp" --limit=10 --format=json \
    | jq -r --arg now "$NOW" '.[] | [(.metadata.creationTimestamp | sub("\\.[0-9]+"; "") | fromdate + 32400 | strftime("%Y-%m-%d %H:%M")),
        (([.spec.containers[0].env[]? | select(.name == "APP_COMMIT") | .value][0] // "모름") | .[0:7]), .metadata.name,
        (if .metadata.name == $now then "← 지금 직원 접속" elif ([.status.conditions[]? | select(.type == "Ready") | .status][0]) == "False" then "(뜨지 못한 버전)" else "" end)] | join("  ")'
  echo
  echo "되돌리기: bash deploy/rollback.sh $PROJECT_ID <버전 이름>   (「지금 직원 접속」보다 아래에 있는 것이 그 전 버전)"
  exit 0
fi

echo "직원 접속을 $TO 버전으로 되돌립니다. 자료와 표는 그대로입니다. 되돌리려면 되돌리기 라고 적고 Enter:"
read -r OK; [ "$OK" = "되돌리기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
trap lock_drop EXIT
lock_take rollback || exit 1
NOTHING="아무것도 바꾸지 않았습니다."
NOW="$(serving_json)" && [ -n "$NOW" ] || { echo "지금 직원 접속을 받는 버전을 확인하지 못했습니다. $NOTHING"; exit 1; }
NEXT="$(gcloud run revisions describe "$TO" --project="$PROJECT_ID" --region="$REGION" --format=json)" || { echo "그런 버전을 읽지 못했습니다: $TO. $NOTHING"; exit 1; }
[ "$(jq -r '.metadata.labels["serving.knative.dev/service"] // empty' <<<"$NEXT")" = "$SERVICE" ] || { echo "$TO 는 웹($SERVICE)의 버전이 아닙니다. $NOTHING"; exit 1; }
[ "$(jq -r .metadata.name <<<"$NOW")" != "$TO" ] || { echo "이미 $TO 가 직원 접속을 받고 있습니다. $NOTHING"; exit 1; }
[ "$(jq -r '[.status.conditions[]? | select(.type == "Ready") | .status][0] // empty' <<<"$NEXT")" != False ] || { echo "$TO 는 뜨지 못한 버전입니다. 다른 버전을 고르세요. $NOTHING"; exit 1; }
# 비밀이나 실행 계정을 바꾸기 전의 버전은 막힌 비밀번호·권한 없는 계정으로 떠 화면이 열리지 않는다. latest 로 적힌 것은 켜질 때 지금 판을 읽는다
ver() { jq -r --arg n "$2" '[.spec.containers[].env[]? | select(.name == $n) | .valueFrom.secretKeyRef.key // empty][0] // empty' <<<"$1"; }
for n in SESSION_SECRET DB_PASSWORD; do
  a="$(ver "$NOW" "$n")"; b="$(ver "$NEXT" "$n")"
  [ "$b" = latest ] || [ "$a" = "$b" ] || { echo "$TO 는 비밀($n)을 바꾸기 전의 버전이라 되돌리면 화면이 열리지 않거나 모두 로그아웃됩니다. 고친 코드를 합쳐 배포하세요. $NOTHING"; exit 1; }
done
[ "$(jq -r '.spec.serviceAccountName // empty' <<<"$NEXT")" = "$(jq -r '.spec.serviceAccountName // empty' <<<"$NOW")" ] \
  || { echo "$TO 는 다른 실행 계정을 쓰던 버전이라 DB·비밀을 읽지 못할 수 있습니다. 고친 코드를 합쳐 배포하세요. $NOTHING"; exit 1; }

# 옮기기 전에 적는다: 옮긴 뒤 적다가 실패하면 자동 배포가 문제 버전을 다시 올릴 수 있다
rollback_note "$(date +%s)" || { echo "되돌린 때를 적지 못해 멈춥니다. 직원 접속은 그대로입니다."; exit 1; }
tryread locked gcloud run services update-traffic "$SERVICE" --project="$PROJECT_ID" --region="$REGION" --to-revisions="${TO}=100" --quiet >/dev/null \
  && [ "$(serving_json | jq -r .metadata.name)" = "$TO" ] \
  || { echo "직원 접속을 옮겼는지 확인하지 못했습니다. bash deploy/rollback.sh $PROJECT_ID 로 지금 버전을 보고, 그대로면 같은 명령을 다시 돌리세요."; exit 1; }
echo "직원 접속을 $TO 로 되돌렸습니다."
follow_web || { echo "직원 접속은 되돌렸습니다. 위 안내대로 나머지만 맞추면 됩니다."; exit 1; }
echo
echo "끝. 지금까지 합친 코드는 저절로 다시 올라가지 않습니다. 문제를 고친 코드를 main 에 합치면 자동 배포가 다시 최신으로 넘깁니다."
echo "문제를 고치기 전에 다른 것을 합치면 문제 코드도 함께 올라갑니다. 그대로 다시 올리려면 GitHub Actions 「Run workflow」."
