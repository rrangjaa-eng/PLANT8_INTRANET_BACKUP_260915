#!/usr/bin/env bash
# Cloud Shell에서 한 번만 실행: 구버전(cafe24) 자료 파일을 버킷에 올린다.
#   bash deploy/upload-cafe24.sh <PROJECT_ID>            저장소 기록(아래 커밋)에서 꺼내 올린다
#   bash deploy/upload-cafe24.sh <PROJECT_ID> <파일>     가진 파일을 올린다(내용 지문이 같아야 함)
# 파일에 업체 계좌가 들어 있어 저장소 최신본과 운영 이미지에서 뺐다.
# 가져오기 작업은 버킷의 이 파일(이름은 scripts/cafe24.ts의 CAFE24_OBJECT 한 곳)을 읽어, 구버전 자료가 아직 없으면 다음 회차(15분 안)에 넣는다.
# 없으면 15분 가져오기는 이 단계만 건너뛰고, 전환은 시작하지 않는다.
# 버킷은 비공개이고 가져오기 작업 계정만 읽는다. 버킷 보관 기간 규칙은 cafe24/를 지우지 않는다.
set -euo pipefail
PROJECT_ID="${1:?PROJECT_ID}"; FILE="${2:-}"
# 버킷 이름·프로젝트 대조는 다른 배포 스크립트와 같은 deploy/common.sh 한 곳(K4-01. 넘긴 ID가 config.env 와 다르면 멈춘다)
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"
# 저장소에 마지막으로 있던 파일(번호 시작값 처리를 고친 마지막 판)의 커밋. 내용 지문은 scripts/cafe24.ts 한 곳에 있다
COMMIT=e0a03ac939ab5e10dd3bf3b9626fb6f8abcf110a
HERE="$(cd "$(dirname "$0")" && pwd)"
SHA="$(sed -n 's/^export const CAFE24_SHA256 = "\([0-9a-f]\{64\}\)";$/\1/p' "$HERE/../scripts/cafe24.ts")"
[ -n "$SHA" ] || { echo "scripts/cafe24.ts에서 내용 지문을 읽지 못했습니다."; exit 1; }
NAME="$(sed -n 's/^export const CAFE24_OBJECT = "\([^"]*\)";$/\1/p' "$HERE/../scripts/cafe24.ts")"
[ -n "$NAME" ] || { echo "scripts/cafe24.ts에서 버킷 안 이름을 읽지 못했습니다."; exit 1; }
OBJ="${BUCKET}/${NAME}"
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
