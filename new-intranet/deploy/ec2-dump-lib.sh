# 옛 인트라넷 EC2에서 DB를 덤프하는 방법 한 곳(G4-16). 직접 실행하지 않는다.
# 쓰는 곳: ec2-sync.sh(15분 자동 올리기), ec2-dump-upload.sh(처음 옮길 때), remote-dump.sh(PC에서 ssh로).
# 세 곳에 이 파일 내용이 그대로 붙어 EC2로 간다(setup-sync.sh·prepare-ec2-upload.sh는 정해 둔 빈칸 자리에 넣고, dump-from-ec2.sh는 앞에 붙여 보낸다).
# DB 비밀번호는 EC2의 CodeIgniter 설정(database.php)에서만 읽고 화면·파일에 남기지 않는다(임시 접속 파일은 600, 끝나면 지움).

# 인트라넷 DB 설정 파일 찾기(INTRANET_DB_CONF가 있으면 그것)
ec2_find_conf() {
  local c
  if [ -n "${INTRANET_DB_CONF:-}" ]; then echo "$INTRANET_DB_CONF"; return 0; fi
  for c in /var/www/html/application/config/database.php /var/www/*/application/config/database.php /home/*/*/application/config/database.php; do
    [ -r "$c" ] && grep -q "PLANT8_INTRANET" "$c" 2>/dev/null && { echo "$c"; return 0; }
  done
  return 1
}
# 설정 값 하나 읽기: ec2_read_conf <설정 파일> <database|hostname|username|password>
ec2_read_conf() {
  php -r 'define("BASEPATH", 1); define("ENVIRONMENT", "production"); $active_group = "default"; $query_builder = true;
          include $argv[1]; echo $db[$active_group][$argv[2]];' "$1" "$2"
}
# mysql 접속 파일 만들기: ec2_mycnf <설정 파일> <만들 파일>
ec2_mycnf() {
  ( umask 077
    { echo "[client]"
      echo "host=$(ec2_read_conf "$1" hostname)"
      echo "user=$(ec2_read_conf "$1" username)"
      printf 'password="%s"\n' "$(ec2_read_conf "$1" password | sed 's/\\/\\\\/g; s/"/\\"/g')"
      echo "default-character-set=utf8mb4"
    } > "$2" )
}
# 지문(표마다 줄 수·내용 확인값): ec2_fingerprint <접속 파일> <DB 이름> < 지문 SQL
ec2_fingerprint() { mysql --defaults-extra-file="$1" --batch --skip-column-names "$2"; }
# 덤프를 gzip으로 표준 출력에: ec2_dump <접속 파일> <DB 이름> <오류 기록 파일>
#  - InnoDB라 --single-transaction이면 잠금 없이 한 시점으로 뜬다. 낮은 우선순위로 돌린다
#  - --skip-dump-date: 내용이 같으면 파일도 같게(15분 자동 올리기가 '변경 없음'을 이것으로 안다)
#  - Cloud SQL이 거부하는 DEFINER는 표·트리거·루틴·뷰 정의 줄(/*! 또는 CREATE로 시작)에서만 지운다.
#    mysqldump(MySQL 8.0·MariaDB 클라이언트 모두)에는 DEFINER를 빼는 옵션이 없다. 자료 줄(INSERT)은 손대지 않는다
#  - MariaDB 클라이언트(mariadb105)의 mysqldump에는 --set-gtid-purged가 없다. 있을 때만 넣는다
ec2_dump() {
  local gtid="" low=(nice -n 19)
  case "$(mysqldump --help 2>/dev/null || true)" in *--set-gtid-purged*) gtid="--set-gtid-purged=OFF" ;; esac
  command -v ionice >/dev/null 2>&1 && low+=(ionice -c3)
  "${low[@]}" mysqldump --defaults-extra-file="$1" --single-transaction --quick --routines --triggers --events \
    $gtid --no-tablespaces --hex-blob --skip-dump-date --databases "$2" 2>"$3" \
    | sed -E '/^(\/\*!|CREATE)/ s/DEFINER=`[^`]+`@`[^`]+`//g' | gzip -n -c
}
