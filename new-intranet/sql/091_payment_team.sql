-- 팀장 결재를 한 팀. 전사 공통 프로젝트의 페이먼트는 등록자 팀의 팀장이 결재하는데, 그 팀을 적어 둔 곳이 없어
-- 등록자가 팀을 옮기면 이미 결재가 끝난 건까지 새 팀장에게 보이고 결재한 팀에서는 사라졌다.
-- 승인요청·팀장 승인 때 결재할 팀을 적고, 팀장 승인이 난 건의 열람 범위는 이 팀으로 정한다(repo/payments.ts SEE_TEAM_SQL).
CREATE TABLE IF NOT EXISTS app_payment_team (
  pay_num    INT         NOT NULL PRIMARY KEY,
  team       VARCHAR(45) NOT NULL,
  updated_at DATETIME    NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
