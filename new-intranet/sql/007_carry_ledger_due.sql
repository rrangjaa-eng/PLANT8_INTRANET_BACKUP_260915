-- 이월·지급예정일·회계 원장 대조표. 옛 표는 건드리지 않고 app_ 표에 따로 둔다.
-- 자동 가져오기(scripts/syncMerge.ts)는 app_ 표에 값을 넣지 않고, 가져온 뒤 tidyAfterMerge 규칙대로 정리된다
-- (없어진 프로젝트·페이먼트에 붙은 이월·지급예정일, 반려된 요청의 지급예정일, 행사일이 바뀌어 풀린 이월을 치운다. 대조표는 지우지 않는다).

-- 지급예정일: 관리팀이 지급요청을 승인하면서 적고, 승인 뒤에도 고친다.
CREATE TABLE IF NOT EXISTS app_payment_due (
  pay_num    INT         NOT NULL PRIMARY KEY,
  due_date   DATE        NOT NULL,
  updated_by VARCHAR(45) NOT NULL DEFAULT '',
  updated_at DATETIME    NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 프로젝트 이월: to_year 가 있으면 그 해의 프로젝트 목록·합계에 나온다(번호·행사일은 그대로).
-- kept_year 는 이월 후보에서 「올해에 둠」으로 확인한 해.
CREATE TABLE IF NOT EXISTS app_project_carry (
  pro_num    INT         NOT NULL PRIMARY KEY,
  to_year    INT         NULL,
  kept_year  INT         NULL,
  by_id      VARCHAR(45) NOT NULL DEFAULT '',
  by_name    VARCHAR(45) NOT NULL DEFAULT '',
  updated_at DATETIME    NOT NULL,
  KEY idx_to_year (to_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 회계 원장 대조표: 관리팀이 프로젝트마다 적는 그 해의 회계 원장 매출·비용. 적은 프로젝트만 대조표에 나온다.
CREATE TABLE IF NOT EXISTS app_ledger (
  pro_num    INT          NOT NULL,
  year       INT          NOT NULL,
  sales      BIGINT       NULL,
  cost       BIGINT       NULL,
  memo       VARCHAR(300) NOT NULL DEFAULT '',
  by_id      VARCHAR(45)  NOT NULL DEFAULT '',
  by_name    VARCHAR(45)  NOT NULL DEFAULT '',
  updated_at DATETIME     NOT NULL,
  PRIMARY KEY (pro_num, year),
  KEY idx_year (year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
