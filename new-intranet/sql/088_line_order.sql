-- 견적 항목의 순서 (결정 2026-12-28: 바꾼 순서를 실행가·견적서·완료보고서 화면과 인쇄에 똑같이 쓴다).
-- 옛 표(QUOTATION_LINE)에 칸을 더하지 않고 app_ 표에 둔다(예전 인트라넷 자료 가져오기가 옛 표를 맞추기 때문).
-- 순서를 한 번이라도 바꾼 프로젝트만 줄이 있다. 여기 없는 항목(그 뒤 더한 것·예전 인트라넷에서 들어온 것)은 등록한 차례로 맨 아래에 온다.
-- 읽는 법은 src/lib/repo/lineOrder.ts 의 lineOrderSql 한 곳.
CREATE TABLE IF NOT EXISTS app_line_order (
  num      INT NOT NULL PRIMARY KEY,   -- QUOTATION_LINE.num
  pro_num  INT NOT NULL,               -- 그 항목의 프로젝트 (번호가 다른 프로젝트에서 다시 쓰이면 붙지 않게 함께 견준다)
  pos      INT NOT NULL,               -- 1부터
  KEY idx_pro (pro_num, pos)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
