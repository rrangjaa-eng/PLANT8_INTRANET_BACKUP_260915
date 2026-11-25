-- 프로젝트 번호 발번 기록: 해(앞 두 자리)마다 지금까지 내준 가장 큰 번호.
-- 프로젝트를 지워도 이 값은 내려가지 않으므로 지운 번호가 다시 나오지 않는다.
CREATE TABLE IF NOT EXISTS app_project_code_seq (
  prefix      VARCHAR(6) NOT NULL PRIMARY KEY,
  last_no     INT        NOT NULL,
  updated_at  DATETIME   NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
