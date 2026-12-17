-- 전환 「멈춤(broken)」에서 다시 예약·실행 중인지를 칸 하나로 적는다 (G5-01).
-- 예전에는 message 앞에 '[멈춘 전환을 다시 예약함] ' 글자를 붙여 기억했다. 그 글자를 이 칸으로 옮기고 지운다.
--   from_broken = 1: 앞서 자료를 바꾸다 멈춘 전환을 다시 하는 중. 이번에 실패하면(바꾸기 전에 실패해도) 계속 멈춤으로 둔다.
ALTER TABLE app_cutover ADD COLUMN from_broken TINYINT NOT NULL DEFAULT 0 AFTER status;

UPDATE app_cutover
   SET from_broken = 1,
       message = NULLIF(SUBSTRING(message, CHAR_LENGTH('[멈춘 전환을 다시 예약함] ') + 1), '')
 WHERE message LIKE '[멈춘 전환을 다시 예약함] %';
