-- 변경 기록 보관 기간 지우기(lib/audit pruneAudit: 페이먼트 7년, 나머지 5년)가 종류·일시로 바로 찾게
ALTER TABLE app_audit_log ADD KEY idx_kind_created (kind, created_at);
