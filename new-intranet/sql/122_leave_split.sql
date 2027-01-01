-- 병가 한 번에서 휴일이 바뀌어 새로 나뉜 건인가(repo/leaveRecount). 다시 휴일이 되어 0일이 되면 이 건만 없앤다: 직원이 신청한 건은 0일이 되어도 남긴다
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'split'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN split TINYINT NOT NULL DEFAULT 0 AFTER sick');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
