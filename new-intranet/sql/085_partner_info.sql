-- 업체에 더 적어 두는 것: 사업자등록번호, 「사업자 아님」, 「사용 중지」. 줄이 없으면 모두 비어 있는 업체다.
-- 옛 표 fone_partners 에 칸을 더하지 않고 따로 둔다(옛 자료 가져오기가 fone_partners 를 그대로 맞추기 때문).
-- 같은 업체를 계좌마다 따로 등록할 수 있어(이름이 같은 줄이 여럿) 번호에 유일 조건은 걸지 않는다. 이름이 다른데 번호가 같은 것은 저장이 막는다.
-- com_name·base_name·has_base 는 전환 때만 쓴다: 옛 표를 바꾸기 전 이름과 지난 가져오기 기준의 이름을 적어 두고, 바꾼 뒤 같은 업체인지 견준다.
CREATE TABLE IF NOT EXISTS app_partner_info (
  partner_num INT          NOT NULL PRIMARY KEY,   -- fone_partners.num
  biz_no      CHAR(10)     NOT NULL DEFAULT '',    -- 사업자등록번호 숫자 10자리
  no_biz      TINYINT      NOT NULL DEFAULT 0,     -- 1 = 사업자 아님(프리랜서 등)
  off_at      DATETIME     NULL,                   -- 사용 중지한 때. 비어 있으면 사용 중
  off_by      VARCHAR(45)  NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL,
  com_name    VARCHAR(100) NULL,
  base_name   VARCHAR(100) NULL,
  has_base    TINYINT      NOT NULL DEFAULT 0,
  KEY ix_partner_biz (biz_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
