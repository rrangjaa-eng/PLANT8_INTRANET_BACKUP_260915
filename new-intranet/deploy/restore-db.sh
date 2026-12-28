#!/usr/bin/env bash
# Cloud Shell에서 실행: 운영 DB를 지난 어느 시각의 자료로 되살린다. 순서와 판단은 docs/operations.md 「DB 되살리기」.
#
#   bash deploy/restore-db.sh <PROJECT_ID> --practice "2026-12-20 15:00"   연습: 그 시각으로 복제본만 만들어 보고 지운다(운영은 그대로)
#   bash deploy/restore-db.sh <PROJECT_ID> "2026-12-20 15:00"              실제: 운영 DB 자료를 그 시각 것으로 바꾼다
#   bash deploy/restore-db.sh <PROJECT_ID> --release                       도중에 멈춘 되살리기를 끝낸 뒤: 저장 막기를 풀고 자동 가져오기를 다시 켠다
#
# 시각은 한국 시간이다. 되살릴 수 있는 범위는 최근 PITR_DAYS(deploy/config.env)일 안의 아무 시각(시각 지정 되살리기, deploy/common.sh db_protect).
# 실제 되살리기 순서: 저장 막기 표시(빈 DB <DB>_restoring)를 만들고 15분 자동 가져오기 멈춤(도는 회차가 끝날 때까지 기다림)
#   → 그 시각으로 복제본 만들기 → 복제본 자료를 파일로 내보내기 → 지금 운영 DB를 백업(되돌릴 길)
#   → 운영 DB를 비우고 파일을 들여오기 → 웹을 새로 켜서 표를 지금 코드에 맞추기 → 표시를 지우고 자동 가져오기 다시 켬 → 복제본 지움.
# 표시 DB 가 있는 동안 웹은 모든 저장을 막고 「자료를 되살리는 중」을 보인다(src/lib/restoreHold.ts, 12-24 사용자 결정 「되살리는 동안 보기만」).
# 직원에게 따로 알릴 필요가 없다. 끝나면 저절로 풀린다.
# 운영 DB 를 비우기 전에 실패하면 표시를 지우고 가져오기를 다시 켠다(운영 DB 는 그대로). 비운 뒤에 실패하면 반쯤 바뀐 DB 에
# 저장·가져오기가 들어가지 않게 막은 채 두고, 백업으로 되돌리는 명령과 --release 를 안내한다(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」).
# 운영 DB 이름·주소가 그대로라 웹·가져오기 설정을 바꿀 일이 없다. 그 시각 뒤에 들어온 입력은 사라진다(백업에는 남는다).
# 가져오기 기준(「어디까지 반영했나」)은 운영 DB 안(app_sync_state)에 있어 DB 와 함께 그 시각으로 돌아간다. 가져오기 작업이 그때 반영한
# 덤프(버킷 keep/ 에 PITR_DAYS+1일 남김)로 견줄 기준을 다시 만들어 그 뒤 예전 인트라넷 변경을 다시 가져온다(scripts/sync-job.ts).
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; shift
PRACTICE=0; RELEASE=0
if [ "${1:-}" = "--practice" ]; then PRACTICE=1; shift; fi
if [ "${1:-}" = "--release" ]; then RELEASE=1; shift; fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
step() { echo; echo "■ $*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

# 자동 가져오기 다시 켜기와 저장 막기 풀기. 끝난 되살리기와 --release 가 같은 이 함수를 쓴다.
# 되살리기 전에 이미 꺼져 있던 자동 가져오기는 켜지 않는다(PAUSED: 이 스크립트가 끈 때만 1, --release 는 되살리기가 끈 것이라 1)
PAUSED=0
# 끝날 때 정리(trap)에서도 불리므로 멈추지 않는다(gtry): 조회가 실패해도 나머지 정리를 마저 하고 --release 를 안내한다
release_hold() {
  local rc=0 ok=0
  if [ "$PAUSED" = 1 ]; then
    gtry gcloud scheduler jobs resume "$JOB" --location="$REGION" --quiet || rc=$?
    case "$rc" in 0) echo "자동 가져오기를 다시 켰습니다.";; 2) ;; *) ok=1; echo "자동 가져오기를 다시 켜지 못했습니다.";; esac
  fi
  rc=0
  gtry gcloud sql databases delete "$HOLD_DB" --instance="$INSTANCE" --quiet || rc=$?
  case "$rc" in 0) echo "저장 막기를 풀었습니다($HOLD_DB 지움).";; 2) ;; *) ok=1; echo "저장 막기 표시($HOLD_DB)를 지우지 못했습니다.";; esac
  [ "$ok" = 0 ] || { echo "다시 실행하세요: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
}

