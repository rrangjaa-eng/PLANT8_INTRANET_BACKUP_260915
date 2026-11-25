-- 같은 등록이 두 번 들어오는 것을 막는 한 번용 표 (등록 버튼 연타·두 번 전송)
CREATE TABLE IF NOT EXISTS app_submit_token (
  token       VARCHAR(64) NOT NULL PRIMARY KEY,
  created_at  DATETIME    NOT NULL,
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
