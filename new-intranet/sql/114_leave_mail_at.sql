-- 사용촉진 메일을 보내기 시작한 때(12-31 검토). mail 이 빈칸이면 「보내는 중」인지 「보내다 끊김」인지 가릴 수 없어, 보내는 중에 다시 보내면 두 통이 갔다.
-- 이 때부터 정해진 시간(leavePromo.MAIL_WAIT_MS) 안에 결과가 없으면 끊긴 것으로 보고 다시 보낼 수 있다. 메일마다 지금 맡은 것이 누구인지도 이 값으로 견준다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_paper' AND COLUMN_NAME = 'mail_at'), 'DO 0',
  'ALTER TABLE app_leave_paper ADD COLUMN mail_at DATETIME NULL AFTER mail');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
