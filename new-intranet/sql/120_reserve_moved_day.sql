-- 이관한 프로젝트 계산서 항목의 발행일(2026-12-31 재확인). 계산서의 발행일은 고쳐 등록할 수 있고 항목에는 발행일이 없을 수도 있어, 어느 항목을 이관했는지를 따로 적는다.
-- '' = 발행일 없는 항목, NULL = 「이관」으로 열지 않아 모름(계산서의 발행일로 본다)
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_reserve_bill' AND COLUMN_NAME = 'moved_day'), 'DO 0',
  'ALTER TABLE app_reserve_bill ADD COLUMN moved_day VARCHAR(10) NULL AFTER moved_from');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
