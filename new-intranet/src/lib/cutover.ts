/**
 * 넘어가는 날 「전환」 예약과 자동 가져오기 기록.
 * 화면(시스템 설정 > 자료 가져오기·전환)은 예약만 남기고, 실제 작업은 15분마다 도는 가져오기 작업(scripts/sync-job.ts)이
 * 다음 회차에 한다: 백업 → 시험 자료를 버리고 예전 인트라넷 자료로 통째로 바꾸기 → 구버전 자료 다시 넣기 → 자동 가져오기 멈춤.
 *
 * 전환 방식은 한 가지로 정해져 있다 (고르는 칸 없음):
 *   남김   = CUTOVER_KEEP (예약 화면도 이 글자를 그대로 보여 준다)
 *   비움   = 시험으로 입력한 업무 자료와 거기에 붙은 기록 (CUTOVER_WIPE)
 *   바뀜   = 프로젝트·견적 줄·지급요청·법인카드·직원·업체·클라이언트·비용 분류는 예전 인트라넷의 마지막 자료로
 *            (그 뒤 새 인트라넷에서 지웠던 예전 프로젝트를 다시 지우고, 2027년 번호부터 겹치거나 없는 번호에 새 번호를 붙인다)
 */
import { HOLD_EXISTS_SQL, RESTORE_HOLD_MSG } from "./restoreHold";
import { DB_LIMITS, exec, one, rows, tx, type Db, pool, nowKst } from "./db";
import { SAVE_MAX_MIN, waitSavesDone } from "./saveGate";
import { nativeSql } from "./origin";
import { KEEP_OLD_ON_CUTOVER, PAYMENT_TABLES } from "./paymentTables";
import { dumpWhen } from "./syncDump";

/**
 * 전환 때 그대로 남는 것. 리저브 장부는 전환 전부터 실제로 쓰는 장부라 비우지 않는다(12-24 사용자 결정 「장부·현황은 지금부터」).
 * 장부가 가리키는 예전 인트라넷 클라이언트·프로젝트는 번호가 그대로라 전환 뒤에도 이어진다(전환 전에는 새 인트라넷에서만 만든 것을 고르지 못하게 막음).
 */
export const CUTOVER_KEEP = "시스템 설정, 새 인트라넷에서 바꾼 비밀번호, 변경 기록, 업체에 나눠 채운 은행·계좌번호·예금주, 리저브 장부";

/**
 * 예약 전에 입력을 멈추고 기다릴 시간(분): 마지막 입력이 예전 서버 덤프로 넘어와 15분 가져오기에 반영되는 시간.
 * 예약 화면의 안내와 「최근 이 시간 안에 저장한 사람」(audit.recentEditors)이 같은 값을 쓴다
 */
export const CUTOVER_QUIET_MIN = 20;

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
  /** 1 = 자료를 바꾸다 멈춘 전환을 다시 예약·실행하는 중 (sql/018) */
  from_broken: number;
  /** 예약할 때 화면에 보인(마지막으로 반영된) 덤프 sync/<시각>.fp.txt. 전환은 이 덤프로만 한다 (sql/050) */
  dump_ref: string | null;
  /** 전환 직후 옛 표 사진을 뜬 때 / 한 달 뒤 정리로 사진을 지운 때 / 전환 대조표(JSON) (sql/060, afterCutover.ts) */
  snapshot_at: string | null;
  closed_at: string | null;
  report: string | null;
};
/**
 * 전환 때 비우는 표와 화면에 보여 줄 이름. 모두 시험 자료의 번호에 붙어 있어, 남기면 같은 번호의 다른 자료에 잘못 붙는다.
 * (결재 기록은 지급요청서 인쇄본의 결재란 이름에 쓰인다. 번호 발급 기록을 비우면 다음 번호는 남은 프로젝트의 가장 큰 번호 뒤로 이어진다.)
 */
