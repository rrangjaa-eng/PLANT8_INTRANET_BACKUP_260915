-- 계산서 항목마다 적는 「발행처」와 「메모」(사용자 결정 2026-12-30: 발행처는 직접 입력, 메모는 금액과 다른 칸).
-- 계산서 원본(금액·발행일)은 예전 인트라넷과 같이 쓰는 fone_project 의 두 칸이라 거기에 칸을 더하지 않고 따로 둔다.
--   items: 저장할 때의 항목 전부 [{money, date, issuer, memo}]. 금액·발행일은 어느 항목의 것인지 찾는 데만 쓴다:
--   예전 인트라넷에서 항목을 고치거나 지워 가져오면 차례가 달라져, 차례만으로 붙이면 남의 발행처가 붙는다(src/lib/invoices.ts attachExtra).
--   발행처·메모가 하나도 없으면 행을 두지 않는다. 프로젝트를 지우면 함께 지우고, 전환 때는 다른 시험 자료와 같이 비운다.
CREATE TABLE IF NOT EXISTS app_invoice_extra (
  pro_num INT NOT NULL,
  items MEDIUMTEXT NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (pro_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
