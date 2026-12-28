#!/usr/bin/env bash
# 옛 인트라넷 EC2에 15분 주기 동기화를 설치한다. setup-sync.sh가 값을 채워 버킷에 올리고,
# EC2 브라우저 터미널에서 짧은 명령으로 받아 sudo bash로 실행한다. 직접 고칠 일은 없다.
# 설치하는 것: /usr/local/sbin/plant8-intranet-sync, /etc/plant8-intranet-sync/, /etc/cron.d/plant8-intranet-sync
# 지우기: sudo rm -rf /etc/cron.d/plant8-intranet-sync /usr/local/sbin/plant8-intranet-sync /etc/plant8-intranet-sync /var/lib/plant8-intranet-sync
{
set -euo pipefail
umask 077
say() { echo "[$(date +%H:%M:%S)] $*"; }
need() { command -v "$1" >/dev/null 2>&1; }

CONF=""
for c in /var/www/html/application/config/database.php /var/www/*/application/config/database.php /home/*/*/application/config/database.php; do
  [ -r "$c" ] && grep -q "PLANT8_INTRANET" "$c" 2>/dev/null && { CONF="$c"; break; }
done
[ -n "$CONF" ] || { say "인트라넷 DB 설정 파일(database.php)을 찾지 못했습니다."; exit 2; }
for t in mysqldump mysql php curl flock ionice gzip; do need "$t" || { say "$t 이(가) 없습니다. 먼저 오늘 덤프 명령을 한 번 실행했는지 확인하세요."; exit 2; }; done

say "1/3 파일 설치"
mkdir -p /etc/plant8-intranet-sync /var/lib/plant8-intranet-sync
cat > /etc/plant8-intranet-sync/env <<ENV
CONF='$CONF'
UPLOAD_URL='__UPLOAD_URL__'
ENV
printf 'Authorization: Bearer %s\n' '__UPLOAD_TOKEN__' > /etc/plant8-intranet-sync/auth-header
cat > /etc/plant8-intranet-sync/fingerprint.sql <<'SQL'
__FP_SQL__
SQL
cat > /usr/local/sbin/plant8-intranet-sync <<'RUN'
__SYNC_SH__
RUN
chmod 700 /usr/local/sbin/plant8-intranet-sync
chmod 600 /etc/plant8-intranet-sync/*

say "2/3 첫 회 실행(덤프·업로드 확인)"
# 바뀐 것이 없어도 꼭 올려 본다(SYNC_FORCE). 건너뛴 것을 「완료」라 하면 새 토큰이 통하는지 모른 채 끝난다
SYNC_FORCE=1 /usr/local/sbin/plant8-intranet-sync || { say "올리기를 확인하지 못했습니다. 위 글을 보고, 잠시 뒤 같은 명령을 다시 붙여 넣으세요."; exit 1; }

say "3/3 15분마다 실행 등록"
umask 022
cat > /etc/cron.d/plant8-intranet-sync <<'CRON'
# PLANT8 새 인트라넷 동기화(넘어가는 날 지움)
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/15 * * * * root /usr/local/sbin/plant8-intranet-sync >> /var/log/plant8-intranet-sync.log 2>&1
CRON
chmod 644 /etc/cron.d/plant8-intranet-sync
say "완료. 이제 15분마다 바뀐 데이터만 올라갑니다. 기록: sudo tail /var/log/plant8-intranet-sync.log"
exit 0
}
