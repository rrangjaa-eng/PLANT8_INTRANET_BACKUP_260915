-- 전환 뒤 예전 인트라넷 입력 경고(cutover.nextOldInput). 화면 한 줄은 건수뿐이라, 확인한 뒤 같은 건을 다른 값으로 또 고치면 글자가 같아 놓쳤다.
--   old_input_sig: 지금 경고의 내용 지문(afterCutover.watchDiff). 이 표가 생기기 전의 경고는 NULL 이고, 다음 비교 때 채운다.
--   old_input_told_at: 이 경고를 마지막으로 알린 때(확인할 때까지 하루 한 번 다시 알린다).
-- 칸마다 이미 있으면 아무것도 하지 않는다: 중간에 연결이 끊기면 이 파일이 처음부터 다시 돈다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_sync_state' AND COLUMN_NAME = 'old_input_sig'),
  'DO 0', 'ALTER TABLE app_sync_state ADD COLUMN old_input_sig CHAR(64) NULL AFTER old_input_note');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_sync_state' AND COLUMN_NAME = 'old_input_told_at'),
  'DO 0', 'ALTER TABLE app_sync_state ADD COLUMN old_input_told_at DATETIME NULL AFTER old_input_sig');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
