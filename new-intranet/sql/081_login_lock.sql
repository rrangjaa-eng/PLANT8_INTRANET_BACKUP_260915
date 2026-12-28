-- 로그인 실패 잠금 (결정 2026-12-28 동시-22: 12-16 「로그인 손대지 않음」을 바꿈).
--   같은 아이디로 비밀번호를 5번 연달아 틀리면 그 계정을 잠그고, 관리팀이 직원현황에서 「잠금 풀기」로 푼다.
--   fail_count: 마지막으로 맞힌 뒤 연달아 틀린 횟수. 맞히면 0.
--   locked_at : 잠긴 때. NULL이면 안 잠김. 비밀번호를 새로 정하면(setPassword) 함께 풀린다.
-- 두 칸을 한 문장으로 더한다: 나눠 더하다 사이에서 끊기면 한 칸만 생긴 채 다시 켤 때마다 「이미 있는 칸」으로 서버가 멈춘다.
-- 비밀번호 줄에 두어 직원 삭제·없어진 직원 정리·새 비밀번호와 같은 길을 탄다(따로 표를 두면 지우는 곳을 하나 더 챙겨야 한다).
ALTER TABLE app_member_auth ADD COLUMN fail_count INT NOT NULL DEFAULT 0 AFTER pass_hash,
  ADD COLUMN locked_at DATETIME NULL AFTER fail_count;
