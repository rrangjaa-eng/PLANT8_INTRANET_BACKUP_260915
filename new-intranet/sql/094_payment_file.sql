-- 페이먼트에 붙이는 증빙 파일(PDF·사진). 파일 내용은 DB가 아니라 전용 보관함(FILE_BUCKET, src/lib/fileStore.ts)에 두고 여기에는 이름·크기만 적는다.
-- 규칙(크기·개수·종류·보관 기간)은 src/lib/fileKinds.ts 한 곳, 읽고 쓰기는 src/lib/repo/paymentFiles.ts 한 곳.
CREATE TABLE IF NOT EXISTS app_file (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  obj_key       VARCHAR(80)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,  -- 보관함 안의 이름(무작위). DB를 되살려 번호가 다시 쓰여도 겹치지 않는다. 내용을 지운 뒤에도 남긴다(버킷에서 되살릴 때 쓴다)
  name          VARCHAR(200) NOT NULL,              -- 올린 파일 이름
  mime          VARCHAR(40)  NOT NULL,              -- 파일 머리 바이트로 정한 형식(보낸 쪽 말은 믿지 않는다)
  bytes         INT UNSIGNED NOT NULL,
  crc32         INT UNSIGNED NOT NULL,              -- 압축 파일로 한 번에 받을 때 쓴다
  kind          VARCHAR(20)  NOT NULL,              -- 증빙 종류(fileKinds.FILE_KINDS)
  draft_key     CHAR(64)     CHARACTER SET ascii NULL,  -- 저장 전 페이먼트에 올린 파일: 프로젝트+묶은 항목의 지문. 저장하면 비운다
  token         CHAR(36)     CHARACTER SET ascii NULL,  -- 올리기 번호(fileKinds.FILE_TOKEN). 답이 끊겨 다시 올려도 한 번만 붙는다. 붙지 못했거나 제외하면 비운다. 취소한 번호는 남겨 뒤늦게 온 올리기를 막는다
  last_pay      INT          NULL,                  -- 마지막으로 붙은 페이먼트. 떨어진 뒤에도 남겨 어디 것이었는지 안다
  pro_num       INT          NULL,                  -- 붙은 적이 있는 파일의 프로젝트(저장 전 페이먼트 포함). 비었으면 올리다 만 것이라 치워도 기록하지 않는다. 0 = 전환 전 시험 자료
  by_no         INT          NOT NULL,              -- 올린 직원 번호. 저장 전 파일의 주인은 이것으로만 본다: 아이디는 직원을 지운 뒤 다른 직원이 다시 쓸 수 있다
  by_id         VARCHAR(45)  NOT NULL,
  by_name       VARCHAR(45)  NOT NULL DEFAULT '',
  uploaded_at   DATETIME     NOT NULL,
  unlinked_at   DATETIME     NULL,                  -- 페이먼트에 붙어 있지 않게 된 때. 이때부터 며칠 뒤 지운다(fileKinds.UNLINKED_KEEP_DAYS)
  purged_at     DATETIME     NULL,                  -- 더는 열 수 없게 한 때(보관 기간이 지남·정리). 내용은 그 뒤에 지운다. 지우기 시작할 때와 못 지웠을 때 이 때를 지금으로 고친다: 방금이면 지우는 중일 수 있다(되살리기는 10분 기다린다, docs/operations.md)
  wiped_at      DATETIME     NULL,                  -- 내용을 지운 때. 버킷이 지운 파일을 두는 동안(fileKinds.RESTORE_DAYS)은 떨어진 파일도 줄을 남긴다
  UNIQUE KEY uk_key (obj_key),
  UNIQUE KEY uk_token (by_no, token),
  KEY idx_draft (draft_key, by_no),
  KEY idx_unlinked (unlinked_at),
  KEY idx_purged (purged_at),
  KEY idx_uploaded (uploaded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 어느 페이먼트의 파일인가. 페이먼트를 지우면 이 줄만 지워지고(paymentTables.PAYMENT_TABLES), 파일은 며칠 뒤 정리된다.
CREATE TABLE IF NOT EXISTS app_payment_file (
  pay_num    INT        NOT NULL,
  file_id    INT        NOT NULL,
  late       TINYINT(1) NOT NULL DEFAULT 0,         -- 승인이 난 뒤 추가한 파일
  PRIMARY KEY (pay_num, file_id),
  UNIQUE KEY uk_file (file_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
