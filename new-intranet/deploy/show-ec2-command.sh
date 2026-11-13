#!/usr/bin/env bash
# EC2 브라우저 터미널에 붙여 넣을 명령을 짧은 줄로 나눠 보여 준다.
# 화면에서 복사할 때 줄바꿈·공백이 끼어도 EC2에서 모두 지우고 실행하므로 깨지지 않는다.
set -euo pipefail
PROJECT_ID="${1:-focused-evening-514605-t7}"
F="$HOME/.intranet-ec2-url"
if [ ! -s "$F" ]; then
  echo "저장된 주소가 없습니다. 먼저: bash deploy/prepare-ec2-upload.sh $PROJECT_ID" >&2
  exit 1
fi
URL="$(tr -d ' \r\n' < "$F")"
echo
echo "■ 아래 '=====' 사이의 여러 줄을 통째로 복사해 옛 EC2 브라우저 터미널에 한 번만 붙여 넣으세요."
echo "  (만든 뒤 2시간 안에. 줄이 여러 개여도 정상입니다)"
echo "====="
echo "U=\$(tr -d ' \\r\\n' <<'EOF'"
printf '%s\n' "$URL" | fold -w 60
echo "EOF"
echo ")"
echo "curl -fsSL \"\${U//&amp;/&}\" | sudo bash"
echo "====="
if [ -n "${NEXT_HINT:-}" ]; then echo "$NEXT_HINT"; else
  echo "EC2에서 '완료'가 나오면 여기(Cloud Shell)서 이어서:"
  echo "  bash deploy/setup-gcp.sh $PROJECT_ID"
fi
