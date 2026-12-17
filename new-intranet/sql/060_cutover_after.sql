-- 전환 뒤 한 달(다른 분야 빈틈 C-01·C-02·C-04, 12-17 결정).
--   app_cutover.snapshot_at: 전환 직후 옛 표 사진(<DB>_cutover)을 뜬 때. 설정 화면 「전환 뒤 바뀐 것」이 이 사진과 지금을 견준다.
--   app_cutover.closed_at: 한 달 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 CLOSE_ROLLBACK=1)로 사진과 예전 자료 사본을 지운 때.
--   app_cutover.report: 전환 대조표(JSON). 예전 인트라넷 자료(전환에 쓴 덤프)와 전환 뒤 옛 표의 표별 건수·금액 합계.
--   app_sync_state.old_input_ref: 전환 뒤 예전 인트라넷에 입력이 들어온 것을 처음 알아챈 덤프(sync/<시각>.fp.txt). 없으면 NULL.
--   app_sync_state.old_input_note: 그 덤프에서 바뀐 표와 건수(화면에 보일 한 줄).
--   app_sync_state.old_watched_ref: 전환 뒤 마지막으로 견준 덤프(같은 덤프를 회차마다 다시 받지 않게).
ALTER TABLE app_cutover ADD COLUMN snapshot_at DATETIME NULL AFTER dump_ref;
ALTER TABLE app_cutover ADD COLUMN closed_at DATETIME NULL AFTER snapshot_at;
ALTER TABLE app_cutover ADD COLUMN report MEDIUMTEXT NULL AFTER closed_at;
ALTER TABLE app_sync_state ADD COLUMN old_input_ref VARCHAR(64) NULL AFTER pending_ref;
ALTER TABLE app_sync_state ADD COLUMN old_input_note VARCHAR(500) NULL AFTER old_input_ref;
ALTER TABLE app_sync_state ADD COLUMN old_watched_ref VARCHAR(64) NULL AFTER old_input_note;
