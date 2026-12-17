-- 가져오기(scripts/syncMerge.ts mergeAws)가 한 표를 반영하는 동안 쓰는 작업 표 (G5-06). 평소에는 비어 있다.
-- 예전 인트라넷에서 고친 칸 묶음을 가져올지를 바꾸기 전 값으로 먼저 정해 여기 적고, 그다음 UPDATE 가 이것만 보고 바꾼다.
-- (한 UPDATE 안에서 정하면 MySQL 8.0은 SET 을 왼쪽부터 적용해, 앞 칸을 바꾼 뒤의 값으로 뒤 칸을 판단한다)
--   pk: 줄의 기본 키 값(여러 칸이면 쉼표로 이음), u: 표 안의 칸 묶음 차례
CREATE TABLE IF NOT EXISTS app_sync_take (
  pk VARCHAR(255) NOT NULL,
  u  INT          NOT NULL,
  PRIMARY KEY (pk, u)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
