-- 시스템 설정 「회사 로고」에서 업로드한 이미지(사용자 요청 2026-12-30). 지금 쓰는 것 하나만 둔다(id = 1). 행이 없으면 기본 로고.
-- 설정 값(app_setting)은 화면마다 통째로 읽으므로 이미지는 여기에 따로 두고, 거기에는 번호와 크기만 적는다(src/lib/logoRules.ts).
-- 버킷이 아니라 DB 에 두는 까닭: 설정 값과 한 트랜잭션에서 바뀌고, DB 를 되살리면 함께 되살아난다.
CREATE TABLE IF NOT EXISTS app_logo (
  id TINYINT NOT NULL,
  hash CHAR(16) NOT NULL,
  mime VARCHAR(20) NOT NULL,
  img MEDIUMBLOB NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
