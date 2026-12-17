-- 페이먼트에서 확정한 공급가·세액(app_payment_amount)이 어느 지급 금액·세금 구분에 맞춘 값인지 함께 적는다 (K2-06).
-- 가져오기가 예전 인트라넷에서 바뀐 지급 금액·세금 구분을 옛 표(QUOTATION_PAYMENT)에 들이면 이 값과 달라진다.
-- 그때는 확정한 공급가·세액을 보이지 않고(repo/payments.paymentAmount), 가져온 뒤 정리(scripts/syncMerge.tidyAfterMerge)가 지운다.
-- 판단은 src/lib/paymentTables.ts amountMatchSql 하나.
-- 이미 있는 줄은 지금 옛 표의 값으로 채운다(지금까지는 맞는 값이었다고 본다. 마이그레이션은 한 번만 돈다).
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_payment_amount' AND COLUMN_NAME = 'pay_money'),
  'DO 0', 'ALTER TABLE app_payment_amount ADD COLUMN pay_money VARCHAR(45) NULL, ADD COLUMN tax VARCHAR(45) NULL');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'QUOTATION_PAYMENT'),
  'UPDATE app_payment_amount x JOIN QUOTATION_PAYMENT q ON q.num = x.pay_num SET x.pay_money = q.pay_money, x.tax = q.tax',
  'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
