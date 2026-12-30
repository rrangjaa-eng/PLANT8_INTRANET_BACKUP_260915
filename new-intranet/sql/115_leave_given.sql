-- 신청한 때의 부여 합계를 신청 뒤 남은 연차(left_q·next_q)와 함께 남긴다(12-31 재검토). 신청서가 부여 합계만 나중에 다시 세어, 그 뒤 바뀐 입력이 「신청 전 사용」에 섞일 수 있었다.
--   given_q: 올해 부여 합계(공제를 뺀 것), next_given_q: 내년 것. 내년 날짜가 있는 연차 신청만(0.25일이 1)
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'given_q'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN given_q INT NULL AFTER late, ADD COLUMN next_given_q INT NULL AFTER left_q');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
