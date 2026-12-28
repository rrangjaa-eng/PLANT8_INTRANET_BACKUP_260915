-- 전환 뒤 예전 인트라넷 입력 경고의 내용 지문(afterCutover.diffSig). 화면 한 줄은 건수뿐이라, 확인한 뒤 같은 건을 다른 값으로 또 고치면 글자가 같아 놓쳤다.
--   old_input_sig: 지금 경고의 지문. old_input_ack_sig: 관리팀이 「확인함」으로 적은 때의 지문. 둘이 다르면 확인하지 않은 경고다.
ALTER TABLE app_sync_state ADD COLUMN old_input_sig CHAR(64) NULL AFTER old_input_note;
ALTER TABLE app_sync_state ADD COLUMN old_input_ack_sig CHAR(64) NULL AFTER old_input_ack_note;