# 웹을 새로 켜서 되살린 DB 에 지금 코드의 표 바꾸기(sql/)를 돌린다. 저장 막기를 풀기 전에 부른다.
# 되살린 자료는 표 모양도 그 시각 것이다. 켜져 있는 웹은 표 바꾸기를 다시 하지 않아, 그대로 풀면 그 뒤 배포가 더한 칸을 찾다 로그인부터 오류가 난다.
# 새로 켜는 명령이 끝났다고 표 바꾸기까지 끝난 것은 아니다(서버는 켜졌는데 표 바꾸기는 아직 돌거나, 예전 서버가 답하고 있을 수 있다).
# 그래서 이번에만 쓰는 표시를 넣어 켜고, 표를 다 맞춘 새 서버만 그 표시를 답하는 주소(src/app/api/ready/route.ts)가 그 값을 줄 때까지 기다린다.
# 끝내 그 답이 없으면 실패로 끝나고 저장 막기를 풀지 않는다
READY_WAIT_SEC="${READY_WAIT_SEC:-300}"
refresh_schema() {
  local token url end left
  token="$(date +%s)-$RANDOM$RANDOM"
  gcloud run services update "$SERVICE" --region="$REGION" --update-env-vars="SCHEMA_REFRESHED_AT=$token" --quiet >/dev/null \
    || { echo "웹을 새로 켜지 못했습니다(되살린 자료의 표를 지금 코드에 맞추지 못함). 콘솔 Cloud Run 기록의 [schema] 줄을 보세요. 저장 막기는 풀지 않았습니다."; return 1; }
  url="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')" && [ -n "$url" ] \
    || { echo "웹 주소를 읽지 못해 표가 맞았는지 확인하지 못했습니다. 저장 막기는 풀지 않았습니다. 잠시 뒤 다시: bash deploy/restore-db.sh $PROJECT_ID --release"; return 1; }
  # 횟수가 아니라 시간으로 센다: 답이 늦으면 한 번 묻는 데 10초가 걸려, 60번이면 안내한 5분이 아니라 15분이 됐다(3차 검토 11)
  echo "새로 켠 웹이 표를 다 맞추기를 기다립니다(${READY_WAIT_SEC}초까지)."
  end=$((SECONDS + READY_WAIT_SEC))
  # 묻기·쉬기도 남은 시간 안에서만 하고, 끝난 뒤 온 답은 받지 않는다: 예전엔 마지막 1초에 물으면 10초를 더 기다려 안내한 시간을 넘겼다(4차 검토 15)
  while left=$((end - SECONDS)); [ "$left" -gt 0 ]; do
    if [ "$(curl -fsS --max-time $((left < 10 ? left : 10)) "$url/api/ready" 2>/dev/null || true)" = "$token" ] && [ "$SECONDS" -le "$end" ]; then
      echo "웹을 새로 켜서 표를 지금 코드에 맞췄습니다."
      return 0
    fi
    left=$((end - SECONDS))
    if [ "$left" -gt 0 ]; then sleep $((left < 5 ? left : 5)); fi
  done
  echo "새로 켠 웹이 표를 다 맞췄다는 답을 주지 않습니다. 저장 막기는 풀지 않았습니다(인트라넷은 보기만 됩니다)."
  echo "콘솔 Cloud Run 기록의 [schema]·[ready] 줄을 보고 고친 뒤 다시: bash deploy/restore-db.sh $PROJECT_ID --release"
  echo "오류 줄이 없으면 표 바꾸기가 오래 걸리는 것이니 몇 분 뒤 같은 명령을 다시 하세요. 직원 접속이 이전 버전에 묶여 있어도 이렇게 됩니다(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」)."
  return 1
}

