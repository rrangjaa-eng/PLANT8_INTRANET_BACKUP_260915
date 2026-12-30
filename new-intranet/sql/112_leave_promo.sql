-- 연차 사용촉진 문서(12-30 사용자 결정). 규칙은 src/lib/leavePromo.ts, 읽기·쓰기는 src/lib/repo/leavePromo.ts.
-- 보낸 문서는 그때의 이름·팀·일수를 그대로 둔다: 나중에 남은 연차가 바뀌어도 보낸 종이의 내용은 바뀌지 않는다. 그래서 팀 이름을 바꿔도 여기는 고치지 않는다.
-- 일수(q)는 0.25일을 1로 센 정수다. 전환 때 비우지 않는다(cutover.ts CUTOVER_KEEP_LIST).

-- 한 줄 = 한 직원의 한 묶음(부여·사용 기한)의 1차 촉구서 또는 2차 통보서. 유일 열쇠가 같은 문서를 두 번 보내지 못하게 한다.
CREATE TABLE IF NOT EXISTS app_leave_paper (
  id          INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  neo_id      VARCHAR(45)  NOT NULL,
  name        VARCHAR(45)  NOT NULL DEFAULT '',
  team        VARCHAR(45)  NOT NULL DEFAULT '',
  hire_date   DATE         NOT NULL,
  grp         VARCHAR(10)  NOT NULL,               -- 정기 · 첫해 9일 · 첫해 2일
  expires     DATE         NOT NULL,               -- 이 묶음을 쓸 수 있는 마지막 날
  step        TINYINT      NOT NULL,               -- 1 = 촉구서, 2 = 통보서
  doc_year    SMALLINT     NULL,                   -- 문서번호 「촉진 27-0012」. 보낼 때 정한다
  doc_no      INT          NULL,
  granted_q   INT          NOT NULL DEFAULT 0,     -- 보낸 때의 부여·사용
  used_q      INT          NOT NULL DEFAULT 0,
  q           INT          NOT NULL,               -- 1차: 사용하지 않은 연차, 2차: 정하지 않은 연차
  ceo_name    VARCHAR(45)  NOT NULL DEFAULT '',    -- 보낸 때의 대표
  sent_at     DATETIME     NULL,                   -- NULL = 2차에 보낼 날짜만 정해 두고 아직 보내지 않은 것(직원에게 보이지 않는다)
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  mail        VARCHAR(10)  NOT NULL DEFAULT '',    -- 메일 결과(lib/mail MailResult). 비어 있으면 결과를 적지 못한 것
  read_at     DATETIME     NULL,                   -- 직원이 인트라넷에서 받음을 확인한 때
  given_date  DATE         NULL,                   -- 종이로 전달하고 서명받은 날
  given_id    VARCHAR(45)  NULL,
  plan_at     DATETIME     NULL,                   -- 1차에 대한 사용계획서를 제출한(고친) 때
  plan_id     VARCHAR(45)  NULL,                   -- 제출한 사람. 종이로 받은 계획서는 관리팀이 입력한다
  plan_name   VARCHAR(45)  NULL,
  check_at    DATETIME     NULL,                   -- 관리팀이 계획서를 확인한 때. 날짜를 바꾸면 비운다
  check_id    VARCHAR(45)  NULL,
  check_name  VARCHAR(45)  NULL,
  rev         INT          NOT NULL DEFAULT 0,     -- 고칠 때마다 1씩(화면 지문)
  UNIQUE KEY uq_once (neo_id, grp, expires, step),
  UNIQUE KEY uq_doc (doc_year, doc_no),
  CONSTRAINT chk_leave_paper_grp CHECK (grp IN ('정기', '첫해 9일', '첫해 2일')),
  CONSTRAINT chk_leave_paper_step CHECK (step IN (1, 2)),
  CONSTRAINT chk_leave_paper_q CHECK (q > 0),
  CONSTRAINT chk_leave_paper_sent CHECK ((sent_at IS NULL AND step = 2 AND doc_no IS NULL) OR (sent_at IS NOT NULL AND doc_year IS NOT NULL AND doc_no IS NOT NULL)),
  CONSTRAINT chk_leave_paper_plan CHECK (plan_at IS NULL OR step = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 문서의 날짜: 1차에는 직원이 사용계획서로 정한 날, 2차에는 회사가 정한 날. 연차 신청이 아니므로 남은 연차는 줄지 않는다.
CREATE TABLE IF NOT EXISTS app_leave_paper_day (
  paper_id  INT   NOT NULL,
  day       DATE  NOT NULL,
  q         INT   NOT NULL,
  PRIMARY KEY (paper_id, day),
  KEY idx_day (day),
  CONSTRAINT fk_leave_paper_day FOREIGN KEY (paper_id) REFERENCES app_leave_paper (id) ON DELETE RESTRICT,
  CONSTRAINT chk_leave_paper_day_q CHECK (q BETWEEN 1 AND 4)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
