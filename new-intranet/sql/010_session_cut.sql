-- 로그인 끊기: 비밀번호를 바꾸거나 로그인을 막으면 그 시각을 적어 두고, 그보다 먼저 로그인한 기기는 다시 로그인하게 한다.
-- (없으면 비밀번호를 바꿔도, 막았다가 풀어도 이미 로그인된 기기가 로그인 유지 시간만큼 그대로 쓸 수 있다)
CREATE TABLE IF NOT EXISTS app_session_cut (
  neo_id  VARCHAR(45) NOT NULL PRIMARY KEY,
  cut_at  BIGINT      NOT NULL            -- 1970년부터의 초. 이 시각보다 먼저 받은 로그인은 무효
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