export const CUTOVER_WIPE: { table: string; label: string; where?: string }[] = [
  { table: "app_project_carry", label: "이월 확정·이월 안 함" },
  { table: "app_ledger", label: "회계 원장 대조표" },
  ...PAYMENT_TABLES.map((t) =>
    KEEP_OLD_ON_CUTOVER.has(t.table) ? { ...t, label: `${t.label}(새 인트라넷에서 만든 페이먼트 것만)`, where: nativeSql("QUOTATION_PAYMENT", "pay_num") } : t,
  ),
  { table: "app_approval_log", label: "결재 기록" },
  { table: "app_mail_log", label: "반려 메일 기록" },
  { table: "app_sync_log", label: "자료 가져오기 기록" },
  { table: "app_project_code_seq", label: "프로젝트 번호 발급 기록" },
  // 만든 자료의 주소(/projects/12 등)가 시험 자료를 가리키므로 비운다. 리저브 장부는 남으므로 장부를 만든 표도 남긴다: 지우면 전환 전에 연 화면을 다시 보낼 때 장부에 두 번 등록된다.
  // 남길 것은 저장과 함께 적은 표시(kept, sql/082)로 정한다. 주소는 그 표시가 없던 버전이 적은 줄에만 필요하다(표는 이틀 뒤 지워진다)
  { table: "app_submit_token", label: "두 번 눌림 방지 표", where: "kept = 0 AND COALESCE(made_url, '') NOT LIKE '/reserve%'" },
];
/** 전환하면 비워질 건수 (예약 화면에 보여 준다) */
export async function cutoverWipeCounts(): Promise<{ label: string; n: number }[]> {
  const out: { label: string; n: number }[] = [];
  for (const w of CUTOVER_WIPE) {
    if (w.table === "app_submit_token") continue;
    const n = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM \`${w.table}\`${w.where ? ` WHERE ${w.where}` : ""}`))?.n ?? 0);
    out.push({ label: w.label, n });
  }
  return out;
}

const now = () => nowKst();

export async function getCutover(db: Db = pool()): Promise<Cutover | null> {
  return (await one<Cutover>("SELECT * FROM app_cutover WHERE id = 1", [], db)) ?? null;
}

/**
 * 전환이 끝났는가(예전 인트라넷 자료를 더는 가져오지 않는가). 끝나기 전(병행 기간)에는 예전 인트라넷 자료가 15분마다 들어오고
 * 전환 때 통째로 다시 덮이므로, 새 인트라넷에서만 바꾼 「옛 표에 글자로 적힌 값」(팀 이름 등)은 옛 값으로 되돌아온다.
 */
export async function cutoverDone(db: Db = pool()): Promise<boolean> {
  return (await getCutover(db))?.status === "done";
}

/**
 * 상태 옮기기: 읽은 상태(from)일 때만 바꾼다. 그 사이 다른 곳이 상태를 바꿨으면 0을 돌려준다.
 * 다음 상태를 정하는 판단은 모두 읽은 값으로 코드에서 한다(UPDATE 안에서 다른 칸을 읽어 정하지 않는다).
 */
async function moveCutover(from: CutoverStatus, set: Record<string, unknown>, db: Db = pool()): Promise<number> {
  const keys = Object.keys(set);
  const r = await exec(`UPDATE app_cutover SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = 1 AND status = ?`, [
    ...keys.map((k) => set[k] as never),
    from,
  ], db);
  return r.affectedRows;
}
const ensureRow = () => exec("INSERT IGNORE INTO app_cutover (id, status) VALUES (1, 'canceled')");

/**
 * 예약하면 어느 예전 인트라넷 자료(덤프)로 바꿀지. 화면과 예약이 같은 이 함수를 쓴다.
 *   - 보통: 반영된 자료(imported_ref). 올라왔는데 반영 전인 새 자료(pending_ref)가 있으면 예약하지 않는다(사람이 본 시각과 실제 자료가 같게).
 *   - 멈춤(broken)에서 다시 예약: 버킷의 가장 새 자료(pending_ref, 없으면 imported_ref). 멈춘 동안은 바뀐 것만 가져오기를 하지 않아
 *     새 자료가 「반영 전」으로 남기만 하므로, 보통 규칙을 쓰면 다시 예약할 길이 없다. 어차피 통째로 바꾸는 작업이라 가장 새 자료로 한다.
 */
