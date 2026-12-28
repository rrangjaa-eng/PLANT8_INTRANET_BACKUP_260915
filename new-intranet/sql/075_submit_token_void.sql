-- 한 번용 표에 「취소」 표시. 저장의 답을 못 받은 화면이 물었을 때 아직 끝나지 않은 저장이면 그 표를 취소로 적어,
-- 늦게 도착한 저장이 뒤에서 끝나지 못하게 한다(lib/action.closeToken). 그래야 「저장되지 않았다」는 답이 바뀌지 않는다.
-- 이미 있으면 아무것도 하지 않는다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_submit_token' AND COLUMN_NAME = 'voided'),
  'DO 0', 'ALTER TABLE app_submit_token ADD COLUMN voided TINYINT(1) NOT NULL DEFAULT 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
