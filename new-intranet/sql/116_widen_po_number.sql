-- fone_project.po_number(PO 번호)를 255자로: 여러 번호를 쉼표로 이어 적는다. 예전 인트라넷 표는 45자다.
-- 좁히기: MODIFY 지만 길이를 늘리기만 한다. 45자까지 적는 지금 버전도 그대로 쓴다.
-- 옛 표를 다시 들이면(전환) 원래 폭으로 돌아오므로 applySchema 가 매번 끝에 widenOldColumns 로 다시 맞춘다. 폭은 po.ts PO_NUMBER_LEN 과 같게.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fone_project' AND COLUMN_NAME = 'po_number' AND CHARACTER_MAXIMUM_LENGTH < 255),
  'ALTER TABLE fone_project MODIFY po_number VARCHAR(255) DEFAULT NULL', 'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
