-- 프로젝트 등록자가 「내 행사 아님」으로 떼어 낸 법인카드 사용 내역. 줄이 있으면 카드 사용을 등록한 사람이 맞는 프로젝트를 다시 골라야 한다.
-- 떼어 내면 CARD_USED.event_num 이 비므로, 어느 프로젝트에 붙어 있었는지는 여기 적어 둔다. 프로젝트를 다시 고르거나 내역을 지우면 이 줄도 지운다.
CREATE TABLE IF NOT EXISTS app_card_return (
  card_use_num INT          NOT NULL PRIMARY KEY,   -- CARD_USED.num
  pro_num      INT          NOT NULL,               -- 떼기 전 프로젝트 번호
  project_name VARCHAR(200) NOT NULL DEFAULT '',
  returned_at  DATETIME     NOT NULL,
  returned_by  VARCHAR(45)  NOT NULL DEFAULT ''     -- 떼어 낸 사람(그 프로젝트 등록자)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
