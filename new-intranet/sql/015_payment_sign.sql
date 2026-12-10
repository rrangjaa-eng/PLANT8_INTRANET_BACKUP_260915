-- 결재 기록이 없는 예전 페이먼트(예전 인트라넷에서 승인된 건)의 결재란 이름을 처음 보여 줄 때 적어 둔다.
-- 그 뒤 관리팀·대표 담당자가 바뀌거나 설정의 「결재란 이름」을 바꿔도 지난 문서의 이름은 그대로 남는다.
-- 승인이 풀리거나(반려) 페이먼트를 다시 저장하면 이 기록은 지운다.
CREATE TABLE IF NOT EXISTS app_payment_sign (
  pay_num    INT         NOT NULL PRIMARY KEY,
  admin_name VARCHAR(45) NOT NULL DEFAULT '',
  ceo_name   VARCHAR(45) NOT NULL DEFAULT '',
  fixed_at   DATETIME    NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
