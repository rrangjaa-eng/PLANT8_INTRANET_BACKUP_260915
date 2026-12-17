-- 전환은 예약할 때 화면에 보인 예전 인트라넷 자료(덤프)로만 한다 (G5-02, 12-17 결정: 예전 서버는 바꾸지 않음).
--   app_cutover.dump_ref: 예약할 때 마지막으로 반영돼 화면에 보인 덤프(sync/<시각>.fp.txt). 전환은 이 덤프로만 하고,
--     그 뒤 더 새 덤프가 올라와 있으면(예약 뒤 예전 인트라넷 자료가 바뀜) 아무것도 바꾸지 않고 실패로 끝낸다.
--   app_sync_state: 가져오기 작업이 회차마다 적는 「지금 반영된 덤프」와 「올라왔지만 아직 반영 전인 덤프」(한 줄).
--     화면은 이 값으로 마지막 자료 시각을 보여 주고, 반영 전 덤프가 있으면 예약을 받지 않는다.
ALTER TABLE app_cutover ADD COLUMN dump_ref VARCHAR(64) NULL AFTER from_broken;

CREATE TABLE IF NOT EXISTS app_sync_state (
  id           TINYINT     NOT NULL PRIMARY KEY,
  imported_ref VARCHAR(64) NULL,
  pending_ref  VARCHAR(64) NULL,
  checked_at   DATETIME    NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
