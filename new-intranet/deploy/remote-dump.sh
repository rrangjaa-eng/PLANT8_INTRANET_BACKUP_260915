#!/usr/bin/env bash
# 옛 인트라넷 EC2에서 돌아가는 부분. dump-from-ec2.sh가 ssh로 보내 실행한다. 직접 실행할 일은 없다.
#   모드 dump        : 인트라넷 DB를 덤프해 gzip으로 표준 출력에 낸다
#   모드 fingerprint : 지문 SQL(FP_SQL 변수) 결과를 낸다
# DB 접속 정보는 서버의 CodeIgniter 설정(database.php)에서 읽고, 화면·파일에 남기지 않는다.
{ # 스크립트 전체를 먼저 읽고 실행하도록 묶는다(표준 입력으로 받을 때 안전)
set -euo pipefail
MODE="${1:-dump}"
CONF="${INTRANET_DB_CONF:-/var/www/html/application/config/database.php}"
[ -r "$CONF" ] || { echo "설정 파일을 읽을 수 없습니다: $CONF (sudo가 필요하면 SUDO=1)" >&2; exit 2; }
command -v php >/dev/null || { echo "php가 없습니다" >&2; exit 2; }
command -v mysqldump >/dev/null || { echo "mysqldump가 없습니다. Amazon Linux: sudo dnf install -y mariadb105 / Ubuntu: sudo apt install -y mysql-client" >&2; exit 2; }

read_conf() {
  php -r 'define("BASEPATH", 1); define("ENVIRONMENT", "production"); $active_group = "default"; $query_builder = true;
          include $argv[1]; $d = $db[$active_group];
          echo $d[$argv[2]];' "$CONF" "$1"
}
DB_NAME="$(read_conf database)"
TMP="$(mktemp)"
chmod 600 "$TMP"
trap 'rm -f "$TMP"' EXIT
{
  echo "[client]"
  echo "host=$(read_conf hostname)"
  echo "user=$(read_conf username)"
  printf 'password="%s"\n' "$(read_conf password | sed 's/\\/\\\\/g; s/"/\\"/g')"
  echo "default-character-set=utf8mb4"
} > "$TMP"

if [ "$MODE" = "fingerprint" ]; then
  mysql --defaults-extra-file="$TMP" --batch --skip-column-names "$DB_NAME" <<< "$FP_SQL"
  exit 0
fi

# 일관된 시점으로 덤프(--single-transaction), Cloud SQL이 거부하는 DEFINER·GTID·테이블스페이스 구문은 뺀다
# MariaDB 클라이언트(mariadb105)의 mysqldump에는 --set-gtid-purged가 없다. 있을 때만 넣는다(ec2-sync.sh와 같게)
GTID=""; case "$(mysqldump --help 2>/dev/null || true)" in *--set-gtid-purged*) GTID="--set-gtid-purged=OFF" ;; esac
mysqldump --defaults-extra-file="$TMP" --single-transaction --quick --routines --triggers --events \
  $GTID --no-tablespaces --hex-blob --databases "$DB_NAME" \
  | sed -E 's/DEFINER=`[^`]+`@`[^`]+`//g' \
  | gzip -c
exit 0
}
