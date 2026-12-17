-- QUOTATION_PAYMENT.quo_num(한 요청서에 묶은 줄 번호를 쉼표로 잇는 칸)을 255자로. 예전 인트라넷 표는 45자라 7자리 번호가 5줄까지만 들어간다.
-- 옛 표를 다시 들이면(전환·REIMPORT) 원래 폭으로 돌아오므로 applySchema 가 매번 끝에 widenOldColumns 로 다시 맞춘다. 폭은 schema.ts QUO_NUM_LEN 과 같게.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'QUOTATION_PAYMENT' AND COLUMN_NAME = 'quo_num' AND CHARACTER_MAXIMUM_LENGTH < 255),
  'ALTER TABLE QUOTATION_PAYMENT MODIFY quo_num VARCHAR(255) DEFAULT NULL', 'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
