#!/usr/bin/env bash
# Cloud Shell에서 한 번만 실행: 구버전(cafe24) 자료 파일을 버킷에 올린다.
#   bash deploy/upload-cafe24.sh <PROJECT_ID>            저장소 기록(아래 커밋)에서 꺼내 올린다
#   bash deploy/upload-cafe24.sh <PROJECT_ID> <파일>     가진 파일을 올린다(내용 지문이 같아야 함)
# 파일에 업체 계좌가 들어 있어 저장소 최신본과 운영 이미지에서 뺐다.
# 가져오기 작업은 버킷의 cafe24/import.sql.keep 을 읽어, 구버전 자료가 아직 없으면 다음 회차(15분 안)에 넣는다.
# 없으면 15분 가져오기는 이 단계만 건너뛰고, 전환은 시작하지 않는다.
# 버킷은 비공개이고 가져오기 작업 계정만 읽는다. 이름 끝을 .sql로 두지 않는 까닭: 버킷 보관 기간 규칙이 30일 지난 *.sql을 지운다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; FILE="${2:-}"
OBJ="gs://${PROJECT_ID}-intranet-migrate/cafe24/import.sql.keep"
# 저장소에 마지막으로 있던 파일(번호 시작값 처리를 고친 마지막 판)의 커밋. 내용 지문은 scripts/cafe24.ts 한 곳에 있다
COMMIT=e0a03ac939ab5e10dd3bf3b9626fb6f8abcf110a
HERE="$(cd "$(dirname "$0")" && pwd)"
SHA="$(sed -n 's/^export const CAFE24_SHA256 = "\([0-9a-f]\{64\}\)";$/\1/p' "$HERE/../scripts/cafe24.ts")"
[ -n "$SHA" ] || { echo "scripts/cafe24.ts에서 내용 지문을 읽지 못했습니다."; exit 1; }
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT

if [ -n "$FILE" ]; then
  cp "$FILE" "$TMP"
else
  git -C "$HERE" cat-file -e "${COMMIT}^{commit}" 2>/dev/null \
    || GIT_LFS_SKIP_SMUDGE=1 git -C "$HERE" fetch -q --depth 1 origin "$COMMIT"
  git -C "$HERE" show "${COMMIT}:new-intranet/deploy/cafe24/import.sql" > "$TMP"
fi
GOT="$(sha256sum "$TMP" | cut -d' ' -f1)"
[ "$GOT" = "$SHA" ] || { echo "파일 내용 지문이 다릅니다($GOT). 올리지 않았습니다."; exit 1; }
gcloud config set project "$PROJECT_ID" >/dev/null
gcloud storage cp "$TMP" "$OBJ" >/dev/null
echo "완료: $OBJ ($(du -h "$TMP" | cut -f1)). 다음 가져오기 회차부터 이 파일을 씁니다."
