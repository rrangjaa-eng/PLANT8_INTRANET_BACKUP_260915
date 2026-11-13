-- 새 인트라넷이 더하는 표. 옛 표 구조는 바꾸지 않는다.

-- 비밀번호 해시 (옛 fone_member.neo_pass 평문을 대신함)
CREATE TABLE IF NOT EXISTS app_member_auth (
  neo_id      VARCHAR(45)  NOT NULL PRIMARY KEY,
  pass_hash   VARCHAR(100) NOT NULL,
  updated_at  DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 결재 기록: 누가 언제 무엇을 승인·반려했는지 (옛 시스템에는 없음)
CREATE TABLE IF NOT EXISTS app_approval_log (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  target      VARCHAR(20)  NOT NULL,          -- project | payment
  target_num  INT          NOT NULL,          -- fone_project.pro_num | QUOTATION_PAYMENT.num
  pro_num     INT          NULL,
  action      VARCHAR(30)  NOT NULL,          -- manager, leaderApprove, adminReject, request, delete ...
  actor_id    VARCHAR(45)  NOT NULL,
  actor_name  VARCHAR(45)  NULL,
  reason      TEXT         NULL,
  created_at  DATETIME     NOT NULL,
  KEY idx_target (target, target_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 반려 메일 발송 기록
CREATE TABLE IF NOT EXISTS app_mail_log (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  payment_num INT          NOT NULL,
  to_addr     VARCHAR(255) NULL,
  subject     VARCHAR(255) NOT NULL,
  status      VARCHAR(20)  NOT NULL,          -- sent | failed | skipped
  error       TEXT         NULL,
  created_at  DATETIME     NOT NULL,
  KEY idx_payment (payment_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
