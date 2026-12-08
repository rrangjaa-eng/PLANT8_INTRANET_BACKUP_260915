-- 사용 중지한 비용 분류. 줄이 있으면 그 분류는 「사용 중지」다(없으면 사용 중).
-- level 1 = 대분류(REPORT_CATEGORY1.cate_num), 2 = 소분류(REPORT_CATEGORY2.NUM).
-- 옛 표에 칸을 더하지 않고 따로 둔다(옛 자료 가져오기가 그 표들을 그대로 맞추기 때문).
-- 견적 줄·법인카드 내역은 건드리지 않는다. 중지한 분류는 새로 고르는 칸에서만 빠진다.
CREATE TABLE IF NOT EXISTS app_cate_off (
  level    TINYINT      NOT NULL,
  cate_id  INT          NOT NULL,
  off_at   DATETIME     NOT NULL,
  off_by   VARCHAR(45)  NOT NULL DEFAULT '',
  PRIMARY KEY (level, cate_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