if [ "$RELEASE" = 1 ]; then
  # 운영 DB 가 없으면(비운 뒤 들여오기 전에 멈춤) 풀지 않는다: 풀면 웹·가져오기가 빈 DB 에 표를 새로 만든다
  gexists gcloud sql databases describe "$DB" --instance="$INSTANCE" \
    || { echo "운영 DB($DB)가 없습니다. 먼저 백업으로 되돌리세요(docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」). 아무것도 바꾸지 않았습니다."; exit 1; }
  echo "운영 DB 자료를 확인했나요(백업으로 되돌렸거나 되살리기를 다시 끝까지 했나요)? 저장 막기를 풀려면 풀기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "풀기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  refresh_schema || exit 1
  # 도중에 멈춘 되살리기가 끈 자동 가져오기다
  PAUSED=1
  release_hold
  exit 0
fi
WHEN_KST="${1:?되살릴 시각(한국 시간), 예: \"2026-12-20 15:00\"}"

# 한국 시간 → UTC(Cloud SQL은 UTC로 받는다). 한국 시간으로 읽어 초로 바꾼 뒤 UTC로 적는다(-u를 함께 주면 입력도 UTC로 읽혀 9시간 어긋난다)
WHEN_SEC="$(TZ=Asia/Seoul date -d "$WHEN_KST" +%s)" || { echo "시각을 읽지 못했습니다: $WHEN_KST"; exit 1; }
WHEN_UTC="$(date -u -d "@$WHEN_SEC" +%Y-%m-%dT%H:%M:%SZ)"
STAMP="$(TZ=Asia/Seoul date -d "@$WHEN_SEC" +%m%d%H%M)"
# 지운 인스턴스 이름은 한동안 다시 못 쓰므로(연습 뒤 실제 실행 등) 실행 시각을 붙여 늘 새 이름
CLONE="${INSTANCE}-at-${STAMP}-r$(date +%d%H%M%S)"
echo "되살릴 시각: $WHEN_KST (한국) = $WHEN_UTC (UTC), 복제본 이름: $CLONE"
if [ "$PRACTICE" = 0 ]; then
  echo
  echo "운영 DB의 자료가 위 시각의 것으로 바뀝니다. 그 뒤에 들어온 입력은 사라집니다(지금 상태는 먼저 백업해 둡니다)."
  echo "끝날 때까지(30분 안팎) 인트라넷은 보기만 됩니다(저장 단추를 누르면 「자료를 되살리는 중」 안내가 뜹니다). 계속하려면 되살리기 라고 적고 Enter:"
  read -r OK; [ "$OK" = "되살리기" ] || { echo "멈췄습니다. 아무것도 바꾸지 않았습니다."; exit 1; }
  # 앞선 되살리기가 도중에 멈춘 채면 그 상태부터 정리한다(그 DB 를 확인하지 않고 덮지 않게)
  if gexists gcloud sql databases describe "$HOLD_DB" --instance="$INSTANCE"; then
    echo "앞선 되살리기가 끝나지 않았습니다($HOLD_DB 있음). docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」대로 정리한 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다."
    exit 1
  fi
fi

# 오래 걸리는 Cloud SQL 작업은 gcloud가 기다리다 먼저 그만둬도 작업은 계속 돈다 → 작업 번호를 받아 끝까지 기다린다
sqlop() {
  local op
  op="$("$@" --async --quiet --format='value(name)')"
  gcloud sql operations wait "$op" --timeout=unlimited >/dev/null
}

