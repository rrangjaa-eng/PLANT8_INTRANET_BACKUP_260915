-- 연차·휴가 장부와 신청(12-30 사용자 결정). 규칙은 src/lib/leaveRules.ts 한 곳, 읽기·쓰기는 src/lib/repo/leave.ts.
-- 직원 표(fone_member)에 칸을 더하지 않고 app_ 표에 둔다: 직원 표는 예전 인트라넷 자료 가져오기와 전환이 통째로 맞춘다. 직원은 다시 쓰이지 않는 아이디로 가리킨다.
-- 남은 연차는 적지 않는다: 들어온 것(app_leave_lot)과 나간 것(공제, app_leave_day)에서 늘 다시 센다(leaveRules.settle).
-- 일수(q)는 모두 0.25일을 1로 센 정수다. 전환 때 비우지 않는다(cutover.ts CUTOVER_KEEP_LIST).

-- 직원마다 한 줄. 입사일은 예전 인트라넷에 없어 관리팀이 입력한다(fone_member.enter_date 는 마지막 로그인이다).
CREATE TABLE IF NOT EXISTS app_leave_member (
  neo_id      VARCHAR(45)  NOT NULL PRIMARY KEY,
  hire_date   DATE         NOT NULL,
  start_date  DATE         NULL,                   -- 남은 일수를 처음 입력한 기준일. 이날까지 생긴 연차는 그 입력에 들어 있어 다시 부여하지 않는다
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 장부: 부여·처음 입력·회사 추가·공제. 지우거나 고치지 않고 반대 줄을 더해 바로잡는다(메모만 고친다).
CREATE TABLE IF NOT EXISTS app_leave_lot (
  id          INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  neo_id      VARCHAR(45)  NOT NULL,
  kind        VARCHAR(10)  NOT NULL,               -- 부여 · 시작 · 추가 · 공제
  grant_key   VARCHAR(20)  NULL,                   -- 부여·시작이 두 번 들어가지 않게(Y2027 · M3 · S2027-12-31)
  from_date   DATE         NOT NULL,               -- 쓸 수 있는 첫날. 공제는 공제한 날
  to_date     DATE         NOT NULL,               -- 쓸 수 있는 마지막 날. 공제는 from_date 와 같다
  q           INT          NOT NULL,
  reason      VARCHAR(200) NOT NULL DEFAULT '',    -- 추가·공제는 반드시 있다
  memo        VARCHAR(300) NOT NULL DEFAULT '',    -- 관리팀 메모(관리팀·대표만 본다)
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL,
  UNIQUE KEY uq_grant (neo_id, grant_key),
  CONSTRAINT chk_leave_lot_kind CHECK (kind IN ('부여', '시작', '추가', '공제')),
  CONSTRAINT chk_leave_lot_q CHECK (q > 0),
  CONSTRAINT chk_leave_lot_days CHECK (to_date >= from_date AND (kind <> '공제' OR to_date = from_date)),
  CONSTRAINT chk_leave_lot_reason CHECK (kind NOT IN ('추가', '공제') OR reason <> '')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 신청. 지금 누구 차례인지는 적지 않는다: 구분과 지금 팀장에서 정한다(leaveRules.turnOf). 팀장이 바뀌거나 없어져도 멈추지 않는다.
CREATE TABLE IF NOT EXISTS app_leave_request (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  neo_id        VARCHAR(45)  NOT NULL,
  name          VARCHAR(45)  NOT NULL DEFAULT '',  -- 신청한 때의 이름(신청서에 적는다)
  team          VARCHAR(45)  NOT NULL DEFAULT '',  -- 신청한 때의 팀. 팀 이름을 바꾸면 함께 바뀐다(members.renameSubteam)
  kind          VARCHAR(10)  NOT NULL,
  start_date    DATE         NOT NULL,
  end_date      DATE         NOT NULL,
  start_time    TIME         NULL,                 -- 반반차만
  reason        VARCHAR(300) NOT NULL DEFAULT '',
  status        VARCHAR(4)   NOT NULL DEFAULT '대기',
  late          TINYINT      NOT NULL DEFAULT 0,   -- 1 = 사후 신청(신청한 날보다 앞선 날짜)
  left_q        INT          NULL,                 -- 신청한 때 셈한 신청 뒤 남은 연차. 연차 구분만(신청서에 적는다)
  lead_id       VARCHAR(45)  NULL,
  lead_name     VARCHAR(45)  NULL,
  lead_at       DATETIME     NULL,
  ceo_id        VARCHAR(45)  NULL,
  ceo_name      VARCHAR(45)  NULL,
  ceo_at        DATETIME     NULL,
  end_id        VARCHAR(45)  NULL,                 -- 반려하거나 취소한 사람
  end_name      VARCHAR(45)  NULL,
  end_at        DATETIME     NULL,
  end_reason    VARCHAR(300) NOT NULL DEFAULT '',  -- 반려 사유
  memo          VARCHAR(300) NOT NULL DEFAULT '',  -- 관리팀 메모(관리팀·대표만 본다)
  created_at    DATETIME     NOT NULL,
  updated_at    DATETIME     NOT NULL,
  KEY idx_who (neo_id, start_date),
  KEY idx_days (start_date, end_date),
  KEY idx_status (status),
  CONSTRAINT chk_leave_req_kind CHECK (kind IN ('연차', '오전 반차', '오후 반차', '반반차', '재택', '병가', '경조휴가', '기타휴가')),
  CONSTRAINT chk_leave_req_status CHECK (status IN ('대기', '승인', '반려', '취소')),
  CONSTRAINT chk_leave_req_days CHECK (end_date >= start_date),
  CONSTRAINT chk_leave_req_end CHECK (status <> '반려' OR end_reason <> '')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 신청마다 실제로 쉬는 날(주말·공휴일을 뺀 날). 신청한 때의 휴일로 세고, 나중에 휴일을 추가·수정·삭제하면 그 저장에서 함께 다시 센다(src/lib/repo/leaveRecount.ts).
CREATE TABLE IF NOT EXISTS app_leave_day (
  request_id  INT   NOT NULL,
  day         DATE  NOT NULL,
  q           INT   NOT NULL,                      -- 그날 쉬는(재택은 재택하는) 몫. 하루가 4
  PRIMARY KEY (request_id, day),
  KEY idx_day (day),
  CONSTRAINT fk_leave_day_request FOREIGN KEY (request_id) REFERENCES app_leave_request (id) ON DELETE RESTRICT,
  CONSTRAINT chk_leave_day_q CHECK (q BETWEEN 1 AND 4)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
