/**
 * 넘어가는 날 「전환」 예약과 자동 가져오기 기록.
 * 화면(시스템 설정 > 자료 가져오기·전환)은 예약만 남기고, 실제 작업은 15분마다 도는 가져오기 작업(scripts/sync-job.ts)이
 * 다음 회차에 한다: 백업 → 시험 자료를 버리고 예전 인트라넷 자료로 통째로 바꾸기 → 구버전 자료 다시 넣기 → 자동 가져오기 멈춤.
 *
 * 전환 방식은 한 가지로 정해져 있다 (사용자 결정 2026-11-26, 고르는 칸 없음):
 *   남김   = 시스템 설정, 이 시스템에서 바꾼 비밀번호, 변경 기록, 업체에 나눠 채운 은행·계좌번호·예금주
 *   비움   = 시험으로 입력한 업무 자료와 거기에 붙은 기록 (CUTOVER_WIPE)
 *   바뀜   = 프로젝트·견적 줄·지급요청·법인카드·직원·업체·클라이언트·비용 분류는 예전 인트라넷의 마지막 자료로
 * app_cutover 표의 keep_* 칸은 예전에 고르던 흔적이라 읽지 않는다.
 */
import { exec, one, rows, type Db, pool } from "./db";

export type CutoverStatus = "requested" | "running" | "done" | "failed" | "canceled";
export type Cutover = {
  status: CutoverStatus;
  requested_by: string | null;
  requested_name: string | null;
  requested_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  message: string | null;
};
/**
 * 전환 때 비우는 표와 화면에 보여 줄 이름. 모두 시험 자료의 번호에 붙어 있어, 남기면 같은 번호의 다른 자료에 잘못 붙는다.
 * (결재 기록은 지급요청서 인쇄본의 결재란 이름에 쓰인다. 번호 발급 기록을 비우면 다음 번호는 남은 프로젝트의 가장 큰 번호 뒤로 이어진다.)
 */
export const CUTOVER_WIPE: { table: string; label: string }[] = [
  { table: "app_project_carry", label: "이월 확정·올해에 둠" },
  { table: "app_ledger", label: "회계 원장 대조표" },
  { table: "app_payment_due", label: "지급예정일" },
  { table: "app_payment_account", label: "지급요청서에 나눠 둔 계좌" },
  { table: "app_payment_note", label: "지급희망일 사유" },
  { table: "app_approval_log", label: "결재 기록" },
  { table: "app_mail_log", label: "반려 메일 기록" },
  { table: "app_sync_log", label: "자료 가져오기 기록" },
  { table: "app_project_code_seq", label: "프로젝트 번호 발급 기록" },
  { table: "app_submit_token", label: "두 번 눌림 방지 표" },
];
/** 전환하면 비워질 건수 (예약 화면에 보여 준다). 표가 아직 없으면 0 */
export async function cutoverWipeCounts(): Promise<{ label: string; n: number }[]> {
  const out: { label: string; n: number }[] = [];
  for (const w of CUTOVER_WIPE) {
    if (w.table === "app_submit_token") continue;
    let n = 0;
    try {
      n = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM \`${w.table}\``))?.n ?? 0);
    } catch {
      n = 0;
    }
    out.push({ label: w.label, n });
  }
  return out;
}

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
export async function requestCutover(by: { neo_id: string; neo_name?: string | null }): Promise<string | null> {
  const cur = await getCutover();
  if (cur?.status === "done") return "이미 전환이 끝났습니다.";
  if (cur?.status === "requested" || cur?.status === "running") return "이미 전환이 예약되어 있습니다.";
  await exec(
    `INSERT INTO app_cutover (id, status, requested_by, requested_name, requested_at, started_at, finished_at, message)
     VALUES (1, 'requested', ?, ?, ?, NULL, NULL, NULL)
     ON DUPLICATE KEY UPDATE status = VALUES(status),
       requested_by = VALUES(requested_by), requested_name = VALUES(requested_name), requested_at = VALUES(requested_at), started_at = NULL, finished_at = NULL, message = NULL`,
    [by.neo_id, by.neo_name ?? null, now()],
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
export async function recordCutoverDone(message: string) {
  await ensureCutoverTable();
  await exec(
    `INSERT INTO app_cutover (id, status, requested_at, started_at, finished_at, message)
     VALUES (1, 'done', ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = 'done', finished_at = VALUES(finished_at), message = VALUES(message)`,
    [now(), now(), now(), message.slice(0, 1000)],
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