# 끝날 때(성공·실패·중단 모두) 할 일: 복제본에 준 버킷 권한 떼기, 복제본 지우기.
# 저장 막기·자동 가져오기 멈춤은 운영 DB 를 비우기 전(TOUCHED=0)이거나 끝까지 됐을 때만 푼다.
# 비운 뒤 실패하면 반쯤 바뀐 DB 에 직원 저장·가져오기가 들어가지 않게 막은 채 두고 할 일을 안내한다
HELD=0; TOUCHED=0; CLONED=0; CLONE_SA=""; BACKUP_NOTE=""
cleanup() {
  local rc=$?
  if [ "$HELD" = 1 ]; then
    if [ "$rc" = 0 ] || [ "$TOUCHED" = 0 ]; then
      release_hold || true
    else
      echo
      echo "운영 DB를 바꾸던 중에 멈췄습니다. 반쯤 바뀐 자료에 저장·가져오기가 들어가지 않게 인트라넷은 계속 보기만 되고 자동 가져오기도 멈춰 둡니다."
      echo "할 일: docs/operations.md 「DB 되살리기가 도중에 멈췄을 때」"
      [ -n "$BACKUP_NOTE" ] && echo "  1) $BACKUP_NOTE"
      echo "  2) 자료를 확인한 뒤: bash deploy/restore-db.sh $PROJECT_ID --release"
    fi
  fi
  if [ -n "$CLONE_SA" ]; then
    gcloud storage buckets remove-iam-policy-binding "$BUCKET" --member="serviceAccount:${CLONE_SA}" --role=roles/storage.objectAdmin --all >/dev/null 2>&1 || true
  fi
  if [ "$CLONED" = 1 ]; then
    gcloud sql instances patch "$CLONE" --no-deletion-protection --quiet >/dev/null 2>&1 || true
    local crc=0
    gtry gcloud sql instances delete "$CLONE" --quiet || crc=$?
    case "$crc" in 0) echo "복제본($CLONE)을 지웠습니다.";; 2) ;; *) echo "복제본($CLONE)을 지우지 못했습니다. 요금이 나가므로 콘솔 SQL 에서 지우세요.";; esac
  fi
  if [ "$rc" != 0 ] && [ "$TOUCHED" = 0 ]; then echo "중간에 멈췄습니다(위 오류 참고). 운영 DB는 바꾸지 않았습니다."; fi
}
trap cleanup EXIT

