#!/usr/bin/env bash
# 넘어가는 날 실행: 주기 동기화를 끈다. 새 인트라넷에 실제 입력을 시작하기 "전에" 반드시 끝내야 한다
# (켜 둔 채 입력하면 15분 뒤 옛 데이터로 덮어써진다).
#   bash deploy/stop-sync.sh <PROJECT_ID>
# 순서: 옛 인트라넷 입력 중단 → EC2에서 sudo /usr/local/sbin/plant8-intranet-sync (마지막 업로드)
#       → gcloud run jobs execute plant8-intranet-sync --region=asia-northeast3 --wait (마지막 반영·지문 일치 확인)
#       → 이 스크립트 → 아래 EC2 명령으로 cron 제거
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"
REGION="${REGION:-asia-northeast3}"; JOB=plant8-intranet-sync
EC2_SA="intranet-ec2-sync@${PROJECT_ID}.iam.gserviceaccount.com"
gcloud config set project "$PROJECT_ID" >/dev/null

echo "■ 1/3 스케줄러·동기화 작업 삭제"
gcloud scheduler jobs delete "$JOB" --location="$REGION" --quiet 2>/dev/null || echo "  (스케줄러 없음)"
gcloud run jobs delete "$JOB" --region="$REGION" --quiet 2>/dev/null || echo "  (작업 없음)"

echo "■ 2/3 EC2 업로드 키·계정 삭제(EC2에 남은 키는 이 순간부터 쓸모없음)"
for ID in $(gcloud storage hmac list --service-account="$EC2_SA" --format=json 2>/dev/null \
            | python3 -c 'import json,sys; [print(m.get("accessId") or m.get("access_id")) for m in (k.get("metadata", k) for k in json.load(sys.stdin))]' 2>/dev/null); do
  gcloud storage hmac update "$ID" --deactivate >/dev/null 2>&1 || true
  gcloud storage hmac delete "$ID" >/dev/null 2>&1 || true
done
gcloud iam service-accounts delete "$EC2_SA" --quiet 2>/dev/null || echo "  (계정 없음)"

echo "■ 3/3 옛 EC2 브라우저 터미널에 아래 한 줄을 붙여 넣어 cron을 지우세요"
echo "-----"
echo "sudo rm -rf /etc/cron.d/plant8-intranet-sync /usr/local/sbin/plant8-intranet-sync /etc/plant8-intranet-sync /var/lib/plant8-intranet-sync && echo 삭제완료"
echo "-----"
echo "버킷 sync/의 덤프는 2일 뒤 자동으로 지워집니다."
