#!/usr/bin/env bash
# Cloud Shell에서 한 번만 실행: GitHub에 합쳐지면 운영에 자동 배포되도록 GitHub Actions가 쓸 권한을 만든다.
# 키 파일을 만들지 않는다(Workload Identity Federation). GitHub 쪽에 넣을 값·비밀도 없다.
#   bash deploy/setup-github-deploy.sh <PROJECT_ID>
# 여러 번 돌려도 된다. 배포 브랜치를 바꾸면 BRANCH=새브랜치 를 앞에 붙여 다시 돌리고 워크플로 파일의 브랜치도 바꾼다.
# 끄기: GitHub 저장소 > Actions > "새 인트라넷 검사·운영 배포" > 오른쪽 위 … > Disable workflow
# 권한까지 없애기: gcloud iam service-accounts delete <deploy/config.env 의 DEPLOY_SA_NAME>@<PROJECT_ID>.iam.gserviceaccount.com
#
# 만드는 것
#   - 배포 전용 계정(config.env DEPLOY_SA_NAME): Cloud Run 올리기·이미지 올리기·DB 설정 보기. 자료·권한 변경은 불가.
#     웹을 웹 전용 계정으로 띄울 수 있으므로 그 계정이 읽는 비밀 둘(DB 비밀번호·로그인 서명 키)까지는 간접으로 닿는다(업로드 열쇠 등 나머지는 못 읽음)
#   - GitHub 신원 확인(pool github / provider intranet-repo): 이 저장소의 배포 브랜치에서 돈 작업만 위 계정을 쓸 수 있다
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
BRANCH="${BRANCH:-main}"   # 저장소 기본 브랜치. 그래야 Actions의 「Run workflow」가 보인다
# 저장소는 이름이 아니라 번호로 묶는다(이름을 바꾸거나 같은 이름으로 다시 만들어도 다른 저장소가 권한을 얻지 못한다)
REPO_ID=1371057106   # config.env CODE_REPO 저장소의 번호(이름이 바뀌어도 그대로라 이름 대신 씀)
# 계정·신원 확인 이름은 deploy/config.env 한 곳. 워크플로 로그인 단계도 같은 값을 읽는다
POOL="$WIF_POOL"; PROVIDER="$WIF_PROVIDER"
SA_NAME="$DEPLOY_SA_NAME"; SA="$DEPLOY_SA"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORKFLOW_PATH=.github/workflows/deploy-intranet.yml
step() { echo; echo "■ $*"; }

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

step "1/5 API 켜기"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  artifactregistry.googleapis.com run.googleapis.com >/dev/null

step "2/5 이미지 보관소 확인(${AR_REPO})"
gexists gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" \
  || gcloud artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION" \
       --description="Cloud Run 배포 이미지" >/dev/null

step "3/5 배포 전용 계정과 권한"
gexists gcloud iam service-accounts describe "$SA" \
  || gcloud iam service-accounts create "$SA_NAME" --display-name="GitHub 자동 배포(새 인트라넷)" >/dev/null
retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role=roles/run.developer --condition=None >/dev/null
retry gcloud artifacts repositories add-iam-policy-binding "$AR_REPO" --location="$REGION" \
  --member="serviceAccount:$SA" --role=roles/artifactregistry.writer >/dev/null
# 배포 전에 운영 DB 보호 설정을 확인한다(deploy/common.sh check_db_protection). 설정을 읽기만 하고 자료는 못 본다
retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role=roles/cloudsql.viewer --condition=None >/dev/null
# 서비스와 가져오기 작업이 "실행될 때 쓰는 계정"을 지정해 올릴 수 있게 한다. 웹은 웹 전용 계정
gexists gcloud iam service-accounts describe "$WEB_SA" \
  || { echo "웹 전용 계정이 아직 없습니다. 먼저 bash deploy/setup-safety.sh $PROJECT_ID <경보 받을 메일> 을 실행하세요."; exit 1; }
retry gcloud iam service-accounts add-iam-policy-binding "$WEB_SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
# 예전에는 웹이 프로젝트 기본 계정으로 돌아 그 계정을 쓸 수 있게 했다. 기본 계정은 프로젝트의 모든 비밀을 읽을 수 있어 뗀다
gcloud iam service-accounts remove-iam-policy-binding "$(run_default_sa)" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null 2>&1 || true
# 원래 없던 것도 위 명령은 실패로 끝난다. 떼졌는지는 남은 권한을 보고 안다
LEFT_USE="$(gcloud iam service-accounts get-iam-policy "$(run_default_sa)" --format=json)" \
  || { echo "프로젝트 기본 계정의 권한을 읽지 못해 자동 배포 계정이 그 계정을 쓸 수 없는지 확인하지 못했습니다. 프로젝트 소유자 계정으로 다시 실행하세요."; exit 1; }
