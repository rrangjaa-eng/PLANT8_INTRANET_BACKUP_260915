#!/usr/bin/env bash
# 옛 인트라넷 EC2에서 cron이 15분마다 실행: DB를 덤프해 바뀐 게 있으면 새 GCP 버킷 sync/에 올린다.
# 설치는 deploy/setup-sync.sh가 만든 명령 한 번으로 된다. DB 비밀번호는 이 서버의 설정 파일에서만 읽는다.
# 설정: /etc/plant8-intranet-sync/env (CONF BUCKET GCS_HMAC_ID GCS_HMAC_SECRET), 기록: /var/log/plant8-intranet-sync.log
set -euo pipefail
umask 077
ETC=/etc/plant8-intranet-sync
STATE=/var/lib/plant8-intranet-sync
LOG=/var/log/plant8-intranet-sync.log
exec 9>/run/plant8-intranet-sync.lock
flock -n 9 || exit 0   # 앞 회차가 아직 돌고 있으면 건너뜀
mkdir -p "$STATE"
# 기록이 1MB를 넘으면 뒷부분만 남긴다
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 1048576 ]; then tail -n 2000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
say() { echo "[$(date '+%F %T')] $*"; }
# shellcheck disable=SC1091
. "$ETC/env"
export GCS_HMAC_ID GCS_HMAC_SECRET

read_conf() {
  php -r 'define("BASEPATH", 1); define("ENVIRONMENT", "production"); $active_group = "default"; $query_builder = true;
          include $argv[1]; echo $db[$active_group][$argv[2]];' "$CONF" "$1"
}
DB_NAME="$(read_conf database)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
{
  echo "[client]"
  echo "host=$(read_conf hostname)"
  echo "user=$(read_conf username)"
  printf 'password="%s"\n' "$(read_conf password | sed 's/\\/\\\\/g; s/"/\\"/g')"
  echo "default-character-set=utf8mb4"
} > "$WORK/my.cnf"

fp() { mysql --defaults-extra-file="$WORK/my.cnf" --batch --skip-column-names "$DB_NAME" < "$ETC/fingerprint.sql"; }

fp > "$WORK/fp1.txt"
# InnoDB 표라 --single-transaction이면 잠금 없이 한 시점으로 뜬다. 낮은 우선순위로 돌린다.
nice -n 19 ionice -c3 mysqldump --defaults-extra-file="$WORK/my.cnf" --single-transaction --quick --routines --triggers --events \
  --set-gtid-purged=OFF --no-tablespaces --hex-blob --skip-dump-date --databases "$DB_NAME" 2>"$WORK/err" \
  | sed -E 's/DEFINER=`[^`]+`@`[^`]+`//g' | gzip -n -c > "$WORK/dump.sql.gz" \
  || { grep -v -i password "$WORK/err" | sed 's/^/  /'; say "덤프 실패"; exit 3; }
gzip -t "$WORK/dump.sql.gz"
fp > "$WORK/fp2.txt"
if ! cmp -s "$WORK/fp1.txt" "$WORK/fp2.txt"; then
  say "덤프하는 동안 입력이 있어 이번 회차는 건너뜀(다음 회차에 다시)"; exit 0
fi

SUM="$(sha256sum "$WORK/dump.sql.gz" | cut -d' ' -f1)"
if [ "$SUM" = "$(cat "$STATE/last.sha256" 2>/dev/null || true)" ]; then
  say "변경 없음"; exit 0
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
python3 "$ETC/gcs-put.py" "$BUCKET" "sync/$STAMP.sql.gz" "$WORK/dump.sql.gz"
python3 "$ETC/gcs-put.py" "$BUCKET" "sync/$STAMP.fp.txt" "$WORK/fp2.txt"   # 지문이 올라가면 한 회차 완료
echo "$SUM" > "$STATE/last.sha256"
say "올림 sync/$STAMP ($(du -h "$WORK/dump.sql.gz" | cut -f1))"
