-- 시스템 설정: 관리팀이 「시스템 설정」 화면에서 바꾸는 값 (없는 키는 코드의 기본값을 쓴다)
CREATE TABLE IF NOT EXISTS app_setting (
  k           VARCHAR(64)  NOT NULL PRIMARY KEY,
  v           TEXT         NOT NULL,
  updated_at  DATETIME     NOT NULL,
  updated_by  VARCHAR(45)  NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
