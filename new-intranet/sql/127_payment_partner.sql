-- 페이먼트의 업체 번호(fone_partners.num). 페이먼트에는 업체명 글자만 있어, 업체명을 바꾸면 예전 이름으로 올린 페이먼트가
-- 「등록 계좌와 다름」으로 보이고 새 이름으로 찾아지지 않았다. 페이먼트에 적힌 업체명은 바꾸지 않는다(2026-12-28 결정).
-- com_name 은 이을 때 페이먼트에 적혀 있던 업체명 그대로다: 예전 인트라넷에서 업체를 바꿔 들어오면 지금 글자와 달라져 쓰지 않는다.
-- 적는 곳: 페이먼트 저장, 업체명을 바꾸는 저장, 자동 가져오기 회차 끝과 db:migrate(예전 자료. 이름이 정확히 한 등록과 맞는 것만). 모두 src/lib/repo/paymentPartner.ts
CREATE TABLE IF NOT EXISTS app_payment_partner (
  pay_num     INT          NOT NULL PRIMARY KEY,
  partner_num INT          NOT NULL,
  com_name    VARCHAR(100) NOT NULL,
  updated_at  DATETIME     NOT NULL,
  KEY partner_num (partner_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
