-- 시스템 설정: 경영관리가 「시스템 설정」 화면에서 바꾸는 값 (없는 키는 코드의 기본값을 쓴다)
CREATE TABLE IF NOT EXISTS app_setting (
  k           VARCHAR(64)  NOT NULL PRIMARY KEY,
  v           TEXT         NOT NULL,
  updated_at  DATETIME     NOT NULL,
  updated_by  VARCHAR(45)  NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 설정을 누가 언제 무엇에서 무엇으로 바꿨는지 (비밀번호 값은 남기지 않는다)
CREATE TABLE IF NOT EXISTS app_setting_log (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  k           VARCHAR(64)  NOT NULL,
  old_v       TEXT         NULL,
  new_v       TEXT         NULL,
  actor_id    VARCHAR(45)  NOT NULL,
  actor_name  VARCHAR(45)  NULL,
  created_at  DATETIME     NOT NULL,
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
