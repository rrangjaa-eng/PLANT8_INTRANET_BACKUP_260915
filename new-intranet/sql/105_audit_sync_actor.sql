-- 15분 가져오기가 남긴 변경 기록의 아이디를 자동 작업 하나(audit.SYSTEM_ACTOR 'system')로 맞춘다.
-- 예전에는 '-' 로 적어 「최근 저장한 사람」에 사람 한 명으로 셌고, 변경 기록의 사람 고르기에도 따로 나왔다. 직원 아이디 '-' 는 없다.
-- 몇 번을 돌려도 같다.
UPDATE app_audit_log SET actor_id = 'system' WHERE actor_id = '-' AND actor_name = '예전 인트라넷';
