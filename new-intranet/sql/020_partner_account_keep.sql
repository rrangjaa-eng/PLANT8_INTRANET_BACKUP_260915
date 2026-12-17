-- 전환(통째로 바꾸기) 동안 업체 계좌(app_partner_account)를 떠 두는 표 (G1-02).
-- 예전에는 전환 중에 CREATE TABLE ... AS SELECT 와 ALTER 로 만들고 끝나면 지웠다. 이제 늘 있고 평소에는 비어 있다.
--   비어 있음 = 떠 둔 것 없음. 줄이 있으면 앞선 전환이 끝나지 못한 것이라 그 값을 그대로 쓴다(그 뒤 다시 나눈 값보다 온전함).
--   com_name: 떠 둘 때의 업체 이름. base_name: 지난 가져오기 기준(<DB>_aws)의 업체 이름.
--     다시 붙일 때 번호가 같고 이름이 둘 중 하나와 같아야 붙인다(번호가 다른 업체에 다시 쓰였을 때 엉뚱한 업체에 붙지 않게.
--     이 시스템에서 업체 이름만 고친 경우는 덤프 이름이 base_name 과 같아 붙는다).
--   base_raw/has_base: 지난 가져오기 기준의 옛 계좌 칸. live_raw/has_live: 바꾸기 전 지금 DB의 옛 계좌 칸.
-- 예전 방식으로 만든 표가 남아 있으면(예전 판에서 전환이 바꾸기와 다시 붙이기 사이에 실패) 그 줄을 새 표로 옮긴다.
--   예전 표에는 이름이 없으므로 지금 업체 이름을 넣는다(예전 판은 이름을 보지 않고 번호로만 붙였다).
SET @old = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_partner_account_keep')
         - (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_partner_account_keep' AND COLUMN_NAME = 'com_name');
SET @s = IF(@old = 1, 'RENAME TABLE app_partner_account_keep TO app_partner_account_keep_old', 'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;

CREATE TABLE IF NOT EXISTS app_partner_account_keep (
  partner_num INT          NOT NULL PRIMARY KEY,
  com_name    VARCHAR(100) NULL,
  base_name   VARCHAR(100) NULL,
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

-- 예전 표는 ALTER 전에 멈췄으면 기준·지금 칸이 없을 수 있다. 없으면 「모름(has_* = 0)」으로 옮긴다
SET @hb = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_partner_account_keep_old' AND COLUMN_NAME = 'has_base');
SET @hl = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_partner_account_keep_old' AND COLUMN_NAME = 'has_live');
SET @s = IF(@old = 1, CONCAT(
  'INSERT IGNORE INTO app_partner_account_keep (partner_num, com_name, bank, account_no, holder, raw, sure, note, updated_at, base_raw, has_base, live_raw, has_live) ',
  'SELECT O.partner_num, P.company, O.bank, O.account_no, O.holder, O.raw, O.sure, O.note, O.updated_at, ',
  IF(@hb = 1, 'O.base_raw, O.has_base, ', 'NULL, 0, '), IF(@hl = 1, 'O.live_raw, O.has_live ', 'NULL, 0 '),
  'FROM app_partner_account_keep_old O LEFT JOIN fone_partners P ON P.num = O.partner_num'), 'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
SET @s = IF(@old = 1, 'DROP TABLE app_partner_account_keep_old', 'DO 0');
PREPARE s FROM @s;
EXECUTE s;
DEALLOCATE PREPARE s;
