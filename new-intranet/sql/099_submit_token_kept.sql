-- 두 번 눌림 방지 표에 「전환 때 남는 자료(리저브 장부)를 만든 저장」 표시. 만드는 저장과 같은 트랜잭션에서 적는다(once.ts, db.tx).
-- 전환이 이 표시로 남길 줄을 고른다(cutover.CUTOVER_WIPE). 만든 화면 주소(made_url)는 저장 뒤에 따로 적어 빠질 수 있다.
-- 이미 있으면 아무것도 하지 않는다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_submit_token' AND COLUMN_NAME = 'kept'),
  'DO 0', 'ALTER TABLE app_submit_token ADD COLUMN kept TINYINT(1) NOT NULL DEFAULT 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
