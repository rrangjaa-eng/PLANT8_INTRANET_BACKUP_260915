-- 한 번에 신청한 내용: ask_id 는 함께 신청한 건들의 첫 번호, ask_from~ask_to 는 직원이 신청한 기간(휴일로 시작하거나 끝나도 그대로).
-- 병가 한 번은 연차 건과 무급 건으로 나뉘는데, 묶음을 신청 시각으로 짐작하고 기간을 건마다 줄여 적었더니 나뉘지 않은 쪽의 날과 기간 끝의 휴일이 사라졌다(1차 재확인). 건을 나누거나 다시 셀 때 이 셋은 바꾸지 않는다.
-- 이 칸이 생기기 전의 신청은 같은 직원이 같은 시각에 낸 병가를 한 묶음으로 본다
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_leave_request' AND COLUMN_NAME = 'ask_id'), 'DO 0',
  'ALTER TABLE app_leave_request ADD COLUMN ask_id INT NULL AFTER id, ADD COLUMN ask_from DATE NULL AFTER end_date, ADD COLUMN ask_to DATE NULL AFTER ask_from, ADD KEY idx_ask (ask_id)');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
UPDATE app_leave_request R JOIN (SELECT neo_id, created_at, MIN(id) id, MIN(start_date) a, MAX(end_date) b FROM app_leave_request WHERE sick = 1 AND ask_id IS NULL GROUP BY neo_id, created_at) G
  ON G.neo_id = R.neo_id AND G.created_at = R.created_at SET R.ask_id = G.id, R.ask_from = G.a, R.ask_to = G.b WHERE R.sick = 1 AND R.ask_id IS NULL;
UPDATE app_leave_request SET ask_id = id, ask_from = start_date, ask_to = end_date WHERE ask_id IS NULL;
