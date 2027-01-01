-- 연차 메뉴를 열기 전에 입력한 입사일은 아직 세기 시작하지 않았다: 첫 날(first_on)을 비워 두고, 메뉴를 열 때 그날로 적는다(repo/leave.startCounting). 이미 신청이 있으면 그대로 둔다
UPDATE app_leave_member M SET M.first_on = NULL
 WHERE NOT EXISTS (SELECT 1 FROM app_setting S WHERE S.k = 'leaveOn' AND S.v = 'Y') AND NOT EXISTS (SELECT 1 FROM app_leave_request R WHERE R.neo_id = M.neo_id);
