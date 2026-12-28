-- 두 번 눌림 방지 표에 첫 저장의 안내 글도 적는다(결정 2026-12-28 검토 반영).
-- 응답이 끊겨 같은 폼을 다시 보내도 첫 저장의 결과(번호·빠진 항목 등)를 그대로 알린다. 예전엔 주소만 남아 안내가 사라졌다(lib/action.firstTime).
-- 이미 있으면 아무것도 하지 않는다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_submit_token' AND COLUMN_NAME = 'made_msg'),
  'DO 0', 'ALTER TABLE app_submit_token ADD COLUMN made_msg VARCHAR(500) NULL');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
