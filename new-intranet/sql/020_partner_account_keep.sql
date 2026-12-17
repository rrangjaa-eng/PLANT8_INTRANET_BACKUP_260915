-- 전환(통째로 바꾸기) 동안 업체 계좌(app_partner_account)를 떠 두는 표 (G1-02).
-- 예전에는 전환 중에 CREATE TABLE ... AS SELECT 와 ALTER 로 만들고 끝나면 지웠다. 이제 늘 있고 평소에는 비어 있다.
--   비어 있음 = 떠 둔 것 없음. 줄이 있으면 앞선 전환이 끝나지 못한 것이라 그 값을 그대로 쓴다(그 뒤 다시 나눈 값보다 온전함).
--   com_name: 떠 둘 때의 업체 이름. 다시 붙일 때 번호와 이름이 둘 다 같아야 붙인다(번호가 다른 업체에 다시 쓰였을 때 엉뚱한 업체에 붙지 않게).
--   base_raw/has_base: 지난 가져오기 기준(<DB>_aws)의 옛 계좌 칸. live_raw/has_live: 바꾸기 전 지금 DB의 옛 계좌 칸.
CREATE TABLE IF NOT EXISTS app_partner_account_keep (
  partner_num INT          NOT NULL PRIMARY KEY,
  com_name    VARCHAR(100) NULL,
  bank        VARCHAR(30)  NOT NULL DEFAULT '',
  account_no  VARCHAR(40)  NOT NULL DEFAULT '',
  holder      VARCHAR(100) NOT NULL DEFAULT '',
  raw         VARCHAR(100) NULL,
  sure        TINYINT      NOT NULL DEFAULT 0,
  note        VARCHAR(100) NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL,
  base_raw    VARCHAR(255) NULL,
  has_base    TINYINT      NOT NULL DEFAULT 0,
  live_raw    VARCHAR(255) NULL,
  has_live    TINYINT      NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
