-- 변경 기록 보관 기간 지우기(lib/audit pruneAudit: 「열람」은 1년, 나머지 5년)가 작업·일시로 바로 찾게 (2026-12-17 다른 분야 B-04·V-03)
ALTER TABLE app_audit_log ADD KEY idx_action_created (action, created_at);
