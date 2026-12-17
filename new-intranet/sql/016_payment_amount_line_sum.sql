-- app_payment_amount.line_sum: 009 보다 먼저 만들어진 표에는 이 칸이 없다(예전에는 서버가 켤 때마다 확인해 더했다).
-- 이미 있으면 아무것도 하지 않는다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_payment_amount' AND COLUMN_NAME = 'line_sum'),
  'DO 0', 'ALTER TABLE app_payment_amount ADD COLUMN line_sum BIGINT NULL');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
