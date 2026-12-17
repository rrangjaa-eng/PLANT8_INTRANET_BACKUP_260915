-- 구버전(cafe24) 자료를 넣을 때 파일 끝 확인표에서 어긋난 항목 (재점검 R-02).
-- 넣은 뒤에는 번호 기록(app_cafe24_row)이 있어 파일을 다시 열지 않으므로, 어긋남을 여기 적어 두고 가져오기 회차마다 화면에 경고로 보인다.
-- 구버전 자료를 다시 넣을 때(전환·--replaced) 비우고 그때 확인표로 다시 적는다. 이미 들어 있던 자료를 견주기만 한 회차는 적지 않는다
-- (그 뒤 화면에서 고친 줄이 있을 수 있어 알리기만 한다).
CREATE TABLE IF NOT EXISTS app_cafe24_check (
  item     VARCHAR(100) NOT NULL,
  expected VARCHAR(100) NULL,
  actual   VARCHAR(100) NULL,
  noted_at DATETIME     NOT NULL,
  PRIMARY KEY (item)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