export function cutoverRef(status: CutoverStatus | undefined, st: Pick<SyncState, "imported_ref" | "pending_ref"> | null): { ref: string } | { why: string } {
  if (status === "broken") {
    const ref = st?.pending_ref ?? st?.imported_ref;
    return ref ? { ref } : { why: "아직 넘어온 예전 인트라넷 자료가 없어 예약할 수 없습니다." };
  }
  if (!st?.imported_ref) return { why: "아직 넘어온 예전 인트라넷 자료가 없어 예약할 수 없습니다. 자동 가져오기가 한 번 성공한 뒤 예약하세요." };
  if (st.pending_ref)
    return { why: `예전 인트라넷 새 자료(${dumpWhen(st.pending_ref)})가 올라와 아직 반영 전입니다. 다음 자동 가져오기(매시 5·20·35·50분) 뒤에 화면의 시각을 확인하고 다시 예약하세요.` };
  return { ref: st.imported_ref };
}

/** 예약이 이미 시작한 저장을 기다리는 시간. 그동안 새 저장은 관문에서 기다리므로 잠금 대기 한도(15초)보다 짧아야 한다 */
const SETTLE_MS = (DB_LIMITS.lockWaitSec * 1000) / 2;
/** 예약하지 않기로 해 트랜잭션을 되돌린다 */
class NotNow extends Error {}

/**
 * 예약. 이미 예약·진행 중이거나 끝났으면 거절한다. 두 사람이 동시에 눌러도 한 사람만 예약된다.
 * 확정하기 전에 이미 시작한 저장이 끝나기를 기다려 최근 저장한 사람을 다시 본다(saveGate.ts). 새 저장은 그동안 관문에서 기다린다.
 * check: 그때 부른다(받은 연결로만 읽는다). 까닭을 돌려주면 예약하지 않은 것으로 되돌리고 그 까닭을 돌려준다.
 * shownRef: 예약 화면에 보여 준 덤프(cutoverRef). 전환은 이 덤프로만 한다. 화면을 연 뒤 그 값이 바뀌었으면 예약하지 않는다.
 */
export async function requestCutover(by: { neo_id: string; neo_name?: string | null }, shownRef: string, check: (db: Db) => Promise<string | null> = async () => null): Promise<string | null> {
  await ensureRow();
  const cur = (await getCutover())!;
  if (cur.status === "done") return "이미 전환이 끝났습니다.";
  if (cur.status === "requested" || cur.status === "running")
    return `이미 전환이 예약되어 있습니다${cur.requested_name ? ` (${cur.requested_name})` : ""}.`;
  const target = cutoverRef(cur.status, await getSyncState());
  if ("why" in target) return target.why;
  if (shownRef !== target.ref)
    return `화면을 연 뒤 예전 인트라넷 자료가 바뀌었습니다(${dumpWhen(target.ref)}). 화면을 새로 고쳐 시각을 확인하고 다시 예약하세요.`;
  // 멈춤(broken)에서 다시 예약하면 from_broken 칸에 적는다: 취소하거나 바꾸기 전에 실패해도 다시 멈춤으로 돌아가 저장을 계속 막는다
  const fromBroken = cur.status === "broken";
  const set = {
    status: "requested",
    from_broken: fromBroken ? 1 : 0,
    dump_ref: target.ref,
    message: fromBroken ? cur.message : null, // 왜 멈췄는지는 그대로 보여 준다
    requested_by: by.neo_id,
    requested_name: by.neo_name ?? null,
    requested_at: now(),
    started_at: null,
    finished_at: null,
  };
  let why: string | null = null;
  const n = await tx(async (c) => {
    why = null;
    const moved = await moveCutover(cur.status, set, c);
    if (!moved) return 0;
    why = (await waitSavesDone(SETTLE_MS, c)) ? await check(c) : "지금 저장 중인 직원이 있어 예약하지 않았습니다. 저장이 끝난 뒤(몇 분 안) 다시 눌러 주세요.";
    if (why) throw new NotNow();
    return moved;
    // 이 연결 하나로 끝낸다(기다리는 저장들이 다른 연결을 다 쥐고 있을 수 있다). 기다린 뒤 확정된 것을 보려고 문장마다 새로 읽는다
  }, undefined, { readCommitted: true }).catch((e) => {
    if (e instanceof NotNow) return 0;
    throw e;
  });
  if (why) return why;
  if (n > 0) return null;
  const again = await getCutover();
  if (again?.status === "done") return "이미 전환이 끝났습니다.";
  return `이미 전환이 예약되어 있습니다${again?.requested_name ? ` (${again.requested_name})` : ""}.`;
}

