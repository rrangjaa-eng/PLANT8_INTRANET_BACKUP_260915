-- 병가로 신청한 것인가(sick = 1). 병가는 남은 연차부터 채우므로 구분이 「연차」인 줄에도 병가 사유가 적힌다. 변경 기록에 사유 원문을 남기지 않을 신청을 이 칸으로 안다(12-31 사용자 결정).
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'sick'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN sick TINYINT NOT NULL DEFAULT 0 AFTER kind');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
UPDATE app_leave_request SET sick = 1 WHERE kind = '병가' AND sick = 0;
