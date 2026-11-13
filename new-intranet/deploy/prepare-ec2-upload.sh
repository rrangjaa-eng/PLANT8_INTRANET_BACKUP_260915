#!/usr/bin/env bash
# Cloud Shell에서 실행: 옛 EC2 브라우저 터미널에 붙여 넣을 명령 한 줄을 만든다(SSH 키 불필요).
#   bash deploy/prepare-ec2-upload.sh <PROJECT_ID>
# 버킷과 업로드 전용 서비스 계정을 만들고, 2시간 동안만 쓸 수 있는 업로드 주소를 담은 스크립트를 버킷에 올린다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"
BUCKET="gs://${PROJECT_ID}-intranet-migrate"
SA_NAME=intranet-uploader
SA="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
HERE="$(cd "$(dirname "$0")" && pwd)"
STAMP="$(TZ=Asia/Seoul date +%y%m%d_%H%M)"
DUMP_OBJ="$BUCKET/intranet_${STAMP}.sql.gz"
FP_OBJ="$BUCKET/intranet_${STAMP}.fingerprint.txt"
SCRIPT_OBJ="$BUCKET/ec2-dump-upload_${STAMP}.sh"
ME="$(gcloud config get-value account 2>/dev/null)"

gcloud config set project "$PROJECT_ID" >/dev/null
echo "■ 준비 중 (1~2분)"
gcloud services enable storage.googleapis.com iamcredentials.googleapis.com iam.googleapis.com >/dev/null
gcloud storage buckets describe "$BUCKET" >/dev/null 2>&1 \
  || gcloud storage buckets create "$BUCKET" --location="$REGION" --uniform-bucket-level-access >/dev/null
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$SA_NAME" --display-name="인트라넷 덤프 업로드용" >/dev/null
for ROLE in roles/storage.objectCreator roles/storage.objectViewer; do
  gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$SA" --role="$ROLE" >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$SA" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator >/dev/null

sign() { # $1 객체 $2 방법 — 권한이 퍼지는 데 1분쯤 걸려 몇 번 다시 시도한다
  for i in $(seq 1 12); do
    if URL="$(gcloud storage sign-url "$1" --http-verb="$2" --duration=2h --impersonate-service-account="$SA" \
              --format='value(signed_url)' 2>/dev/null)" && [ -n "$URL" ]; then echo "$URL"; return 0; fi
    sleep 10
  done
  echo "업로드 주소를 만들지 못했습니다. 1분 뒤 다시 실행해 보세요." >&2; return 1
}
PUT_DUMP="$(sign "$DUMP_OBJ" PUT)"
PUT_FP="$(sign "$FP_OBJ" PUT)"

TMP="$(mktemp)"
python3 - "$HERE/ec2-dump-upload.sh" "$HERE/fingerprint.sql" "$PUT_DUMP" "$PUT_FP" "$TMP" <<'PY'
import sys
src, fp, d, f, out = sys.argv[1:]
s = open(src, encoding="utf-8").read()
s = s.replace("__PUT_DUMP__", d).replace("__PUT_FP__", f).replace("__FP_SQL__", open(fp, encoding="utf-8").read().strip())
open(out, "w", encoding="utf-8").write(s)
PY
gcloud storage cp "$TMP" "$SCRIPT_OBJ" >/dev/null
rm -f "$TMP"
GET="$(sign "$SCRIPT_OBJ" GET)"
printf 'DUMP=%s\nFP=%s\n' "$DUMP_OBJ" "$FP_OBJ" > "$HOME/.intranet-upload"

echo
echo "■ 아래 한 줄을 통째로 복사해 옛 EC2 브라우저 터미널에 붙여 넣으세요 (2시간 안에)."
echo "------------------------------------------------------------"
echo "curl -fsSL '$GET' | sudo bash"
echo "------------------------------------------------------------"
echo "EC2에서 '완료'가 나오면 여기서 이어서:"
echo "  bash deploy/setup-gcp.sh $PROJECT_ID"