/**
 * 전환이 예약됐거나 진행 중이면 저장을 받지 않는다: 그때 저장한 내용은 전환이 끝나면 사라진다.
 * 막을 까닭이 없으면 null. DB가 흔들려 상태를 모르면 오류를 올린다(저장을 받지 않는다).
 */
export async function savesBlocked(): Promise<string | null> {
  // 전환 상태와 DB 되살리기 표시(src/lib/restoreHold.ts)를 한 번에 묻는다(저장마다 도는 검사라 왕복 한 번)
  const r = await one<{ status: string | null; held: number }>(`SELECT (SELECT status FROM app_cutover WHERE id = 1) status, ${HOLD_EXISTS_SQL} held`);
  if (Number(r?.held) === 1) return RESTORE_HOLD_MSG;
  const st = r?.status;
  if (st === "running") return "지금 예전 인트라넷 자료로 바꾸는 전환이 진행 중이라 저장할 수 없습니다. 전환이 끝난 뒤 다시 저장해 주세요.";
  if (st === "broken") return "전환이 중간에 멈춰 자료가 일부만 바뀌었을 수 있어 저장할 수 없습니다. 관리팀이 시스템 설정 > 자료 가져오기·전환에서 다시 예약해 끝내야 합니다.";
  if (st === "requested") return "전환이 예약되어 있어 저장할 수 없습니다. 지금 저장하면 전환 때 사라집니다. 전환이 끝난 뒤 다시 저장해 주세요.";
  return null;
}

/** 아직 시작하지 않은 예약만 취소할 수 있다. 멈춘 전환을 다시 예약했던 것이면 멈춤으로 돌아간다 */
export async function cancelCutover(): Promise<boolean> {
  const cur = await getCutover();
  if (cur?.status !== "requested") return false;
  return (await moveCutover("requested", { status: cur.from_broken ? "broken" : "canceled", finished_at: now() })) > 0;
}

/* ───── 가져오기 작업 쪽 ───── */

