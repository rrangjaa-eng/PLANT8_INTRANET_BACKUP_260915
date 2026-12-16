#!/usr/bin/env bash
# 옛 인트라넷 EC2(브라우저 터미널)에서 돌아가는 부분. prepare-ec2-upload.sh가 업로드 주소를 채워 넣어 버킷에 올려 두고,
# EC2에서는 그 주소를 curl로 받아 sudo bash로 실행한다. 직접 고칠 일은 없다.
# 하는 일: 인트라넷 DB를 오늘 시점으로 덤프 + 지문을 만들어 새 GCP 버킷에 바로 올린다. DB 비밀번호는 이 서버 안에서만 읽는다.
{
set -euo pipefail
PUT_DUMP="__PUT_DUMP__"
PUT_FP="__PUT_FP__"
CONF="${INTRANET_DB_CONF:-}"
say() { echo "[$(date +%H:%M:%S)] $*"; }

if [ -z "$CONF" ]; then
  for c in /var/www/html/application/config/database.php /var/www/*/application/config/database.php /home/*/*/application/config/database.php; do
    [ -r "$c" ] && grep -q "PLANT8_INTRANET" "$c" 2>/dev/null && { CONF="$c"; break; }
  done
fi
[ -n "$CONF" ] && [ -r "$CONF" ] || { say "인트라넷 DB 설정 파일(database.php)을 찾지 못했습니다."; exit 2; }
say "설정 파일: $CONF"

need() { command -v "$1" >/dev/null 2>&1; }
if ! need mysqldump || ! need mysql; then
  say "MySQL 클라이언트를 설치합니다"
  if need dnf; then dnf install -y -q mariadb105 >/dev/null 2>&1 || dnf install -y -q mysql >/dev/null 2>&1 || true
  elif need yum; then yum install -y -q mysql >/dev/null 2>&1 || yum install -y -q mariadb >/dev/null 2>&1 || true
  elif need apt-get; then apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mysql-client >/dev/null 2>&1 || true
  fi
  need mysqldump || { say "mysqldump를 설치하지 못했습니다."; exit 2; }
fi
need php || { say "php가 없습니다(설정 파일을 읽는 데 필요)."; exit 2; }

read_conf() {
  php -r 'define("BASEPATH", 1); define("ENVIRONMENT", "production"); $active_group = "default"; $query_builder = true;
          include $argv[1]; echo $db[$active_group][$argv[2]];' "$CONF" "$1"
}
DB_NAME="$(read_conf database)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
{
  echo "[client]"
  echo "host=$(read_conf hostname)"
  echo "user=$(read_conf username)"
  printf 'password="%s"\n' "$(read_conf password | sed 's/\\/\\\\/g; s/"/\\"/g')"
  echo "default-character-set=utf8mb4"
} > "$WORK/my.cnf"
chmod 600 "$WORK/my.cnf"

say "1/3 덤프 중 ($DB_NAME)"
# MariaDB 클라이언트(mariadb105)의 mysqldump에는 --set-gtid-purged가 없다. 있을 때만 넣는다.
GTID=""; case "$(mysqldump --help 2>/dev/null || true)" in *--set-gtid-purged*) GTID="--set-gtid-purged=OFF" ;; esac
# DEFINER는 표·트리거·루틴 정의 줄에서만 지운다(자료 줄 INSERT 안의 같은 글자는 그대로 둔다).
NO_DEFINER='/^(\/\*!|CREATE)/ s/DEFINER=`[^`]+`@`[^`]+`//g'
mysqldump --defaults-extra-file="$WORK/my.cnf" --single-transaction --quick --routines --triggers --events \
  $GTID --no-tablespaces --hex-blob --databases "$DB_NAME" 2>"$WORK/err" \
  | sed -E "$NO_DEFINER" | gzip -c > "$WORK/dump.sql.gz" \
  || { grep -v -i password "$WORK/err" >&2; say "덤프 실패"; exit 3; }
grep -v -i "password\|Warning" "$WORK/err" >&2 || true
gzip -t "$WORK/dump.sql.gz"
say "   크기 $(du -h "$WORK/dump.sql.gz" | cut -f1), 표 $(gzip -dc "$WORK/dump.sql.gz" | grep -c 'CREATE TABLE')개"

say "2/3 원본 지문"
cat > "$WORK/fp.sql" <<'SQL'
__FP_SQL__
SQL
mysql --defaults-extra-file="$WORK/my.cnf" --batch --skip-column-names "$DB_NAME" < "$WORK/fp.sql" > "$WORK/fp.txt"
cat "$WORK/fp.txt"

say "3/3 새 GCP로 올리기"
curl -fsS -X PUT --upload-file "$WORK/dump.sql.gz" "$PUT_DUMP" -o /dev/null
curl -fsS -X PUT --upload-file "$WORK/fp.txt" "$PUT_FP" -o /dev/null
say "완료. Cloud Shell로 돌아가 다음 명령을 실행하세요."
exit 0
}
