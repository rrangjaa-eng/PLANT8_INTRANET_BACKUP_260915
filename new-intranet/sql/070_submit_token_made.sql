-- 두 번 눌림 방지 표에 첫 전송이 만든 화면 주소를 적는다 (다른 분야 I-08).
-- 응답이 끊겨 같은 폼을 다시 보내면 「이미 저장」 안내와 함께 그 화면으로 보낸다(lib/action.firstTime).
-- 이미 있으면 아무것도 하지 않는다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_submit_token' AND COLUMN_NAME = 'made_url'),
  'DO 0', 'ALTER TABLE app_submit_token ADD COLUMN made_url VARCHAR(500) NULL');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