/** 예약을 집어 '진행 중'으로 바꾼다. 집었으면 그 내용을 돌려준다 */
export async function takeCutover(): Promise<Cutover | null> {
  return (await moveCutover("requested", { status: "running", started_at: now() })) > 0 ? await getCutover() : null;
}
/** broken: 자료를 바꾸기 시작한 뒤 멈춤(저장을 계속 막는다) */
export async function finishCutover(ok: boolean, message: string, broken = false) {
  // 멈춘(broken) 전환을 다시 하다가 표를 바꾸기 전에 실패해도, 앞 회차가 바꾸다 만 자료는 그대로다.
  // 이때 '실패'로 적으면 저장과 가져오기가 다시 열리므로 계속 '멈춤'으로 둔다
  const wasBroken = !ok && !broken && !!(await getCutover())?.from_broken;
  const msg = wasBroken ? `앞서 멈춘 전환의 자료가 그대로라 저장을 계속 막아 둡니다. ${message}` : message;
  await exec("UPDATE app_cutover SET status = ?, finished_at = ?, message = ? WHERE id = 1", [
    ok ? "done" : broken || wasBroken ? "broken" : "failed",
    now(),
    msg.slice(0, 1000),
  ]);
}
/** 막기 전에 시작한 저장이 끝나기를 기다린 뒤 전환을 시작한다(가져오기 작업이 표를 바꾸기 전에 부른다) */
export async function settleSaves() {
  if (!(await waitSavesDone((SAVE_MAX_MIN + 1) * 60_000))) throw new Error("진행 중인 직원 저장이 끝나지 않아 전환을 시작하지 않았습니다. 잠시 뒤 다시 하세요");
}
/** 명령줄(deploy/cutover.sh)로 전환을 시작할 때도 '진행 중'으로 적어, 그동안 화면이 저장을 받지 않게 한다 */
export async function markCutoverRunning() {
  await ensureRow();
  // 화면에서 같은 때 예약·취소하면 상태가 바뀌어 0건이 된다. 다시 읽어 몇 번 해 본다
  for (let i = 0; i < 5; i++) {
    const cur = (await getCutover())!;
    // 멈춘 상태(또는 멈춘 뒤 화면에서 다시 예약한 상태)에서 명령줄로 다시 하다 실패해도 '멈춤'이 풀리지 않게 적어 둔다
    const fromBroken = cur.status === "broken" || (cur.status === "requested" && !!cur.from_broken);
    const t = now();
    const n = await moveCutover(cur.status, {
      status: "running",
      from_broken: fromBroken ? 1 : 0,
      dump_ref: null, // 명령줄 전환은 그때 버킷의 최신 덤프로 한다
      message: null,
      requested_at: cur.requested_at ?? t,
      started_at: t,
      finished_at: null,
    });
    if (n > 0) return;
  }
  throw new Error("전환 상태가 계속 바뀌어 '진행 중'으로 적지 못했습니다. 잠시 뒤 다시 실행하세요");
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
// 표는 서버가 켜질 때·가져오기 작업이 시작할 때 만든다(src/lib/schema.ts). 없으면 오류로 드러낸다

export type SyncLogRow = { id: number; run_at: string; kind: string; tbl: string; pk: string; detail: string };
export async function recentSyncLog(limit = 100): Promise<SyncLogRow[]> {
  return rows<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind NOT IN ('확인', '실패') ORDER BY id DESC LIMIT ?", [limit]);
}
/** 가져오기 작업이 한 회차의 결과를 한 줄로 남긴다 */
export async function noteSyncRun(detail: string) {
  await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실행', '', '', ?)", [now(), detail.slice(0, 500)]);
}
/** 가져오기 작업이 실패하면 까닭을 한 줄 남긴다(화면에서 '바뀐 것 없음'과 '실패'를 가려 볼 수 있게) */
export async function noteSyncFail(detail: string) {
  await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실패', '', '', ?)", [now(), detail.slice(0, 500)]);
}
/** 가져오기 작업이 마지막으로 무사히 돈 시각. 바뀐 것이 없어도 적는다(한 줄만 두고 고쳐 쓴다) */
export async function noteSyncCheck(detail: string) {
  await exec("DELETE FROM app_sync_log WHERE kind = '확인'");
  await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '확인', '', '', ?)", [now(), detail.slice(0, 500)]);
}
export type SyncHealth = { checked: SyncLogRow | null; failed: SyncLogRow | null };
/** 마지막으로 무사히 돈 때와 마지막 실패 */
export async function syncHealth(): Promise<SyncHealth> {
  const last = (kind: string) => one<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind = ? ORDER BY id DESC LIMIT 1", [kind]);
  return { checked: (await last("확인")) ?? null, failed: (await last("실패")) ?? null };
}

/* ───── 지금 반영된 예전 인트라넷 자료 (app_sync_state, sql/050) ───── */

/**
 * imported_ref: 마지막으로 반영한 덤프(sync/<시각>.fp.txt). pending_ref: 버킷에 올라왔지만 아직 반영 전인 더 새 덤프(없으면 null).
 * checked_at: 가져오기 작업이 버킷을 마지막으로 본 때(한국 시간).
 */
