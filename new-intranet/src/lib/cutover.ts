/**
 * 넘어가는 날 「전환」 예약과 자동 가져오기 기록.
 * 화면(시스템 설정 > 자료 가져오기·전환)은 예약만 남기고, 실제 작업은 15분마다 도는 가져오기 작업(scripts/sync-job.ts)이
 * 다음 회차에 한다: 백업 → 시험 자료를 버리고 예전 인트라넷 자료로 통째로 바꾸기 → 구버전 자료 다시 넣기 → 자동 가져오기 멈춤.
 *
 * 전환 방식은 한 가지로 정해져 있다 (사용자 결정 2026-11-26, 고르는 칸 없음):
 *   남김   = 시스템 설정, 이 시스템에서 바꾼 비밀번호, 변경 기록, 업체에 나눠 채운 은행·계좌번호·예금주
 *   비움   = 시험으로 입력한 업무 자료와 거기에 붙은 기록 (CUTOVER_WIPE)
 *   바뀜   = 프로젝트·견적 줄·지급요청·법인카드·직원·업체·클라이언트·비용 분류는 예전 인트라넷의 마지막 자료로
 *            (그 뒤 새 인트라넷에서 지웠던 예전 프로젝트를 다시 지우고, 2027년 번호부터 겹치거나 없는 번호에 새 번호를 붙인다. 사용자 결정 2026-12-10)
 */
import { exec, one, rows, type Db, pool, nowKst } from "./db";
import { KEEP_OLD_ON_CUTOVER, NATIVE_ID_START, PAYMENT_TABLES } from "./paymentTables";

/** broken = 자료를 바꾸기 시작한 뒤 멈춤. 자료가 일부만 바뀌었을 수 있어 다시 예약해 끝낼 때까지 저장을 막는다 */
export type CutoverStatus = "requested" | "running" | "done" | "failed" | "broken" | "canceled";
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
export const CUTOVER_WIPE: { table: string; label: string; where?: string }[] = [
  { table: "app_project_carry", label: "이월 확정·그 해에 둠" },
  { table: "app_ledger", label: "회계 원장 대조표" },
  ...PAYMENT_TABLES.map((t) =>
    KEEP_OLD_ON_CUTOVER.has(t.table) ? { ...t, label: `${t.label}(이 시스템 번호 것만)`, where: `pay_num >= ${NATIVE_ID_START}` } : t,
  ),
  { table: "app_approval_log", label: "결재 기록" },
  { table: "app_mail_log", label: "반려 메일 기록" },
  { table: "app_sync_log", label: "자료 가져오기 기록" },
  { table: "app_project_code_seq", label: "프로젝트 번호 발급 기록" },
  { table: "app_submit_token", label: "두 번 눌림 방지 표" },
];
/** 표가 아직 없다는 오류인가(그때만 「없음」으로 넘기고 다른 오류는 그대로 올린다. 점검 D-12) */
export const noTable = (e: unknown) => (e as { errno?: number })?.errno === 1146;

/** 전환하면 비워질 건수 (예약 화면에 보여 준다). 표가 아직 없으면 0 */
export async function cutoverWipeCounts(): Promise<{ label: string; n: number }[]> {
  const out: { label: string; n: number }[] = [];
  for (const w of CUTOVER_WIPE) {
    if (w.table === "app_submit_token") continue;
    let n = 0;
    try {
      n = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM \`${w.table}\`${w.where ? ` WHERE ${w.where}` : ""}`))?.n ?? 0);
    } catch (e) {
      if (!noTable(e)) throw e;
    }
    out.push({ label: w.label, n });
  }
  return out;
}

const now = () => nowKst();

export async function getCutover(db: Db = pool()): Promise<Cutover | null> {
  return (await one<Cutover>("SELECT * FROM app_cutover WHERE id = 1", [], db)) ?? null;
}

/** 멈춘 전환을 다시 예약했을 때 message 앞에 붙는 말 */
export const AFTER_BROKEN = "[멈춘 전환을 다시 예약함] ";

