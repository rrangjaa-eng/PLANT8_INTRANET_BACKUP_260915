-- 새 인트라넷에서 지운 예전 인트라넷 프로젝트의 번호(pro_num).
-- 15분 가져오기가 지운 프로젝트를 다시 넣지 않게 하는 데만 쓴다. 전환 때는 비우고, 지운 프로젝트도 예전 자료대로 되살린다(결정 2026-12-29).
CREATE TABLE IF NOT EXISTS app_project_gone (
  pro_num       INT          NOT NULL PRIMARY KEY,
  project_name  VARCHAR(500) NULL,
  noted_at      DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