if [ "$PRACTICE" = 0 ]; then
  step "0 저장 막기·자동 가져오기 멈춤"
  # 표시 DB 가 생기는 순간부터 웹은 저장을 막는다(src/lib/restoreHold.ts). 가져오기 작업도 이 표시를 보면 아무것도 하지 않는다
  HELD=1
  sqlop gcloud sql databases create "$HOLD_DB" --instance="$INSTANCE"
  if gexists gcloud scheduler jobs describe "$JOB" --location="$REGION" \
    && [ "$(gcloud scheduler jobs describe "$JOB" --location="$REGION" --format='value(state)')" != PAUSED ]; then
    # 멈추지 못하면 되살리지 않는다(아무것도 바꾸기 전이라 저장 막기를 풀고 끝난다)
    gcloud scheduler jobs pause "$JOB" --location="$REGION" >/dev/null || { echo "자동 가져오기를 멈추지 못해 되살리지 않습니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
    PAUSED=1
  fi
  # 이미 돌고 있는 회차(손으로 돌린 것 포함)는 끝날 때까지 기다린다(운영 DB 를 비우는 동안 그 회차가 쓰지 않게)
  if gexists gcloud run jobs describe "$JOB" --region="$REGION"; then
    RUNNING=""
    # 작업 한 회차의 시간 제한(60분, common.sh deploy_job --task-timeout)보다 조금 더 기다린다
    for _ in $(seq 1 130); do
      RUNNING="$(gcloud run jobs executions list --job="$JOB" --region="$REGION" --filter='NOT status.completionTime:*' --format='value(name)')"
      [ -z "$RUNNING" ] && break
      echo "  돌고 있는 가져오기 회차가 끝나기를 기다립니다: $RUNNING"; sleep 30
    done
    [ -z "$RUNNING" ] || { echo "가져오기 회차가 65분 넘게 끝나지 않아 멈춥니다. 운영 DB는 바꾸지 않았습니다."; exit 1; }
  fi
fi

step "1 그 시각으로 복제본 만들기(10~20분)"
CLONED=1   # 만들기를 시작하면 실패해도 반쯤 생겼을 수 있어 끝날 때 지운다
sqlop gcloud sql instances clone "$INSTANCE" "$CLONE" --point-in-time="$WHEN_UTC"
echo "복제본 상태: $(gcloud sql instances describe "$CLONE" --format='value(state)')"
if [ "$PRACTICE" = 1 ]; then
  echo; echo "연습 끝: $WHEN_KST 자료로 복제본을 만들 수 있었습니다. 운영 DB는 그대로입니다."
  exit 0
fi

step "2 복제본 자료를 파일로 내보내기"
# 이 파일엔 평문 비밀번호·계좌가 든다. 버킷이 restore/ 를 일주일 뒤 지우게 보관 규칙을 먼저 맞춘다(손으로 setup-sync.sh 를 다시 돌리지 않아도 되게)
set_lifecycle || echo "  (버킷 보관 기간을 맞추지 못했습니다. 되살리기는 계속합니다. 끝난 뒤 restore/ 의 파일을 지우세요)"
OBJ="$BUCKET/restore/${CLONE}.sql.gz"
CLONE_SA="$(gcloud sql instances describe "$CLONE" --format='value(serviceAccountEmailAddress)')"
retry gcloud storage buckets add-iam-policy-binding "$BUCKET" --member="serviceAccount:${CLONE_SA}" --role=roles/storage.objectAdmin --condition=None >/dev/null
sqlop gcloud sql export sql "$CLONE" "$OBJ" --database="$DB"

step "3 지금 운영 DB 백업(되돌릴 길)"
sqlop gcloud sql backups create --instance="$INSTANCE" --description="되살리기 전 ${STAMP}"
BACKUP_NOTE="되살리기 전으로 되돌리려면: gcloud sql backups list --instance=$INSTANCE 에서 「되살리기 전 ${STAMP}」 백업 번호로 gcloud sql backups restore <번호> --restore-instance=$INSTANCE"
echo "$BACKUP_NOTE"

step "4 운영 DB를 비운 뒤 들여오기"
# 여기부터 실패하면 저장 막기·가져오기 멈춤을 풀지 않는다(cleanup)
TOUCHED=1
# 내보낸 파일은 복제본에 있던 표만 다시 만든다. 그 시각 뒤에 생긴 표·실행 기록이 섞여 남지 않게 DB를 통째 비우고 새로 만든다
# (만드는 방식은 setup-gcp.sh와 같다. 사용자 권한은 DB를 지워도 남는다)
gcloud sql databases delete "$DB" --instance="$INSTANCE" --quiet   # 짧은 작업이라 --async 없음(gcloud가 받지 않음)
sqlop gcloud sql databases create "$DB" --instance="$INSTANCE" --charset=utf8mb4 --collation=utf8mb4_0900_ai_ci
sqlop gcloud sql import sql "$INSTANCE" "$OBJ" --database="$DB"

step "5 웹을 새로 켜서 표를 지금 코드에 맞추기"
refresh_schema

echo
echo "완료: 운영 DB 자료를 $WHEN_KST 시점으로 되살렸습니다. 저장 막기는 곧 풀립니다. 인트라넷에 로그인해 그 시각 자료가 보이는지 확인하세요."
echo "다음 가져오기 회차가 그때 반영한 예전 인트라넷 자료로 기준을 다시 만들고 그 뒤 변경을 다시 가져옵니다(시스템 설정 > 자료 가져오기·전환에서 확인)."