/** 예약. 이미 예약·진행 중이거나 끝났으면 거절한다. 두 사람이 동시에 눌러도 한 사람만 예약된다 */
export async function requestCutover(by: { neo_id: string; neo_name?: string | null }): Promise<string | null> {
  await exec("INSERT IGNORE INTO app_cutover (id, status) VALUES (1, 'canceled')");
  // 멈춤(broken)에서 다시 예약하면 그 사실을 message 에 남긴다: 취소하면 다시 멈춤으로 돌아가 저장을 계속 막는다 (검토 12-16)
  const r = await exec(
    // message 를 status 보다 먼저 적는다 (MySQL은 SET을 왼쪽부터 적용해, 뒤에서 보는 status 는 이미 바뀐 값이다)
    `UPDATE app_cutover SET message = IF(status = 'broken', LEFT(CONCAT(?, COALESCE(message, '')), 1000), NULL),
            status = 'requested', requested_by = ?, requested_name = ?, requested_at = ?, started_at = NULL, finished_at = NULL
     WHERE id = 1 AND status NOT IN ('requested', 'running', 'done')`,
    [AFTER_BROKEN, by.neo_id, by.neo_name ?? null, now()],
  );
  if (r.affectedRows > 0) return null;
  const cur = await getCutover();
  if (cur?.status === "done") return "이미 전환이 끝났습니다.";
  return `이미 전환이 예약되어 있습니다${cur?.requested_name ? ` (${cur.requested_name})` : ""}.`;
}

/**
 * 전환이 예약됐거나 진행 중이면 저장을 받지 않는다: 그때 저장한 내용은 전환이 끝나면 사라진다.
 * 막을 까닭이 없으면 null. 표가 아직 없으면 막지 않는다.
 */
export async function savesBlocked(): Promise<string | null> {
  let st: string | undefined;
  try {
    st = (await one<{ status: string }>("SELECT status FROM app_cutover WHERE id = 1"))?.status;
  } catch (e) {
    if (noTable(e)) return null;
    throw e; // DB가 흔들려 상태를 모르면 저장을 받지 않는다
  }
  if (st === "running") return "지금 예전 인트라넷 자료로 바꾸는 전환이 진행 중이라 저장할 수 없습니다. 전환이 끝난 뒤 다시 저장해 주세요.";
  if (st === "broken") return "전환이 중간에 멈춰 자료가 일부만 바뀌었을 수 있어 저장할 수 없습니다. 관리팀이 시스템 설정 > 자료 가져오기·전환에서 다시 예약해 끝내야 합니다.";
  if (st === "requested") return "전환이 예약되어 있어 저장할 수 없습니다. 지금 저장하면 전환 때 사라집니다. 전환이 끝난 뒤 다시 저장해 주세요.";
  return null;
}

/** 아직 시작하지 않은 예약만 취소할 수 있다 */
export async function cancelCutover(): Promise<boolean> {
  const r = await exec(
    "UPDATE app_cutover SET status = IF(LEFT(COALESCE(message, ''), ?) = ?, 'broken', 'canceled'), finished_at = ? WHERE id = 1 AND status = 'requested'",
    [AFTER_BROKEN.length, AFTER_BROKEN, now()],
  );
  return r.affectedRows > 0;
}

/* ───── 가져오기 작업 쪽 ───── */