export type SyncState = {
  imported_ref: string | null;
  pending_ref: string | null;
  checked_at: string;
  /** 전환 뒤: 지금 경고의 내용을 처음 본 덤프와 그 요약(없으면 NULL), 마지막으로 견준 덤프 (sql/060) */
  old_input_ref: string | null;
  old_input_note: string | null;
  /** 그 입력의 내용 지문(afterCutover.watchDiff, sql/081)과 마지막으로 알린 때. 규칙은 nextOldInput */
  old_input_sig: string | null;
  old_input_told_at: string | null;
  old_watched_ref: string | null;
  /** 관리팀이 지금 경고를 「확인함」으로 적은 때의 한 줄·그때·사람 (sql/072) */
  old_input_ack_note: string | null;
  old_input_ack_at: string | null;
  old_input_ack_by: string | null;
};
export async function getSyncState(db: Db = pool()): Promise<SyncState | null> {
  return (await one<SyncState>(
    "SELECT imported_ref, pending_ref, checked_at, old_input_ref, old_input_note, old_input_sig, old_input_told_at, old_watched_ref, old_input_ack_note, old_input_ack_at, old_input_ack_by FROM app_sync_state WHERE id = 1",
    [], db,
  )) ?? null;
}
/**
 * 「전환 뒤 예전 인트라넷 입력」 경고의 상태. 규칙은 이 아래 함수들 한 곳이다(화면·감시·한 달 뒤 정리가 함께 쓴다).
 *   - 확인은 「지금 경고」에 붙는다. 내용 지문이 달라지거나 입력이 없어지면 확인을 지운다: 확인한 A 가 B 가 됐다가 다시 A 가 돼도 새 경고다.
 *   - old_input_ref 는 이 내용을 처음 본 덤프다. 내용이 같은 새 덤프(로그인만 한 것)에는 바뀌지 않아 「화면이 보인 그 경고」를 가리키는 데 쓴다.
 *     내용 지문은 짧은 비밀번호를 맞혀 볼 수 있는 값이라 화면에 보내지 않는다.
 * 지난 상태 × 이번에 본 것:
 *   | 지난 상태 \ 이번   | 입력 없음 | 같은 덤프를 다시 견줌 | 다른 덤프, 같은 내용 | 다른 덤프, 다른 내용 |
 *   | 없음              | 없음     | 새 경고·알림         | 새 경고·알림        | 새 경고·알림        |
 *   | 확인 안 함         | 없음     | 그대로              | 그대로             | 새 경고·알림        |
 *   | 확인함            | 없음     | 그대로              | 그대로             | 새 경고(확인 지움)·알림 |
 * 지문이 없는 경고(sql/081 전에 적힌 것)는 같은 덤프를 다시 견줄 때 지문만 채운다. 그 덤프가 없어 채우지 못한 채 새 덤프가 오면 같은지 알 수 없어 새 경고로 본다.
 * 다시 알림: 확인하지 않은 경고는 한국 시간 오전 9시부터 하루 한 번(remindOldInput). 알린 때를 적어 두므로 9시 회차가 늦거나 빠져도 그날 안에 알린다.
 */
export function oldInputOpen(st: Pick<SyncState, "old_input_ref" | "old_input_note" | "old_input_ack_at" | "old_input_ack_note"> | null): boolean {
  // 한 줄(건수)도 견준다: sql/081 전의 버전은 내용이 바뀌어도 확인을 지우지 않는다
  return !!st?.old_input_ref && !(st.old_input_ack_at && st.old_input_ack_note === st.old_input_note);
}
export type OldInputSeen = { ref: string; note: string; sig: string };
/** 덤프 watched 를 견준 결과(seen, 입력이 없으면 null)를 지난 상태에 적용한다. alert = 새 경고라 알려야 함 */
export function nextOldInput(st: Pick<SyncState, "old_watched_ref" | "old_input_ref" | "old_input_sig"> | null, watched: string, seen: Omit<OldInputSeen, "ref"> | null): { set: Record<string, string | null>; alert: boolean } {
  const noAck = { old_input_ack_note: null, old_input_ack_at: null, old_input_ack_by: null };
  if (!seen) return { set: { old_watched_ref: watched, old_input_ref: null, old_input_note: null, old_input_sig: null, old_input_told_at: null, ...noAck }, alert: false };
  if (st?.old_input_ref && (st.old_watched_ref === watched || st.old_input_sig === seen.sig)) return { set: { old_watched_ref: watched, old_input_sig: seen.sig }, alert: false };
  return { set: { old_watched_ref: watched, old_input_ref: watched, old_input_note: seen.note.slice(0, 500), old_input_sig: seen.sig, old_input_told_at: null, ...noAck }, alert: true };
}
/** 관리팀이 지금 보이는 경고를 확인했다고 적는다. 화면이 보인 경고(old_input_ref)가 지금 것과 다르면(그사이 새 입력) 적지 않고 false */
export async function ackOldInput(shownRef: string, by: string): Promise<boolean> {
  const r = await exec(
    "UPDATE app_sync_state SET old_input_ack_note = old_input_note, old_input_ack_at = ?, old_input_ack_by = ? WHERE id = 1 AND old_input_ref = ?",
    [now(), by, shownRef],
  );
  return r.affectedRows === 1;
}
/** 확인하지 않은 경고를 지금 다시 알려야 하면 그 글, 아니면 null (위 표의 「다시 알림」) */
export function remindOldInput(st: SyncState | null, at = new Date()): string | null {
  const t = nowKst(at);
  if (!oldInputOpen(st) || t.slice(11, 13) < "09" || (st!.old_input_told_at ?? "").slice(0, 10) >= t.slice(0, 10)) return null;
  return `전환 뒤 예전 인트라넷에 들어온 입력을 아직 확인하지 않았습니다(${dumpWhen(st!.old_input_ref!)} 자료): ${st!.old_input_note ?? ""}. 시스템 설정 > 자료 가져오기·전환에서 보고 「확인함」을 눌러 주세요`;
}
/** 경고를 알린 때를 적는다 */
export async function noteOldInputTold(at = new Date()) {
  await exec("UPDATE app_sync_state SET old_input_told_at = ? WHERE id = 1", [nowKst(at)]);
}
/** 가져오기 작업이 회차마다 적는다(바뀐 것이 없어도, 실패해도: 실패하면 새 덤프가 반영 전으로 남는다) */
export async function noteSyncState(importedRef: string | null, pendingRef: string | null) {
  await exec(
    `INSERT INTO app_sync_state (id, imported_ref, pending_ref, checked_at) VALUES (1, ?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE imported_ref = n.imported_ref, pending_ref = n.pending_ref, checked_at = n.checked_at`,
    [importedRef, pendingRef, now()],
  );
}

