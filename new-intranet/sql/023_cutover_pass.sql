-- 전환 직전 예전 인트라넷 비밀번호 칸의 지문(SHA-256, 글자 그대로는 남기지 않는다) (코덱스 검토 12-17).
-- 전환은 덤프로 옛 표를 갈아 끼운 뒤 이 지문과 견주어 「마지막 가져오기 뒤 예전 인트라넷에서 비밀번호를 바꾼 직원」만 맞춘다.
-- 비교 기준을 fone_member.neo_pass 에서 바로 읽으면, 전환이 그 칸을 비운 뒤 멈췄다가 다시 예약할 때 견줄 값이 없어 그 사이 바뀐 비밀번호를 놓친다.
-- 직원마다 「지금 비밀번호 해시가 반영한 예전 인트라넷 값」의 지문을 적고, 멈춘 전환을 다시 할 때는 이어 쓴다. 적고 고치는 규칙은 scripts/sync-job.ts notePasswordsBefore 머리말.
CREATE TABLE IF NOT EXISTS app_cutover_pass (
  neo_id   VARCHAR(100) NOT NULL,
  pass_sha CHAR(64)     NOT NULL,
  PRIMARY KEY (neo_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
