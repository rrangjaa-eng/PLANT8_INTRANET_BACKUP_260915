-- 구버전(cafe24) 자료가 이 DB에서 쓰는 번호 (G3-01·G5-04).
-- 구버전 페이먼트·견적 줄·법인카드도 새 인트라넷처럼 1,000,000번대를 쓰므로 번호만으로는 어디서 온 줄인지 알 수 없다.
-- 구버전 자료를 넣을 때(scripts/cafe24.ts) 여기에 적고, 출처는 이 표로만 판단한다(src/lib/origin.ts).
--   tbl = fone_project | QUOTATION_LINE | QUOTATION_PAYMENT | CARD_USED
--   k   = 구버전 자료 파일 안의 번호(프로젝트는 pro_num 그대로)
--   num = 이 DB에서의 번호
-- 전환 때는 옛 표를 통째로 바꾸므로 비우고, 구버전 자료를 다시 넣으며 새 번호로 다시 적는다.
CREATE TABLE IF NOT EXISTS app_cafe24_row (
  tbl VARCHAR(20) NOT NULL,
  k   INT         NOT NULL,
  num INT         NOT NULL,
  PRIMARY KEY (tbl, k),
  UNIQUE KEY tbl_num (tbl, num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
