-- 리저브(클라이언트가 쓸 행사를 정하기 전에 미리 낸 돈) 장부. 1단계(전환 전): 장부·현황만. 규칙은 src/lib/reserveRules.ts 한 곳.
-- 옛 표에 칸을 더하지 않고 app_ 표에 둔다(예전 인트라넷 자료 가져오기가 옛 표를 맞추기 때문).
-- 전환 때 비우지 않는다(cutover.ts CUTOVER_WIPE 에 넣지 않음): 전환 전부터 실제로 쓰는 장부다(12-24 사용자 결정 「장부·현황은 지금부터」).
-- 잔액·합계는 저장하지 않는다. 늘 배정액에서 사용 내역을 빼서 센다(reserveRules.reserveLeft / reserveLeftSql).

-- 계산서 1장. 한 장에 정해진 행사 몫과 아직 모르는 몫이 섞여 있으면, 아직 모르는 몫만 아래 PO별 리저브(app_reserve)로 나눈다.
-- 정해진 행사 몫은 1단계에서는 지금처럼 그 프로젝트 계산서 칸에 적는다(전환 뒤 2단계에서 이 장부로 옮긴다).
CREATE TABLE IF NOT EXISTS app_reserve_bill (
  id          INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_num  INT          NOT NULL,               -- fone_client.num (코드는 바뀔 수 있어 번호로 둔다)
  issue_date  DATE         NOT NULL,               -- 계산서 발행일
  total       BIGINT       NOT NULL,               -- 계산서 전체 금액(프로젝트 계산서 칸과 같은 기준)
  memo        VARCHAR(300) NOT NULL DEFAULT '',
  moved_from  INT          NULL,                   -- 기존 수기 입력분이 있는 예전 리저브 프로젝트(fone_project.pro_num)의 계산서 줄을 이관한 것이면 그 프로젝트(12-24 결정 「장부에 이관만」)
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL,
  updated_at  DATETIME     NOT NULL,
  KEY idx_client (client_num),
  KEY idx_moved (moved_from),
  CONSTRAINT chk_reserve_bill_total CHECK (total > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- PO별 리저브 = 리저브 한 건 = PO 하나. 모든 PO별 리저브는 「지정 대기」로 들어온다(12-24 사용자 결정 「모두 지정 대기」).
CREATE TABLE IF NOT EXISTS app_reserve (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bill_id       INT          NOT NULL,
  po_no         VARCHAR(60)  NOT NULL DEFAULT '',
  amount        BIGINT       NOT NULL,
  from_pro_num  INT          NULL,                 -- 발생 프로젝트(프로젝트에서 쓰고 남은 잔액). 처음부터 미리 낸 돈이면 NULL
  memo          VARCHAR(300) NOT NULL DEFAULT '',
  by_id         VARCHAR(45)  NOT NULL DEFAULT '',
  by_name       VARCHAR(45)  NOT NULL DEFAULT '',
  created_at    DATETIME     NOT NULL,
  updated_at    DATETIME     NOT NULL,
  KEY idx_bill (bill_id),
  KEY idx_from (from_pro_num),
  CONSTRAINT fk_reserve_bill FOREIGN KEY (bill_id) REFERENCES app_reserve_bill (id) ON DELETE RESTRICT,
  CONSTRAINT chk_reserve_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- PO별 리저브에서 나간 기록. 사용 = 관리팀이 프로젝트에 지정(예정)·확정한 것, 환불 = 클라이언트에게 돌려준 것, 조정 = 바로잡기(- 면 잔액이 늘어남).
-- 1단계의 사용 기록은 장부 전용이다: 매출은 지금처럼 프로젝트 계산서 칸이 센다(2단계에서 계산서 칸의 「리저브 사용」 줄로 바뀐다).
CREATE TABLE IF NOT EXISTS app_reserve_use (
  id          INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reserve_id  INT          NOT NULL,
  kind        VARCHAR(10)  NOT NULL,
  pro_num     INT          NULL,                   -- 사용 프로젝트(사용일 때만)
  amount      BIGINT       NOT NULL,
  state       VARCHAR(4)   NOT NULL,               -- 예정 / 확정 (환불·조정은 늘 확정)
  basis       VARCHAR(300) NOT NULL DEFAULT '',    -- 근거(클라이언트 메일 등)
  by_id       VARCHAR(45)  NOT NULL DEFAULT '',
  by_name     VARCHAR(45)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL,
  updated_at  DATETIME     NOT NULL,
  KEY idx_reserve (reserve_id),
  KEY idx_pro (pro_num),
  CONSTRAINT fk_reserve_use_reserve FOREIGN KEY (reserve_id) REFERENCES app_reserve (id) ON DELETE RESTRICT,
  CONSTRAINT chk_reserve_use_kind CHECK (kind IN ('사용', '환불', '조정')),
  CONSTRAINT chk_reserve_use_state CHECK (state IN ('예정', '확정')),
  CONSTRAINT chk_reserve_use_shape CHECK (
    (kind = '사용' AND pro_num IS NOT NULL AND amount > 0)
    OR (kind = '환불' AND pro_num IS NULL AND amount > 0 AND state = '확정')
    OR (kind = '조정' AND pro_num IS NULL AND amount <> 0 AND state = '확정'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
