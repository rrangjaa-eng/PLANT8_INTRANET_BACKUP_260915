#!/usr/bin/env bash
# Cloud Shell에서 실행: 옛 EC2 브라우저 터미널에 붙여 넣을 명령 한 줄을 만든다(SSH 키 불필요).
#   bash deploy/prepare-ec2-upload.sh <PROJECT_ID>
# 버킷과 업로드 전용 서비스 계정을 만들고, 2시간 동안만 쓸 수 있는 업로드 주소를 담은 스크립트를 버킷에 올린다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
SA_NAME=intranet-uploader
SA="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
HERE="$(cd "$(dirname "$0")" && pwd)"
STAMP="$(TZ=Asia/Seoul date +%y%m%d_%H%M)"
DUMP_OBJ="$BUCKET/migrate/intranet_${STAMP}.sql.gz"   # 버킷 보관 기간은 폴더로 정한다(migrate/ 30일, install/ 1일)
FP_OBJ="$BUCKET/migrate/intranet_${STAMP}.fingerprint.txt"
SCRIPT_OBJ="$BUCKET/install/ec2-dump-upload_${STAMP}.sh"
ME="$(gcloud config get-value account 2>/dev/null)"

gcloud config set project "$PROJECT_ID" >/dev/null
echo "■ 준비 중 (1~2분)"
gcloud services enable storage.googleapis.com iamcredentials.googleapis.com iam.googleapis.com >/dev/null
gcloud storage buckets describe "$BUCKET" >/dev/null 2>&1 \
  || gcloud storage buckets create "$BUCKET" --location="$REGION" --uniform-bucket-level-access >/dev/null
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$SA_NAME" --display-name="인트라넷 덤프 업로드용" >/dev/null
for ROLE in roles/storage.objectCreator roles/storage.objectViewer; do
  gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:$SA" --role="$ROLE" --condition=None >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$SA" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator >/dev/null

# 서명 주소 만들기. --region을 꼭 준다: 안 주면 gcloud가 업로드 전용 계정으로 버킷 위치를 조회하다가
# storage.buckets.get 권한이 없어 실패한다(첫 시도가 이것으로 실패했다). 권한 전파가 늦을 수 있어 몇 번 다시 시도하고,
# 끝내 실패하면 gcloud가 낸 원인을 그대로 보여 준다.
ERRLOG="$(mktemp)"
sign() { # $1 객체 $2 방법
  local i out
  for i in 1 2 3 4 5 6; do
    if out="$(gcloud storage sign-url "$1" --http-verb="$2" --duration=2h --region="$REGION" \
              --impersonate-service-account="$SA" --format='value(signed_url)' 2>"$ERRLOG")" && [ -n "$out" ]; then
      echo "$out"; return 0
    fi
    echo "  업로드 주소 만들기 재시도 $i/6 (권한이 퍼지는 중일 수 있음)" >&2
    sleep 15
  done
  echo "업로드 주소를 만들지 못했습니다. gcloud가 알려 준 원인:" >&2
  grep -v '^\s*$' "$ERRLOG" | grep -v 'WARNING: This command is using service account impersonation' | tail -5 | sed 's/^/  /' >&2
  exit 1
}
PUT_DUMP="$(sign "$DUMP_OBJ" PUT)"
PUT_FP="$(sign "$FP_OBJ" PUT)"

TMP="$(mktemp)"
python3 - "$HERE/ec2-dump-upload.sh" "$HERE/fingerprint.sql" "$PUT_DUMP" "$PUT_FP" "$TMP" <<'PY'
import sys
src, fp, d, f, out = sys.argv[1:]
s = open(src, encoding="utf-8").read()
lib = open(src.replace("ec2-dump-upload.sh", "ec2-dump-lib.sh"), encoding="utf-8").read().strip()  # 덤프 방법 한 곳(G4-16)
s = s.replace("__DUMP_LIB__", lib).replace("__PUT_DUMP__", d).replace("__PUT_FP__", f).replace("__FP_SQL__", open(fp, encoding="utf-8").read().strip())
assert "__" not in s.replace("__name__", ""), "빈칸이 남았습니다"
open(out, "w", encoding="utf-8").write(s)
PY
gcloud storage cp "$TMP" "$SCRIPT_OBJ" >/dev/null
rm -f "$TMP"
GET="$(sign "$SCRIPT_OBJ" GET)"
printf 'DUMP=%s\nFP=%s\n' "$DUMP_OBJ" "$FP_OBJ" > "$HOME/.intranet-upload"
printf '%s\n' "$GET" > "$HOME/.intranet-ec2-url"

bash "$(dirname "$0")/show-ec2-command.sh" "$PROJECT_ID"
