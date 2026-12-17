#!/usr/bin/env bash
# Cloud Shell에서 한 번만 실행: GitHub에 합쳐지면 운영에 자동 배포되도록 GitHub Actions가 쓸 권한을 만든다.
# 키 파일을 만들지 않는다(Workload Identity Federation). GitHub 쪽에 넣을 값·비밀도 없다.
#   bash deploy/setup-github-deploy.sh <PROJECT_ID>
# 여러 번 돌려도 된다. 배포 브랜치를 바꾸면 BRANCH=새브랜치 를 앞에 붙여 다시 돌리고 워크플로 파일의 브랜치도 바꾼다.
# 끄기: GitHub 저장소 > Actions > "새 인트라넷 검사·운영 배포" > 오른쪽 위 … > Disable workflow
# 권한까지 없애기: gcloud iam service-accounts delete <deploy/config.env 의 DEPLOY_SA_NAME>@<PROJECT_ID>.iam.gserviceaccount.com
#
# 만드는 것
#   - 배포 전용 계정 intranet-github-deploy: Cloud Run 올리기·이미지 올리기만 가능(DB·비밀 값·권한 변경 불가)
#   - GitHub 신원 확인(pool github / provider intranet-repo): 이 저장소의 배포 브랜치에서 돈 작업만 위 계정을 쓸 수 있다
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
BRANCH="${BRANCH:-main}"   # 저장소 기본 브랜치. 그래야 Actions의 「Run workflow」가 보인다
# 저장소는 이름이 아니라 번호로 묶는다(이름을 바꾸거나 같은 이름으로 다시 만들어도 다른 저장소가 권한을 얻지 못한다)
REPO_ID=1371057106   # rrangjaa-eng/PLANT8_INTRANET_BACKUP_260915
# 계정·신원 확인 이름은 deploy/config.env 한 곳(K4-02). 워크플로 로그인 단계도 같은 값을 읽는다
POOL="$WIF_POOL"; PROVIDER="$WIF_PROVIDER"
SA_NAME="$DEPLOY_SA_NAME"; SA="$DEPLOY_SA"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORKFLOW_PATH=.github/workflows/deploy-intranet.yml
step() { echo; echo "■ $*"; }
# 방금 만든 계정은 1~2분 동안 "없다"고 나올 수 있어 권한 주기를 몇 번 다시 시도한다
retry() { local i; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do "$@" && return 0; echo "  권한이 퍼지는 중이라 10초 뒤 다시 시도 ($i/12)" >&2; sleep 10; done; return 1; }

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUN_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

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
# 서비스와 가져오기 작업이 "실행될 때 쓰는 계정"을 지정해 올릴 수 있게 한다(그 계정의 권한을 직접 쓰는 것은 아니다)
retry gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
if gexists gcloud iam service-accounts describe "$JOB_SA"; then
  retry gcloud iam service-accounts add-iam-policy-binding "$JOB_SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
else
  echo "  자동 가져오기 작업 계정이 없어 그 권한은 건너뜁니다(작업 갱신도 자동 배포에서 건너뜀)."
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
# GitHub Actions는 저장소의 deploy/config.env 에서 프로젝트 값을 읽고(G4-15), 워크플로 파일에는 배포 브랜치만 있다.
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
