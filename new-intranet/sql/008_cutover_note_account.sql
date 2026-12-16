-- 전환 예약(한 줄), 지급희망일 사유, 업체·지급요청서의 나눈 계좌.
-- 예전에는 코드가 처음 쓸 때 따로 만들던 표다. 표 정의는 이 폴더에만 둔다.
CREATE TABLE IF NOT EXISTS app_cutover (
  id             TINYINT       NOT NULL PRIMARY KEY,
  status         VARCHAR(12)   NOT NULL,          -- requested | running | done | failed | broken | canceled
  requested_by   VARCHAR(45)   NULL,
  requested_name VARCHAR(45)   NULL,
  requested_at   DATETIME      NULL,
  started_at     DATETIME      NULL,
  finished_at    DATETIME      NULL,
  message        VARCHAR(1000) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_payment_note (
  pay_num     INT          NOT NULL PRIMARY KEY,
  date_reason VARCHAR(200) NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_partner_account (
  partner_num INT          NOT NULL PRIMARY KEY,
  bank        VARCHAR(30)  NOT NULL DEFAULT '',
  account_no  VARCHAR(40)  NOT NULL DEFAULT '',
  holder      VARCHAR(100) NOT NULL DEFAULT '',
  raw         VARCHAR(100) NULL,
  sure        TINYINT      NOT NULL DEFAULT 0,
  note        VARCHAR(100) NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_payment_account (
  pay_num     INT          NOT NULL PRIMARY KEY,
  bank        VARCHAR(30)  NOT NULL DEFAULT '',
  account_no  VARCHAR(40)  NOT NULL DEFAULT '',
  holder      VARCHAR(100) NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