/** 예약을 집어 '진행 중'으로 바꾼다. 집었으면 그 내용을 돌려준다 */
export async function takeCutover(): Promise<Cutover | null> {
  const r = await exec("UPDATE app_cutover SET status = 'running', started_at = ? WHERE id = 1 AND status = 'requested'", [now()]);
  return r.affectedRows > 0 ? await getCutover() : null;
}
/** broken: 자료를 바꾸기 시작한 뒤 멈춤(저장을 계속 막는다) */
export async function finishCutover(ok: boolean, message: string, broken = false) {
  // 멈춘(broken) 전환을 다시 예약해 돌다가 표를 바꾸기 전에 실패해도, 앞 회차가 바꾸다 만 자료는 그대로다.
  // 이때 '실패'로 적으면 저장과 가져오기가 다시 열리므로 계속 '멈춤'으로 둔다 (검토 12-16)
  const wasBroken = !ok && !broken && (await getCutover())?.message?.startsWith(AFTER_BROKEN);
  const msg = wasBroken ? `앞서 멈춘 전환의 자료가 그대로라 저장을 계속 막아 둡니다. ${message}` : message;
  await exec("UPDATE app_cutover SET status = ?, finished_at = ?, message = ? WHERE id = 1", [
    ok ? "done" : broken || wasBroken ? "broken" : "failed",
    now(),
    msg.slice(0, 1000),
  ]);
}
/** 전환 작업이 예약을 집은 뒤 아직 시작할 때가 아니면 예약 상태로 되돌린다 */
export async function releaseCutover() {
  await exec("UPDATE app_cutover SET status = 'requested', started_at = NULL WHERE id = 1 AND status = 'running'");
}
/** 명령줄(deploy/cutover.sh)로 전환을 시작할 때도 '진행 중'으로 적어, 그동안 화면이 저장을 받지 않게 한다 */
export async function markCutoverRunning() {
  await exec(
    `INSERT INTO app_cutover (id, status, requested_at, started_at) VALUES (1, 'running', ?, ?) AS new_row
     ON DUPLICATE KEY UPDATE message = IF(app_cutover.status = 'broken' OR LEFT(COALESCE(app_cutover.message, ''), CHAR_LENGTH(?)) = ?, ?, NULL), status = 'running', started_at = new_row.started_at, finished_at = NULL`,
    // 멈춘 상태(또는 멈춘 뒤 화면에서 다시 예약한 상태)에서 명령줄로 다시 하다 실패해도 '멈춤'이 풀리지 않게 표시를 남긴다(message 를 status 보다 먼저 적는다)
    [now(), now(), AFTER_BROKEN, AFTER_BROKEN, AFTER_BROKEN],
  );
}
/** 명령줄(deploy/cutover.sh)로 전환했을 때도 화면에 '끝남'으로 보이게 적는다 */
export async function recordCutoverDone(message: string) {
  await exec(
    `INSERT INTO app_cutover (id, status, requested_at, started_at, finished_at, message)
     VALUES (1, 'done', ?, ?, ?, ?) AS new_row
     ON DUPLICATE KEY UPDATE status = 'done', finished_at = new_row.finished_at, message = new_row.message`,
    [now(), now(), now(), message.slice(0, 1000)],
  );
}

/* ───── 가져오기 기록 (app_sync_log) ───── */

export type SyncLogRow = { id: number; run_at: string; kind: string; tbl: string; pk: string; detail: string };
export async function recentSyncLog(limit = 100): Promise<SyncLogRow[]> {
  try {
    return await rows<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind NOT IN ('확인', '실패') ORDER BY id DESC LIMIT ?", [limit]);
  } catch (e) {
    if (noTable(e)) return []; // 가져오기가 아직 한 번도 돌지 않아 표가 없음
    throw e;
  }
}
/** 가져오기 작업이 한 회차의 결과를 한 줄로 남긴다 */
export async function noteSyncRun(detail: string) {
  try {
    await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실행', '', '', ?)", [now(), detail.slice(0, 500)]);
  } catch (e) {
    if (!noTable(e)) throw e; // 기록 표가 없으면 넘어간다
  }
}
/** 가져오기 작업이 실패하면 까닭을 한 줄 남긴다(화면에서 '바뀐 것 없음'과 '실패'를 가려 볼 수 있게) */
export async function noteSyncFail(detail: string) {
  try {
    await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실패', '', '', ?)", [now(), detail.slice(0, 500)]);
  } catch (e) {
    if (!noTable(e)) throw e; // 기록 표가 없으면 넘어간다
  }
}
/** 가져오기 작업이 마지막으로 무사히 돈 시각. 바뀐 것이 없어도 적는다(한 줄만 두고 고쳐 쓴다) */
export async function noteSyncCheck(detail: string) {
  try {
    await exec("DELETE FROM app_sync_log WHERE kind = '확인'");
    await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '확인', '', '', ?)", [now(), detail.slice(0, 500)]);
  } catch (e) {
    if (!noTable(e)) throw e; // 기록 표가 없으면 넘어간다
  }
}
export type SyncHealth = { checked: SyncLogRow | null; failed: SyncLogRow | null };
/** 마지막으로 무사히 돈 때와 마지막 실패 */
export async function syncHealth(): Promise<SyncHealth> {
  try {
    const last = (kind: string) => one<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind = ? ORDER BY id DESC LIMIT 1", [kind]);
    return { checked: (await last("확인")) ?? null, failed: (await last("실패")) ?? null };
  } catch (e) {
    if (noTable(e)) return { checked: null, failed: null };
    throw e;
  }
}
