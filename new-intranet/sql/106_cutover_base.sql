-- 전환을 시작하기 바로 앞에 반영돼 있던 덤프(sync/<시각>.fp.txt)를 전환 상태에 함께 적는다(cutover.startSet).
--   base_ref: 새 인트라넷에서 바꾼 비밀번호·업체 계좌를 가리는 기준. 멈춘 전환을 다시 할 때는 처음 적은 이 값을 쓴다. '' = 가져온 적이 없음.
--   NULL = 모름: 이 칸이 생기기 전에 멈춘 전환. 예전 버전은 완료하기 전에 app_sync_state.imported_ref 를 전환에 쓴 덤프로 올려, 그 값만으로는 기준을 알 수 없다.
-- 이미 있으면 아무것도 하지 않는다: 중간에 연결이 끊기면 이 파일이 처음부터 다시 돈다.
SET @s = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_cutover' AND COLUMN_NAME = 'base_ref'),
  'DO 0', 'ALTER TABLE app_cutover ADD COLUMN base_ref VARCHAR(64) NULL AFTER dump_ref');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
