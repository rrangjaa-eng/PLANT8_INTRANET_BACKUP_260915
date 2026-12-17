-- 페이먼트에 묶은 견적 줄 (2026-12-17 다른 분야 I-04). 「이 줄을 담은 페이먼트」 찾기와 줄 순서는 이 표로만 읽는다(src/lib/repo/paymentLines.ts).
-- 예전엔 QUOTATION_PAYMENT.quo_num 의 쉼표 글(「12,13」)을 FIND_IN_SET 으로 찾아, 색인을 못 쓰고 지운 줄을 가리켜도 막을 수 없었다.
-- quo_num 은 예전 인트라넷 모양 그대로 함께 적는다(가져오기가 그 칸으로 들어오므로). 이 표는 그 칸에서 다시 만들 수 있고(rebuildPaymentLines),
-- 새로 쓸 때는 setPaymentLines 한 곳에서 둘을 같은 트랜잭션에 적는다. 연결 제약(없는 페이먼트·줄을 가리키지 못함)은 전환 뒤에 건다(src/lib/constraints.ts).
CREATE TABLE IF NOT EXISTS app_payment_line (
  pay_num  INT      NOT NULL,
  line_num INT      NOT NULL,
  pos      SMALLINT NOT NULL,
  PRIMARY KEY (pay_num, line_num),
  KEY line_num (line_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
