-- 내년 연차를 올해 미리 신청한다(12-31 사용자 결정). 신청서에 올해와 내년을 나눠 적으려고 신청한 때 센 것을 남긴다(sql/111 의 left_q 와 같은 까닭).
--   next_q: 신청 뒤 내년 남은 연차. 내년 날짜가 있는 연차 신청만. next_use_q: 이 신청이 내년 연차에서 쓴 칸(0.25일이 1)
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'next_q'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN next_q INT NULL AFTER left_q, ADD COLUMN next_use_q INT NULL AFTER next_q');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
