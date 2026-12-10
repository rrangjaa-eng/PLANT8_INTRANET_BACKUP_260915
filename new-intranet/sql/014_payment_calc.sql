-- 세금 구분의 식·이름을 바꾸기 직전에, 그때까지의 식으로 계산한 「실행가 기준 지급 금액」을 적어 둔다.
-- 식을 바꿔도 이미 올린·결재한 페이먼트의 「실행가와 다름」 표시와 금액 다시 채우기가 달라지지 않게 한다.
-- 묶인 줄의 실행가 합계(line_sum)가 그 뒤 바뀌었거나 페이먼트를 다시 저장하면 이 기록은 쓰지 않고 지금 식으로 계산한다.
CREATE TABLE IF NOT EXISTS app_payment_calc (
  pay_num   INT      NOT NULL PRIMARY KEY,
  line_sum  BIGINT   NOT NULL,
  calc_pay  BIGINT   NOT NULL,
  frozen_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