/* ───── 전환 뒤 한 달 (sql/060, afterCutover.ts) ───── */

/** 전환을 끝낼 때 쓴 덤프·사진 뜬 때·대조표를 적는다. 화면 예약과 명령줄 전환이 같은 이 함수를 지난다 */
export async function noteCutoverResult(ref: string, snapshotAt: string, report: string) {
  await exec("UPDATE app_cutover SET dump_ref = ?, snapshot_at = ?, closed_at = NULL, report = ? WHERE id = 1", [ref, snapshotAt, report]);
  // 감시 결과는 이 전환에 쓴 자료를 기준으로 처음부터 다시 본다(다시 한 전환 앞의 경고가 남지 않게)
  await exec("UPDATE app_sync_state SET old_watched_ref = NULL, old_input_ref = NULL, old_input_note = NULL, old_input_sig = NULL, old_input_told_at = NULL, old_input_ack_note = NULL, old_input_ack_at = NULL, old_input_ack_by = NULL WHERE id = 1");
}
/** 전환 뒤 예전 서버가 보낸 덤프(watched)를 견준 결과를 적는다. 새 경고면 true */
export async function noteOldInput(watched: string, seen: Omit<OldInputSeen, "ref"> | null): Promise<boolean> {
  // 견주는 동안 관리팀이 「확인함」을 누를 수 있다. 줄을 잠그고 읽은 상태로 정한다
  return tx(async (c) => {
    const st = (await one<SyncState>("SELECT * FROM app_sync_state WHERE id = 1 FOR UPDATE", [], c)) ?? null;
    const { set, alert } = nextOldInput(st, watched, seen);
    await exec(`UPDATE app_sync_state SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE id = 1`, Object.values(set), c);
    return alert;
  });
}
/** 한 달 뒤 정리를 마친 때 */
export async function noteCutoverClosed() {
  await exec("UPDATE app_cutover SET closed_at = ? WHERE id = 1", [now()]);
  // 내용 지문에는 예전 비밀번호가 섞여 있을 수 있다. 예전 비밀번호 지문과 함께 지운다
  await exec("UPDATE app_sync_state SET old_input_sig = NULL WHERE id = 1");
}
/** 전환한 지 며칠(끝난 때부터, 한국 날짜 기준이 아니라 경과 시간). 전환 전이면 null */
export function daysSinceCutover(cut: Pick<Cutover, "status" | "finished_at"> | null, at: Date = new Date()): number | null {
  if (cut?.status !== "done" || !cut.finished_at) return null;
  const done = new Date(`${cut.finished_at.replace(" ", "T")}+09:00`);
  return Math.floor((at.getTime() - done.getTime()) / 86_400_000);
}
/** 전환 뒤 감시·되돌리기 자료를 두는 기간(12-17 결정) */
export const AFTER_CUTOVER_DAYS = 30;
