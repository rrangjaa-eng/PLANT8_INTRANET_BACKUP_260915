#!/usr/bin/env bash
# Cloud Shell에서 한 번 실행: 페이먼트 첨부 파일(PDF·사진)을 둘 전용 버킷을 만들고 권한을 준다. 묻는 것 없이 끝난다.
#   bash deploy/setup-files.sh <PROJECT_ID>
# 여러 번 돌려도 된다(이미 있으면 같은 값으로 맞춘다. 올려 둔 파일은 그대로다).
#
#   1. 버킷: 인터넷 공개 차단, 지운 파일을 되살릴 수 있는 기간, 오래된 파일 자동 삭제. 이름·날수는 deploy/config.env FILE_*
#   2. 권한: 웹 전용 계정은 이 버킷의 파일만 읽기·쓰기·지우기, 자동 배포 계정은 버킷 설정 보기만(파일 내용은 못 봄)
# 무엇이 언제 지워지는지·되살리는 법은 docs/operations.md 「첨부 파일 보관」.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
step() { echo; echo "■ $*"; }
# 어디서 멈추든 할 일을 한국어로 알린다
failed() {
  echo
  echo "끝까지 하지 못하고 멈췄습니다. 운영 중인 인트라넷은 그대로입니다."
  echo "  1) 1~2분 뒤 같은 명령을 한 번 더 돌리세요: bash deploy/setup-files.sh $PROJECT_ID"
  echo "  2) 또 멈추면 이 창의 글자를 모두 복사해 개발 담당(Claude 포함)에게 보내세요."
}
trap '[ $? = 0 ] || failed' EXIT
gcloud config set project "$PROJECT_ID" >/dev/null

step "1/3 웹 전용 계정 확인"
gexists gcloud iam service-accounts describe "$WEB_SA" --project="$PROJECT_ID" \
  || { echo "웹 전용 계정이 아직 없습니다. 먼저 bash deploy/setup-safety.sh $PROJECT_ID <경보 받을 메일> 을 실행하세요."; exit 1; }
echo "있음"

step "2/3 첨부 파일 버킷 만들기·설정·권한($FILE_BUCKET)"
gcloud services enable storage.googleapis.com --project="$PROJECT_ID" >/dev/null
file_bucket_protect

step "3/3 확인"
check_file_bucket
POLICY="$(gcloud storage buckets get-iam-policy "gs://$FILE_BUCKET" --format=json)"
has_role() { jq -e --arg m "serviceAccount:$1" --arg r "$2" 'any(.bindings[]?; .role == $r and any(.members[]; . == $m))' <<<"$POLICY" >/dev/null; }
has_role "$WEB_SA" roles/storage.objectUser || { echo "웹 전용 계정에 파일 권한이 들어가지 않았습니다."; exit 1; }
echo "웹 전용 계정: 이 버킷의 파일 읽기·쓰기·지우기 가능"
if has_role "$DEPLOY_SA" roles/storage.legacyBucketReader; then
  echo "자동 배포 계정: 버킷 설정 보기만 가능(파일 내용은 못 봄)"
else
  echo "자동 배포 계정이 아직 없어 권한을 건너뛰었습니다. bash deploy/setup-github-deploy.sh $PROJECT_ID 를 돌리면 함께 들어갑니다."
fi
echo
echo "완료: 첨부 파일을 둘 준비가 끝났습니다. 이제 새 버전을 배포해도 됩니다."
echo "배포가 「첨부 파일 버킷 확인」에서 멈춰 있었다면: GitHub 저장소 > Actions > 「새 인트라넷 검사·운영 배포」 > Run workflow > main"
