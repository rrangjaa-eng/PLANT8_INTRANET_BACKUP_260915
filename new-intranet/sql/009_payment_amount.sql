-- 지급요청서에서 확정한 공급가·세액. 옛 표에는 지급 금액과 세금 구분만 있어, 손으로 고친 공급가·세액을 따로 둔다.
-- (없으면 실행가 합계와 세금 구분으로 계산한 값을 보여 준다)
CREATE TABLE IF NOT EXISTS app_payment_amount (
  pay_num    INT      NOT NULL PRIMARY KEY,
  supply     BIGINT   NOT NULL,
  tax_amount BIGINT   NOT NULL DEFAULT 0,
  line_sum   BIGINT   NULL,               -- 저장할 때 묶인 줄의 실행가 합계. 그 뒤 줄이 바뀌었는지 가린다 (src/lib/schema.ts 가 옛 표에 더한다)
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
