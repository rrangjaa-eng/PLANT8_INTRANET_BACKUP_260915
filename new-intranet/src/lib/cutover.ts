/**
 * 넘어가는 날 「전환」 예약과 자동 가져오기 기록.
 * 화면(시스템 설정 > 자료 가져오기·전환)은 예약만 남기고, 실제 작업은 15분마다 도는 가져오기 작업(scripts/sync-job.ts)이
 * 다음 회차에 한다: 백업 → 시험 자료를 버리고 예전 인트라넷 자료로 통째로 바꾸기 → 구버전 자료 다시 넣기 → 자동 가져오기 멈춤.
 */
import { exec, one, rows, type Db, pool } from "./db";

export type CutoverStatus = "requested" | "running" | "done" | "failed" | "canceled";
export type Cutover = {
  status: CutoverStatus;
  keep_settings: number;
  keep_passwords: number;
  keep_logs: number;
  keep_accounts: number;
  requested_by: string | null;
  requested_name: string | null;
  requested_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  message: string | null;
};
export type CutoverOptions = { keepSettings: boolean; keepPasswords: boolean; keepLogs: boolean; keepAccounts: boolean };
/** 기본값: 관리자 설정과 업체 은행·계좌번호·예금주는 두고, 비밀번호는 예전 인트라넷 것으로, 시험하며 쌓인 기록은 지운다 */
export const CUTOVER_DEFAULTS: CutoverOptions = { keepSettings: true, keepPasswords: false, keepLogs: false, keepAccounts: true };

const now = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace("T", " ");

export async function ensureCutoverTable(db: Db = pool()) {
  await exec(
    `CREATE TABLE IF NOT EXISTS app_cutover (
       id TINYINT NOT NULL PRIMARY KEY,
       status VARCHAR(12) NOT NULL,
       keep_settings TINYINT NOT NULL DEFAULT 1,
       keep_passwords TINYINT NOT NULL DEFAULT 0,
       keep_logs TINYINT NOT NULL DEFAULT 0,
       requested_by VARCHAR(45) NULL,
       requested_name VARCHAR(45) NULL,
       requested_at DATETIME NULL,
       started_at DATETIME NULL,
       finished_at DATETIME NULL,
       message VARCHAR(1000) NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    [],
    db,
  );
  const col = await one("SELECT 1 AS x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_cutover' AND COLUMN_NAME = 'keep_accounts'", [], db);
  if (!col) await exec("ALTER TABLE app_cutover ADD COLUMN keep_accounts TINYINT NOT NULL DEFAULT 1 AFTER keep_logs", [], db);
}

export async function getCutover(db: Db = pool()): Promise<Cutover | null> {
  await ensureCutoverTable(db);
  return (await one<Cutover>("SELECT * FROM app_cutover WHERE id = 1", [], db)) ?? null;
}

/** 예약. 이미 예약·진행 중이거나 끝났으면 거절한다 */
export async function requestCutover(by: { neo_id: string; neo_name?: string | null }, o: CutoverOptions): Promise<string | null> {
  const cur = await getCutover();
  if (cur?.status === "done") return "이미 전환이 끝났습니다.";
  if (cur?.status === "requested" || cur?.status === "running") return "이미 전환이 예약되어 있습니다.";
  await exec(
    `INSERT INTO app_cutover (id, status, keep_settings, keep_passwords, keep_logs, keep_accounts, requested_by, requested_name, requested_at, started_at, finished_at, message)
     VALUES (1, 'requested', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)
     ON DUPLICATE KEY UPDATE status = VALUES(status), keep_settings = VALUES(keep_settings), keep_passwords = VALUES(keep_passwords), keep_logs = VALUES(keep_logs), keep_accounts = VALUES(keep_accounts),
       requested_by = VALUES(requested_by), requested_name = VALUES(requested_name), requested_at = VALUES(requested_at), started_at = NULL, finished_at = NULL, message = NULL`,
    [o.keepSettings ? 1 : 0, o.keepPasswords ? 1 : 0, o.keepLogs ? 1 : 0, o.keepAccounts ? 1 : 0, by.neo_id, by.neo_name ?? null, now()],
  );
  return null;
}

/** 아직 시작하지 않은 예약만 취소할 수 있다 */
export async function cancelCutover(): Promise<boolean> {
  await ensureCutoverTable();
  const r = await exec("UPDATE app_cutover SET status = 'canceled', finished_at = ? WHERE id = 1 AND status = 'requested'", [now()]);
  return r.affectedRows > 0;
}

/* ───── 가져오기 작업 쪽 ───── */

/** 예약을 집어 '진행 중'으로 바꾼다. 집었으면 그 내용을 돌려준다 */
export async function takeCutover(): Promise<Cutover | null> {
  await ensureCutoverTable();
  const r = await exec("UPDATE app_cutover SET status = 'running', started_at = ? WHERE id = 1 AND status = 'requested'", [now()]);
  return r.affectedRows > 0 ? await getCutover() : null;
}
export async function finishCutover(ok: boolean, message: string) {
  await ensureCutoverTable();
  await exec("UPDATE app_cutover SET status = ?, finished_at = ?, message = ? WHERE id = 1", [ok ? "done" : "failed", now(), message.slice(0, 1000)]);
}
/** 명령줄(deploy/cutover.sh)로 전환했을 때도 화면에 '끝남'으로 보이게 적는다 */
export async function recordCutoverDone(message: string, o: CutoverOptions) {
  await ensureCutoverTable();
  await exec(
    `INSERT INTO app_cutover (id, status, keep_settings, keep_passwords, keep_logs, keep_accounts, requested_at, started_at, finished_at, message)
     VALUES (1, 'done', ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = 'done', finished_at = VALUES(finished_at), message = VALUES(message)`,
    [o.keepSettings ? 1 : 0, o.keepPasswords ? 1 : 0, o.keepLogs ? 1 : 0, o.keepAccounts ? 1 : 0, now(), now(), now(), message.slice(0, 1000)],
  );
}

/* ───── 가져오기 기록 (app_sync_log) ───── */

export type SyncLogRow = { id: number; run_at: string; kind: string; tbl: string; pk: string; detail: string };
export async function recentSyncLog(limit = 100): Promise<SyncLogRow[]> {
  try {
    return await rows<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log ORDER BY id DESC LIMIT ?", [limit]);
  } catch {
    return []; // 가져오기가 아직 한 번도 돌지 않아 표가 없음
  }
}
/** 가져오기 작업이 한 회차의 결과를 한 줄로 남긴다 */
export async function noteSyncRun(detail: string) {
  try {
    await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실행', '', '', ?)", [now(), detail.slice(0, 500)]);
  } catch {
    /* 기록 표가 없으면 넘어간다 */
  }
}
