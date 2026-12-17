#!/usr/bin/env bash
# 내 PC(맥·리눅스·윈도우 Git Bash)에서 실행: 옛 인트라넷 DB를 오늘 시점으로 덤프해 내려받고 지문을 함께 저장한다.
#   bash dump-from-ec2.sh <ssh 키 파일> <EC2 주소> [ssh 사용자, 기본 ec2-user]
# 결과: intranet_YYMMDD_HHMM.sql.gz, intranet_YYMMDD_HHMM.fingerprint.txt
# DB 비밀번호는 EC2 안에서만 읽고 이 PC로 오지 않는다.
set -euo pipefail
KEY="${1:?ssh 키 파일 경로}"; HOST="${2:?EC2 주소}"; USER_="${3:-ec2-user}"
HERE="$(cd "$(dirname "$0")" && pwd)"
STAMP="$(TZ=Asia/Seoul date +%y%m%d_%H%M)"
OUT="intranet_${STAMP}.sql.gz"
FP="intranet_${STAMP}.fingerprint.txt"
SUDO="${SUDO:-}"
RUN="bash -s --"; [ -n "$SUDO" ] && RUN="sudo bash -s --"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "$USER_@$HOST")

echo "1/3 덤프 받는 중 → $OUT"
cat "$HERE/ec2-dump-lib.sh" "$HERE/remote-dump.sh" | "${SSH[@]}" "$RUN dump" > "$OUT"
gzip -t "$OUT"
echo "2/3 원본 지문 받는 중 → $FP"
{ printf 'FP_SQL=%q\n' "$(cat "$HERE/fingerprint.sql")"; cat "$HERE/ec2-dump-lib.sh" "$HERE/remote-dump.sh"; } | "${SSH[@]}" "$RUN fingerprint" > "$FP"
echo "3/3 확인"
ls -lh "$OUT" "$FP"
grep -c "CREATE TABLE" <(gzip -dc "$OUT") | xargs echo "표 개수:"
cat "$FP"
echo "완료. 이 두 파일을 Cloud Shell에 올려 setup-gcp.sh를 실행하세요."
