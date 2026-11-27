-- 사용 중지한 보유 법인카드. 줄이 있으면 그 카드는 「사용 중지」다(없으면 사용 중).
-- 옛 표 fone_card 에 칸을 더하지 않고 따로 둔다(옛 자료 가져오기가 fone_card 를 그대로 맞추기 때문).
-- 사용 내역(CARD_USED)은 건드리지 않는다. 중지한 카드는 사용 등록 화면의 카드 선택에서만 빠진다.
CREATE TABLE IF NOT EXISTS app_card_off (
  card_id  INT          NOT NULL PRIMARY KEY,   -- fone_card.num
  off_at   DATETIME     NOT NULL,
  off_by   VARCHAR(45)  NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
