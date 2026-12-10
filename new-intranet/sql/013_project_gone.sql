-- 새 인트라넷에서 지운 예전 인트라넷 프로젝트의 번호(pro_num).
-- 15분 가져오기는 지운 줄을 다시 넣지 않지만, 전환 때는 예전 자료로 통째로 바꾸므로 이 표를 보고 다시 지운다 (사용자 결정 2026-12-10).
CREATE TABLE IF NOT EXISTS app_project_gone (
  pro_num       INT          NOT NULL PRIMARY KEY,
  project_name  VARCHAR(500) NULL,
  noted_at      DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
