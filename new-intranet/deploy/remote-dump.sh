#!/usr/bin/env bash
# 옛 인트라넷 EC2에서 돌아가는 부분. dump-from-ec2.sh가 ec2-dump-lib.sh(덤프 방법 한 곳)를 앞에 붙여 ssh로 보내 실행한다. 직접 실행할 일은 없다.
#   모드 dump        : 인트라넷 DB를 덤프해 gzip으로 표준 출력에 낸다
#   모드 fingerprint : 지문 SQL(FP_SQL 변수) 결과를 낸다
# DB 접속 정보는 서버의 CodeIgniter 설정(database.php)에서 읽고, 화면·파일에 남기지 않는다.
{ # 스크립트 전체를 먼저 읽고 실행하도록 묶는다(표준 입력으로 받을 때 안전)
set -euo pipefail
MODE="${1:-dump}"
CONF="$(ec2_find_conf)" || { echo "인트라넷 DB 설정 파일(database.php)을 찾지 못했습니다(INTRANET_DB_CONF로 줄 수 있음, sudo가 필요하면 SUDO=1)" >&2; exit 2; }
command -v php >/dev/null || { echo "php가 없습니다" >&2; exit 2; }
command -v mysqldump >/dev/null || { echo "mysqldump가 없습니다. Amazon Linux: sudo dnf install -y mariadb105 / Ubuntu: sudo apt install -y mysql-client" >&2; exit 2; }

DB_NAME="$(ec2_read_conf "$CONF" database)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ec2_mycnf "$CONF" "$TMP/my.cnf"

if [ "$MODE" = "fingerprint" ]; then
  ec2_fingerprint "$TMP/my.cnf" "$DB_NAME" <<< "$FP_SQL"
  exit 0
fi
ec2_dump "$TMP/my.cnf" "$DB_NAME" "$TMP/err" || { grep -v -i password "$TMP/err" >&2; exit 3; }
exit 0
}
