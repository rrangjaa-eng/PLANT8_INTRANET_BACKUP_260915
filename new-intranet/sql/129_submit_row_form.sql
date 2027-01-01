-- 줄마다 표를 갖는 등록(견적 항목·법인카드 사용·실행가 표의 새 항목)의 줄 표에, 어느 폼 전송이 등록했는지를 적는다.
-- 답이 끊긴 뒤 줄을 제외하고 다시 보내면 서버는 이번에 온 줄만 보아, 이미 등록된 그 줄이 남아 있다고 알리지 못했다(lib/action.leftRows).
ALTER TABLE app_submit_token ADD COLUMN form_token VARCHAR(64) NULL,
  ADD KEY form_token (form_token);
