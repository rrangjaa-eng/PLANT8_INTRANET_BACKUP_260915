-- 바뀐 것만 가져오기(scripts/syncMerge.ts)가 남기는 확인 필요 기록.
--   번호겹침: 같은 번호의 새 인트라넷 줄을 예전 인트라넷 줄로 바꿈
--   양쪽수정: 같은 칸을 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠
--   삭제안함·수정안함: 한쪽에서 지운 줄을 다른 쪽에서 고침
--   중복의심: 양쪽에 따로 입력한 것으로 보이는 건(합치거나 지우지 않음). 새 인트라넷에서 만든 줄에만 붙는다(아닌 것에 붙은 것은 가져오기가 지운다)
CREATE TABLE IF NOT EXISTS app_sync_log (
  id      BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  run_at  DATETIME     NOT NULL,
  kind    VARCHAR(20)  NOT NULL,
  tbl     VARCHAR(64)  NOT NULL,
  pk      VARCHAR(100) NOT NULL,
  detail  VARCHAR(500) NOT NULL,
  KEY idx_run (run_at),
  KEY idx_kind (kind, tbl, pk)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
