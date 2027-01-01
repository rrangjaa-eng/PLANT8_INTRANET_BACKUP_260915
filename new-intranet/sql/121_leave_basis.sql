-- 신청한 때 남은 연차를 센 바탕(그때의 연차·공제·먼저 신청한 날). 휴일이 바뀌어 일수를 다시 셀 때 이것으로 「신청 뒤 남은 연차」를 옮긴다(leaveRules.movedLeft).
-- 적어 두지 않고 지금 장부로 다시 짐작했더니, 그 뒤의 추가·공제·취소에 따라 신청서의 숫자가 달라졌다. 화면에는 내보내지 않는다. 이 칸이 생기기 전의 신청은 NULL 이고 처음 다시 셀 때 채운다(repo/leave.basisFor)
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'basis'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN basis TEXT NULL AFTER next_use_q');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
