-- 시스템이 넣은 조정 항목의 표시(항목 번호 → 어느 페이먼트 때문인지). 금액 정정 조정은 사람이 비고에 적은 글이 아니라 이 표로 알아본다:
-- 글로 알아보면 관리팀이 직접 넣은 환불까지 자동으로 넣은 것으로 보고 되돌렸다. 적는 곳은 src/lib/repo/paymentAdjust.ts 하나다.
CREATE TABLE IF NOT EXISTS app_line_auto (
  num     INT NOT NULL PRIMARY KEY,
  pay_num INT NOT NULL,
  KEY pay_num (pay_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
