-- 전환 뒤 예전 인트라넷 입력 경고를 관리팀이 「확인함」으로 적은 내용.
--   app_sync_state.old_input_ack_note: 확인할 때 화면에 보인 한 줄(old_input_note). 지금 한 줄과 같으면 확인한 경고, 다르면 그 뒤 새 입력이 있는 것이다.
--   app_sync_state.old_input_ack_at·old_input_ack_by: 확인한 때와 사람. 한 달 뒤 정리는 확인하지 않은 경고가 있을 때만 멈춘다.
ALTER TABLE app_sync_state ADD COLUMN old_input_ack_note VARCHAR(500) NULL AFTER old_watched_ref;
ALTER TABLE app_sync_state ADD COLUMN old_input_ack_at DATETIME NULL AFTER old_input_ack_note;
ALTER TABLE app_sync_state ADD COLUMN old_input_ack_by VARCHAR(100) NULL AFTER old_input_ack_at;
