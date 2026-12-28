-- 지금 진행 중인 저장(직원 저장 한 번에 한 줄, 끝나면 지운다). src/lib/saveGate.ts
-- 전환을 예약·시작할 때 이미 시작한 저장이 끝났는지 여기서 본다. 끝나기 전에 막으면 그 저장은 명단에도 없이 전환 때 사라진다
CREATE TABLE IF NOT EXISTS app_save_running (
  id          CHAR(36)    NOT NULL PRIMARY KEY,
  started_at  DATETIME    NOT NULL,
  KEY idx_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
