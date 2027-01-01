-- 휴일이 되어 빠진 날과 그때의 몫([{date, q}], repo/leaveRecount). 그 휴일을 지우면 이 몫으로 돌아온다. 적어 두지 않으면 지금 장부로 다시 정하게 되어, 따로 취소한 반쪽이 되살아나거나 무급이던 날이 연차로 바뀐다
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'gone'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN gone JSON NULL AFTER basis');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
