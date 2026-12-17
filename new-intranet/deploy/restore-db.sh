#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 DB를 지난 어느 시각의 자료로 되살린다(다른 분야 B-02). 순서와 판단은 docs/operations.md 「DB 되살리기」.
#
#   bash deploy/restore-db.sh <PROJECT_ID> --practice "2026-12-20 15:00"   연습: 그 시각으로 복제본만 만들어 보고 지운다(운영은 그대로)
#   bash deploy/restore-db.sh <PROJECT_ID> "2026-12-20 15:00"              실제: 운영 DB 자료를 그 시각 것으로 바꾼다
#
# 시각은 한국 시간이다. 되살릴 수 있는 범위는 최근 7일 안의 아무 시각(시각 지정 되살리기, deploy/common.sh db_protect).
# 실제 되살리기 순서: 그 시각으로 복제본 만들기 → 복제본 자료를 파일로 내보내기 → 지금 운영 DB를 백업(되돌릴 길)
#   → 15분 자동 가져오기 멈춤 → 파일을 운영 DB에 들여오기 → 자동 가져오기 다시 켬 → 복제본 지움.
# 운영 DB 이름·주소가 그대로라 웹·가져오기 설정을 바꿀 일이 없다. 그 시각 뒤에 들어온 입력은 사라진다(백업에는 남는다).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; shift
PRACTICE=0
if [ "${1:-}" = "--practice" ]; then PRACTICE=1; shift; fi
WHEN_KST="${1:?되살릴 시각(한국 시간), 예: \"2026-12-20 15:00\"}"
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

# 한국 시간 → UTC(Cloud SQL은 UTC로 받는다)
WHEN_UTC="$(TZ=Asia/Seoul date -d "$WHEN_KST" -u +%Y-%m-%dT%H:%M:%SZ)" || { echo "시각을 읽지 못했습니다: $WHEN_KST"; exit 1; }
STAMP="$(TZ=Asia/Seoul date -d "$WHEN_KST" +%m%d%H%M)"
CLONE="${INSTANCE}-at-${STAMP}"
echo "되살릴 시각: $WHEN_KST (한국) = $WHEN_UTC (UTC), 복제본 이름: $CLONE"
if [ "$PRACTICE" = 0 ]; then
  echo
  echo "운영 DB의 자료가 위 시각의 것으로 바뀝니다. 그 뒤에 들어온 입력은 사라집니다(지금 상태는 먼저 백업해 둡니다)."
  echo "직원들에게 잠시 저장하지 말라고 알린 뒤 진행하세요. 계속하려면 되살리기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "되살리기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
fi
drop_clone() {
  if gexists gcloud sql instances describe "$CLONE"; then
    gcloud sql instances patch "$CLONE" --no-deletion-protection --quiet >/dev/null || true
    gcloud sql instances delete "$CLONE" --quiet >/dev/null && echo "복제본($CLONE)을 지웠습니다."
  fi
}
trap drop_clone EXIT

step "1 그 시각으로 복제본 만들기(10~20분)"
gexists gcloud sql instances describe "$CLONE" || gcloud sql instances clone "$INSTANCE" "$CLONE" --point-in-time="$WHEN_UTC"
echo "복제본 상태: $(gcloud sql instances describe "$CLONE" --format='value(state)')"
if [ "$PRACTICE" = 1 ]; then
  echo; echo "연습 끝: $WHEN_KST 자료로 복제본을 만들 수 있었습니다. 운영 DB는 그대로입니다."
  exit 0
fi

step "2 복제본 자료를 파일로 내보내기"
OBJ="$BUCKET/restore/${CLONE}.sql.gz"
CLONE_SA="$(gcloud sql instances describe "$CLONE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${CLONE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
gcloud sql export sql "$CLONE" "$OBJ" --database="$DB" --quiet

step "3 지금 운영 DB 백업(되돌릴 길)"
gcloud sql backups create --instance="$INSTANCE" --description="되살리기 전 ${STAMP}" --quiet
echo "되살리기를 되돌리려면: gcloud sql backups list --instance=\"\$INSTANCE\" 에서 「되살리기 전 ${STAMP}」 백업 번호로 gcloud sql backups restore <번호> --restore-instance=\"\$INSTANCE\""

step "4 자동 가져오기 멈추고 들여오기"
PAUSED=0
if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION"; then
  gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null && PAUSED=1
fi
gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB" --quiet
[ "$PAUSED" = 0 ] || gcloud scheduler jobs resume "$JOB" --location="$REGION" >/dev/null

echo
echo "완료: 운영 DB 자료를 $WHEN_KST 시점으로 되살렸습니다. 인트라넷에 로그인해 그 시각 자료가 보이는지 확인하세요."