if jq -e --arg m "serviceAccount:$SA" 'any(.bindings[]?; .role == "roles/iam.serviceAccountUser" and any(.members[]?; . == $m))' <<<"$LEFT_USE" >/dev/null; then
  echo "자동 배포 계정이 프로젝트 기본 계정을 쓸 권한을 떼지 못했습니다. 프로젝트 소유자 계정으로 다시 실행하세요."; exit 1
fi
if gexists gcloud iam service-accounts describe "$JOB_SA"; then
  retry gcloud iam service-accounts add-iam-policy-binding "$JOB_SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
else
  echo "  자동 가져오기 작업 계정이 없어 그 권한은 건너뜁니다(작업 갱신도 자동 배포에서 건너뜀)."
fi
# 예전 서버 덤프 받는 곳(sync-upload)도 자동 배포가 같은 이미지로 갱신한다. 그 서비스는 받는 곳 계정(sync/ 쓰기만)으로 돈다
if gexists gcloud iam service-accounts describe "$EC2_SA"; then
  retry gcloud iam service-accounts add-iam-policy-binding "$EC2_SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
else
  echo "  받는 곳 계정이 없어 그 권한은 건너뜁니다(받는 곳 갱신도 자동 배포에서 건너뜀)."
fi

step "4/5 GitHub 신원 확인(이 저장소의 ${BRANCH} 브랜치만 허용)"
gexists gcloud iam workload-identity-pools describe "$POOL" --location=global \
  || gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions" >/dev/null
PROVIDER_ARGS=(--location=global --workload-identity-pool="$POOL"
  --issuer-uri="https://token.actions.githubusercontent.com"
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref"
  --attribute-condition="assertion.repository_id == '${REPO_ID}' && assertion.ref == 'refs/heads/${BRANCH}'")
if gexists gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL"; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" "${PROVIDER_ARGS[@]}" >/dev/null
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" "${PROVIDER_ARGS[@]}" --display-name="인트라넷 저장소" >/dev/null \
    || { echo "GitHub 신원 확인을 만들지 못했습니다. 위 오류 문구를 그대로 알려 주세요(조직 정책이 막고 있을 수 있습니다)."; exit 1; }
fi
retry gcloud iam service-accounts add-iam-policy-binding "$SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository_id/${REPO_ID}" >/dev/null

step "5/5 GitHub가 읽을 배포 설정·워크플로와 맞는지 확인(프로젝트 번호 ${PROJECT_NUMBER})"
# GitHub Actions는 저장소의 deploy/config.env 에서 프로젝트 값을 읽고, 워크플로 파일에는 배포 브랜치만 있다.
# Cloud Shell은 new-intranet 폴더만 받아 둔 경우가 많아(sparse) 파일을 폴더가 아니라 git에서 읽는다
OK=1
TMP_WF="$(mktemp)"; TMP_CFG="$(mktemp)"
if git -C "$HERE" show "HEAD:new-intranet/deploy/config.env" > "$TMP_CFG" 2>/dev/null && [ -s "$TMP_CFG" ]; then
  grep -qx "PROJECT_ID=${PROJECT_ID}" "$TMP_CFG" || { OK=0; echo "  deploy/config.env의 PROJECT_ID가 ${PROJECT_ID} 가 아닙니다."; }
  grep -qx "PROJECT_NUMBER=${PROJECT_NUMBER}" "$TMP_CFG" || { OK=0; echo "  deploy/config.env의 PROJECT_NUMBER가 ${PROJECT_NUMBER} 가 아닙니다."; }
else
  OK=0; echo "  배포 설정 파일을 읽지 못했습니다: new-intranet/deploy/config.env"
fi
if git -C "$HERE" show "HEAD:${WORKFLOW_PATH}" > "$TMP_WF" 2>/dev/null && [ -s "$TMP_WF" ]; then
  grep -q "branches: \[${BRANCH}\]" "$TMP_WF" || { OK=0; echo "  워크플로의 배포 브랜치가 ${BRANCH} 가 아닙니다."; }
else
  OK=0; echo "  워크플로 파일을 읽지 못했습니다: ${WORKFLOW_PATH}"
fi
rm -f "$TMP_WF" "$TMP_CFG"
echo
if [ "$OK" = 1 ]; then
  echo "완료: 이제 ${BRANCH} 에 합쳐지면 GitHub가 검사 후 운영에 배포합니다."
  echo "진행 상황은 GitHub 저장소의 Actions 탭에서 봅니다."
else
  echo "권한은 만들었지만 위 값이 저장소 파일(new-intranet/deploy/config.env, .github/workflows/deploy-intranet.yml)과 다릅니다. 파일의 값을 맞춘 뒤 합치세요."
  exit 1
fi
