-- 행사의 시작·종료 시간과, 행사·캘린더 일정에 참여하는 직원(12-30 사용자 요청). 읽기·쓰기는 src/lib/repo/eventExtra.ts.
-- 행사일 원본은 예전 인트라넷과 같이 쓰는 fone_project 라 거기에 칸을 더하지 않고 따로 둔다(sql/107 과 같은 까닭).
--   시간·참여 직원이 없으면 행을 두지 않는다. 프로젝트·일정을 지우면 함께 지운다.
--   직원은 아이디만 적는다: 이름을 적어 두면 이름이나 팀이 바뀔 때 어긋난다.
--   전환 때는 새 인트라넷에서만 만든 프로젝트의 것만 비운다(cutover.ts CUTOVER_WIPE). 캘린더 일정의 참여 직원은 일정과 함께 남는다.
CREATE TABLE IF NOT EXISTS app_project_time (
  pro_num    INT      NOT NULL PRIMARY KEY,
  start_time TIME     NULL,
  end_time   TIME     NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_project_member (
  pro_num INT         NOT NULL,
  neo_id  VARCHAR(45) NOT NULL,
  PRIMARY KEY (pro_num, neo_id),
  KEY idx_who (neo_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_calendar_member (
  cal_id INT         NOT NULL,
  neo_id VARCHAR(45) NOT NULL,
  PRIMARY KEY (cal_id, neo_id),
  KEY idx_who (neo_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
