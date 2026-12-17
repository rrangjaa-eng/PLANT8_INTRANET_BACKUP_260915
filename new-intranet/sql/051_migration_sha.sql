-- 실행한 sql/ 파일의 내용 지문(K4-03). 이미 돈 파일을 고치면 운영에는 반영되지 않는데 새 시험 DB에는 반영돼 시험이 통과했다.
-- applySchema 가 켤 때마다 지금 파일의 지문(주석 뺀 문장)과 견주어 다르면 멈춘다. 처음 한 번은 지금 파일 지문으로 채운다.
ALTER TABLE app_migration ADD COLUMN sha CHAR(64) NULL AFTER applied_at;
