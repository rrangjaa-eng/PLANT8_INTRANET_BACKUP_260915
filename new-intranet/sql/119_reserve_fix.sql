-- 리저브 사용액 정정(결정 2026-12-31): 대표가 완료 승인한 뒤 관리팀이 금액을 고친 사용 내역.
-- was_amount: 대표가 승인할 때의 금액(고친 적이 없거나 승인한 금액으로 되돌렸으면 NULL), fix_why: 마지막 정정 사유
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_reserve_use' AND COLUMN_NAME = 'was_amount'), 'DO 0',
  'ALTER TABLE app_reserve_use ADD COLUMN was_amount BIGINT NULL AFTER amount, ADD COLUMN fix_why VARCHAR(300) NOT NULL DEFAULT '''' AFTER basis');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
