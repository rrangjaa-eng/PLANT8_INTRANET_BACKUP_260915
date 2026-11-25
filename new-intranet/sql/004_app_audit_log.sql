-- 변경 기록: 누가 언제 무엇을 추가·수정·삭제·결재했는지, 바뀐 칸의 전후 값 (관리팀이 「변경 기록」 화면에서 본다)
CREATE TABLE IF NOT EXISTS app_audit_log (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at  DATETIME     NOT NULL,
  actor_id    VARCHAR(45)  NOT NULL,
  actor_name  VARCHAR(45)  NULL,
  kind        VARCHAR(20)  NOT NULL,          -- project | line | payment | card | cardMaster | client | partner | member | setting | category | login
  action      VARCHAR(20)  NOT NULL,          -- 추가 | 수정 | 삭제 | 복사 | 승인요청 | 승인 | 반려 | 승인취소 | 로그인 | 로그인 실패 | 메일 시험
  target_num  INT          NULL,              -- 그 자료의 번호
  pro_num     INT          NULL,              -- 딸린 프로젝트 번호
  title       VARCHAR(255) NOT NULL,          -- 무엇인지 알아볼 이름
  detail      MEDIUMTEXT   NULL,              -- JSON: { changes: {칸: [전, 후]} } | { values: {칸: 값} } | { note: "..." }
  KEY idx_created (created_at),
  KEY idx_kind (kind, target_num),
  KEY idx_actor (actor_id),
  KEY idx_pro (pro_num)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
