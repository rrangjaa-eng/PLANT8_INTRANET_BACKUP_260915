-- 연차 입사일을 처음 입력한 날. 이 메뉴에서 세기 시작한 날이라 처음 한 번만 적고 바꾸지 않는다(남은 일수의 기준일이 있으면 그날이 먼저다)
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_member' AND COLUMN_NAME = 'first_on'), 'DO 0',
  'ALTER TABLE app_leave_member ADD COLUMN first_on DATE NULL AFTER start_date');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
UPDATE app_leave_member SET first_on = DATE(updated_at) WHERE first_on IS NULL;
