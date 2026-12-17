-- 실행한 sql/ 파일 기록. 파일마다 한 번만 실행한다(src/lib/schema.ts applySchema).
CREATE TABLE IF NOT EXISTS app_migration (
  file       VARCHAR(100) NOT NULL PRIMARY KEY,
  applied_at DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
