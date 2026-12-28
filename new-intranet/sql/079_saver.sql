-- 직원마다 마지막으로 저장을 시작한 때(한 사람 한 줄). src/lib/saveGate.ts 가 저장을 시작하기 전에 적는다.
-- 전환 예약 화면의 「최근 저장한 사람」이 변경 기록과 함께 본다: 저장은 됐는데 변경 기록만 못 남긴 사람도 빠지지 않게
CREATE TABLE IF NOT EXISTS app_saver (
  actor_id    VARCHAR(45)  NOT NULL PRIMARY KEY,
  actor_name  VARCHAR(45)  NULL,
  at          DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
