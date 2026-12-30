-- 캘린더에 직접 추가한 일정·공지·휴일(12-30 사용자 요청). 규칙은 src/lib/calendarRules.ts 한 곳, 읽기·쓰기는 src/lib/repo/calendar.ts.
-- 행사일은 여기 적지 않는다: 프로젝트(fone_project.project_date)를 그대로 읽어 보인다. 복사해 두면 행사일을 고칠 때 어긋난다.
-- 법정 공휴일·대체공휴일도 적지 않는다: src/lib/holidays.ts 가 계산한다. 여기의 「휴일」은 관리팀이 추가한 임시공휴일·회사 휴일이다.
-- 전환 때 비우지 않는다(cutover.ts CUTOVER_KEEP_LIST).
CREATE TABLE IF NOT EXISTS app_calendar (
  id          INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind        VARCHAR(10)  NOT NULL,               -- 일정 · 공지(관리팀·대표) · 휴일(관리팀)
  title       VARCHAR(100) NOT NULL,
  start_date  DATE         NOT NULL,
  end_date    DATE         NOT NULL,               -- 하루면 시작일과 같다
  start_time  TIME         NULL,                   -- 비면 종일
  end_time    TIME         NULL,
  team        VARCHAR(45)  NOT NULL DEFAULT '',    -- 등록한 사람의 그때 팀(roles.roleTeam). 팀 이름을 바꾸면 함께 바뀐다(members.renameSubteam)
  pro_num     INT          NULL,                   -- 관련 행사(fone_project.pro_num). 프로젝트를 지우면 비운다
  memo        VARCHAR(500) NOT NULL DEFAULT '',
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL,
  updated_at  DATETIME     NOT NULL,
  KEY idx_days (start_date, end_date),
  KEY idx_pro (pro_num),
  CONSTRAINT chk_calendar_kind CHECK (kind IN ('일정', '공지', '휴일')),
  CONSTRAINT chk_calendar_days CHECK (end_date >= start_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
