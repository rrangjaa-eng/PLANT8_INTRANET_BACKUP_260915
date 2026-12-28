#!/usr/bin/env bash
# 옛 인트라넷 EC2에서 cron이 15분마다 실행: DB를 덤프해 바뀐 게 있으면 새 GCP 버킷 sync/에 올린다.
# 설치는 deploy/setup-sync.sh가 만든 명령 한 번으로 된다. DB 비밀번호는 이 서버의 설정 파일에서만 읽는다.
# 설정: /etc/plant8-intranet-sync/env (CONF UPLOAD_URL), auth-header(업로드 토큰), 기록: /var/log/plant8-intranet-sync.log
set -euo pipefail
umask 077
ETC=/etc/plant8-intranet-sync
STATE=/var/lib/plant8-intranet-sync
LOG=/var/log/plant8-intranet-sync.log
exec 9>/run/plant8-intranet-sync.lock
# SYNC_FORCE=1(설치 스크립트가 줌): 올리기가 되는지 확인하는 회차. 건너뛰지 않고, 올리지 못하면 실패로 끝난다
FORCE="${SYNC_FORCE:-0}"
if [ "$FORCE" = 1 ]; then flock -w 600 9 || { echo "앞 회차가 10분 넘게 끝나지 않아 올리지 못했습니다"; exit 4; }
else flock -n 9 || exit 0; fi   # 앞 회차가 아직 돌고 있으면 건너뜀
mkdir -p "$STATE"
# 기록이 1MB를 넘으면 뒷부분만 남긴다
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 1048576 ]; then tail -n 2000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
say() { echo "[$(date '+%F %T')] $*"; }
# shellcheck disable=SC1091
. "$ETC/env"

__DUMP_LIB__

DB_NAME="$(ec2_read_conf "$CONF" database)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
ec2_mycnf "$CONF" "$WORK/my.cnf"
fp() { ec2_fingerprint "$WORK/my.cnf" "$DB_NAME" < "$ETC/fingerprint.sql"; }

fp > "$WORK/fp1.txt"
ec2_dump "$WORK/my.cnf" "$DB_NAME" "$WORK/err" > "$WORK/dump.sql.gz" \
  || { grep -v -i password "$WORK/err" | sed 's/^/  /'; say "덤프 실패"; exit 3; }
gzip -t "$WORK/dump.sql.gz"
fp > "$WORK/fp2.txt"
if ! cmp -s "$WORK/fp1.txt" "$WORK/fp2.txt"; then
  [ "$FORCE" != 1 ] || { say "덤프하는 동안 입력이 있어 올리지 못했습니다"; exit 4; }
  say "덤프하는 동안 입력이 있어 이번 회차는 건너뜀(다음 회차에 다시)"; exit 0
fi

# 바뀐 것이 없으면 올리지 않는다. 새 인트라넷은 마지막으로 반영한 덤프를 버킷 keep/ 에 따로 남겨 두므로,
# 며칠 동안 바뀐 것이 없어 sync/ 덤프가 지워져도 이어서 가져오고 전환할 수 있다(scripts/sync-job.ts keepDump)
SUM="$(sha256sum "$WORK/dump.sql.gz" | cut -d' ' -f1)"
if [ "$FORCE" != 1 ] && [ "$SUM" = "$(cat "$STATE/last.sha256" 2>/dev/null || true)" ]; then
  say "변경 없음"; exit 0
fi

# 덤프 이름의 시각은 새 인트라넷 전환 화면에 「반영된 예전 인트라넷 자료」 시각으로 보인다
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
# 토큰은 파일로 넘겨 프로세스 목록에 드러나지 않게 한다
put() { curl -fsS --retry 3 --max-time 600 -X POST -H @"$ETC/auth-header" -H "Content-Type: application/octet-stream" \
          --data-binary @"$2" "$UPLOAD_URL/upload?name=$1" -o /dev/null; }
put "$STAMP.sql.gz" "$WORK/dump.sql.gz"
put "$STAMP.fp.txt" "$WORK/fp2.txt"   # 지문이 올라가면 한 회차 완료
echo "$SUM" > "$STATE/last.sha256"
say "올림 sync/$STAMP ($(du -h "$WORK/dump.sql.gz" | cut -f1))"
