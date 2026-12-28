-- 전환 뒤 예전 인트라넷 입력을 내용의 지문으로 가린다. 건수 한 줄(old_input_note)은 같은 건을 다시 고치거나 500자에서 잘리면 같아 보여 새 입력을 놓쳤다.
--   app_sync_state.old_input_fp: 그 덤프에서 바뀐 줄의 종류·번호·값을 모두 넣은 지문(afterCutover.diffFingerprint). 입력이 없으면 NULL.
--     입력이 있는데 NULL 이면 이 칸이 생기기 전에 적은 경고다: 확인 안 한 것으로 보고 다음 회차가 채운다.
--   app_sync_state.old_input_ack_fp: 「확인함」을 누를 때 화면에 보인 지문. 지금 지문과 같을 때만 확인한 경고다.
ALTER TABLE app_sync_state
  ADD COLUMN old_input_fp CHAR(64) NULL AFTER old_input_note,
  ADD COLUMN old_input_ack_fp CHAR(64) NULL AFTER old_input_ack_note;
