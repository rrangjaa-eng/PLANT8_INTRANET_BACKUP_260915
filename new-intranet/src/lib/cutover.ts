/**
 * 넘어가는 날 「전환」 예약과 자동 가져오기 기록.
 * 화면(시스템 설정 > 자료 가져오기·전환)은 예약만 남기고, 실제 작업은 15분마다 도는 가져오기 작업(scripts/sync-job.ts)이
 * 다음 회차에 한다: 백업 → 시험 자료를 버리고 예전 인트라넷 자료로 통째로 바꾸기 → 구버전 자료 다시 넣기 → 자동 가져오기 멈춤.
 *
 * 전환 방식은 한 가지로 정해져 있다 (고르는 칸 없음):
 *   남김   = CUTOVER_KEEP (예약 화면도 이 글자를 그대로 보여 준다)
 *   비움   = 새 인트라넷에만 입력한 업무 자료와 거기에 붙은 기록 (CUTOVER_WIPE)
 *   바뀜   = 프로젝트·견적 줄·지급요청·법인카드·직원·업체(은행·계좌번호·예금주 포함)·클라이언트·비용 분류는 예전 인트라넷의 마지막 자료로
 *            (새 인트라넷에서 지웠던 프로젝트도 되살아난다. 그 뒤 2027년 번호부터 겹치거나 없는 번호에 새 번호를 붙인다)
 */
import { HOLD_EXISTS_SQL, RESTORE_HOLD_MSG, restoreHeld } from "./restoreHold";
import { FormError } from "./form";
import type { PoolConnection } from "mysql2/promise";
import { DB_LIMITS, exec, one, rows, tx, type Db, pool, nowKst } from "./db";
import { BLOCKING, SAVE_MAX_MIN, waitSavesDone } from "./saveGate";
import { SYNC_DROP_DAYS, type SyncDrop, SYNC_DROP_KIND } from "./syncDrop";
import { nativeSql } from "./origin";
import { KEEP_OLD_ON_CUTOVER, PAYMENT_TABLES } from "./paymentTables";
import { dumpWhen } from "./syncDump";
import { showStamp } from "./dates";
import { type CutoverWatch, watchOf } from "./cutoverWatch";
import { BASE_LOST_DO, type CutPhase, SYNC_LATE_MIN, SYNC_NEXT, syncLate, type SyncPace, syncPace } from "./siteNotesText";

/**
 * 전환 때 그대로 남는 것: 설정·비밀번호·변경 기록과, 예전 인트라넷에 칸이 없는 업체·분류·카드의 표시뿐이다.
 * 업무 자료는 전환 전에 입력한 것을 하나도 남기지 않는다(사용자 결정 2026-12-31: 캘린더·리저브·행사 시간·참여 직원·연차·업체 계좌). 그런 표는 CUTOVER_WIPE 에 넣는다.
 */
export const CUTOVER_KEEP_LIST: { label: string; tables: string[] }[] = [
  { label: "시스템 설정", tables: ["app_setting", "app_logo"] },
  { label: "새 인트라넷에서 바꾼 비밀번호", tables: ["app_member_auth"] },
  { label: "변경 기록", tables: ["app_audit_log"] },
  { label: "업체 사업자등록번호·사용 중지", tables: ["app_partner_info"] },
  { label: "비용 분류·법인카드의 사용 중지 표시", tables: ["app_cate_off", "app_card_off"] },
];
/** 화면·확인 창·전환 결과·변경 기록에 보이는 글. 따로 적지 않고 늘 위 목록에서 만든다(README 전환 표와는 tests/cutover-keep.test.ts 가 견준다) */
export const CUTOVER_KEEP = CUTOVER_KEEP_LIST.map((x) => x.label).join(", ");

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
  /** 전환을 처음 시작하기 바로 앞에 반영돼 있던 덤프. '' = 가져온 적 없음, null = 모름 (sql/106, cutoverBase) */
  base_ref: string | null;
  /** 전환 직후 옛 표 사진을 뜬 때 / 한 달 뒤 정리로 사진을 지운 때 / 전환 대조표(JSON) (sql/060, afterCutover.ts) */
  snapshot_at: string | null;
  closed_at: string | null;
  report: string | null;
};
/**
 * 전환 때 비우는 표와 화면에 보여 줄 이름. 전환 전에 새 인트라넷에만 입력한 자료이거나, 시험 자료의 번호에 붙어 있어 남기면 같은 번호의 다른 자료에 잘못 붙는 것이다.
 * 이 순서로 비운다: 다른 표가 가리키는 표(연결 장치가 걸린 app_reserve·app_calendar·app_leave_request 등)는 가리키는 표 뒤에 둔다.
 * (결재 기록은 지급요청서 인쇄본의 결재란 이름에 쓰인다. 번호 발급 기록을 비우면 다음 번호는 남은 프로젝트의 가장 큰 번호 뒤로 이어진다.)
 */
export const CUTOVER_WIPE: { table: string; label: string; where?: string; /** 행을 지우지 않고 이 칸만 비운다 */ set?: string; /** 지워질 건수로 보여 주지 않는다 */ quiet?: boolean }[] = [
  { table: "app_project_carry", label: "이월 확정·이월 안 함" },
  { table: "app_ledger", label: "회계 원장 대조표" },
  { table: "app_invoice_extra", label: "계산서 발행처·메모" },
  { table: "app_project_time", label: "행사 시간" },
  { table: "app_project_member", label: "행사 참여 직원" },
  { table: "app_calendar_member", label: "캘린더 일정의 참여 직원", quiet: true },
  { table: "app_calendar", label: "캘린더에 추가한 일정·공지·휴일" },
  { table: "app_reserve_use", label: "리저브 사용 내역" },
  { table: "app_reserve", label: "PO별 리저브" },
  { table: "app_reserve_bill", label: "리저브 계산서" },
  { table: "app_leave_member", label: "연차 입사일" },
  { table: "app_leave_lot", label: "연차 부여·공제 내역" },
  { table: "app_leave_day", label: "연차·휴가 신청 날짜", quiet: true },
  { table: "app_leave_request", label: "연차·휴가 신청" },
  { table: "app_leave_paper_day", label: "연차 사용촉진 문서의 날짜", quiet: true },
  { table: "app_leave_paper", label: "연차 사용촉진 문서" },
  // 비운 뒤 이 회차 끝에서 예전 인트라넷 계좌 칸으로 다시 나눈다(accounts.syncPartnerAccounts). 업체 칸은 「예전 인트라넷 것으로 바뀜」에 보인다
  { table: "app_partner_account", label: "업체 은행·계좌번호·예금주", quiet: true },
  { table: "app_card_return", label: "프로젝트에서 떼어 낸 법인카드 표시" },
  { table: "app_line_order", label: "바꾼 견적 항목 순서" },
  { table: "app_line_auto", label: "자동 조정 항목 표시", quiet: true },
  ...PAYMENT_TABLES.map((t) =>
    KEEP_OLD_ON_CUTOVER.has(t.table) ? { ...t, label: `${t.label}(새 인트라넷에서 만든 페이먼트 것만)`, where: nativeSql("QUOTATION_PAYMENT", "pay_num") } : t,
  ),
  // 저장 전 증빙은 시험 기간의 항목 번호로 잡아 둔 것이라 끊는다. 증빙을 떼고 기록하는 일은 전환이 이 목록을 비우기 바로 앞에 한다(cutoverFiles.dropCutoverFiles). 여기는 예약 화면에 건수를 보이고, 그 뒤 남은 것이 없게 한다
  { table: "app_file", label: "저장하지 않은 페이먼트의 증빙", where: "draft_key IS NOT NULL", set: "draft_key = NULL" },
  { table: "app_approval_log", label: "결재 기록" },
  { table: "app_mail_log", label: "반려 메일 기록" },
  { table: "app_sync_log", label: "자료 가져오기 기록" },
  { table: "app_project_code_seq", label: "프로젝트 번호 발급 기록" },
  // 새 인트라넷에서 지운 예전 프로젝트 기록: 15분 가져오기가 다시 넣지 않게만 쓴다. 전환하면 그 프로젝트도 모두 되살아나므로(사용자 결정 2026-12-29) 비운다
  { table: "app_project_gone", label: "삭제한 예전 프로젝트 기록", quiet: true },
  // 만든 자료의 주소(/projects/12 등)가 비워진 자료를 가리킨다. 전환 전에 연 화면의 저장은 dataEpoch 가 받지 않으므로 지워도 두 번 등록되지 않는다
  { table: "app_submit_token", label: "두 번 눌림 방지 표", quiet: true },
];
/** CUTOVER_WIPE 한 항목을 비우는 문장 */
export const wipeSql = ({ table, where, set }: (typeof CUTOVER_WIPE)[number]) =>
  `${set ? `UPDATE \`${table}\` SET ${set}` : `DELETE FROM \`${table}\``}${where ? ` WHERE ${where}` : ""}`;
/** 전환하면 비워질 건수 (예약 화면에 보여 준다) */
export async function cutoverWipeCounts(): Promise<{ label: string; n: number }[]> {
  const out: { label: string; n: number }[] = [];
  for (const w of CUTOVER_WIPE) {
    if (w.quiet) continue;
    const n = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM \`${w.table}\`${w.where ? ` WHERE ${w.where}` : ""}`))?.n ?? 0);
    out.push({ label: w.label, n });
  }
  return out;
}

const now = () => nowKst();
/** 본 저장이 된 때만 같은 트랜잭션에서 함께 할 일(변경 기록). 따로 적으면 그 사이 끊겼을 때 누가 했는지 모르는 전환 예약이 남는다 */
type Also = (c: PoolConnection) => Promise<unknown>;

export async function getCutover(db: Db = pool()): Promise<Cutover | null> {
  return (await one<Cutover>("SELECT * FROM app_cutover WHERE id = 1", [], db)) ?? null;
}
/** 상태 줄을 잠그고 읽는다(트랜잭션 안에서만). 두 사람이 함께 눌러도 뒤 사람은 앞 사람이 바꾼 상태를 본다 */
const holdCutover = async (c: PoolConnection): Promise<Cutover | null> => (await one<Cutover>("SELECT * FROM app_cutover WHERE id = 1 FOR UPDATE", [], c)) ?? null;

/**
 * 되살리는 중이면 저장을 취소한다. 예약·예약 취소·확인함은 전환 상태로는 막지 않으므로(action.run duringCutover) 저장 관문을 지나지 않는다:
 * 되살리는 동안 받으면 DB 가 바뀌며 사라지거나, 되살린 DB 에 예약이 남아 뜻하지 않게 전환된다
 */
async function notRestoring(c: PoolConnection) {
  if (await restoreHeld(undefined, c)) throw new FormError(RESTORE_HOLD_MSG);
}

/**
 * 전환이 끝났는가(예전 인트라넷 자료를 더는 가져오지 않는가). 끝나기 전(병행 기간)에는 예전 인트라넷 자료가 15분마다 들어오고
 * 전환 때 통째로 다시 덮이므로, 새 인트라넷에서만 바꾼 「옛 표에 글자로 적힌 값」(팀 이름 등)은 옛 값으로 되돌아온다.
 */
export async function cutoverDone(db: Db = pool()): Promise<boolean> {
  return (await getCutover(db))?.status === "done";
}

/**
 * 상태 옮기기: 읽은 줄(from)과 상태·예약이 같을 때만 바꾼다. 그 사이 다른 곳이 상태를 바꿨으면 0을 돌려준다.
 * app_cutover 를 고치는 문장은 여기 하나다(tests/cutover-writes.test.ts): 조건 없이 적으면 끝난 전환을 뒤이은 실패가 「멈춤」으로 덮어 다시 전환하게 된다.
 * 다음 상태를 정하는 판단은 모두 읽은 값으로 코드에서 한다(UPDATE 안에서 다른 칸을 읽어 정하지 않는다).
 */
export async function moveCutover(from: Pick<Cutover, "status" | "requested_at">, set: Partial<Cutover>, db: Db = pool()): Promise<number> {
  const keys = Object.keys(set) as (keyof Cutover)[];
  // 예약까지 같을 때만: 취소하고 새로 잡은 예약은 상태가 같아도 다른 예약이다
  const r = await exec(`UPDATE app_cutover SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = 1 AND status = ? AND requested_at <=> ?`,
    [...keys.map((k) => set[k]), from.status, from.requested_at], db);
  return r.affectedRows;
}
/**
 * 화면이 본 전환 상태 한 줄: 상태와 예약 시각, 끝난 시각. 예약·취소 폼이 이것을 함께 보내고, 지금 것과 다르면 받지 않는다.
 * 예전엔 상태만 보아 옛 화면의 「예약 취소」가 그 뒤 새로 잡은 예약까지 취소했다(5차 검토 47). 예약 시각은 앞 예약보다 늘 늦어(nextRequestedAt) 예약 번호 노릇을 한다.
 */
export const cutoverSeen = (c: Pick<Cutover, "status" | "requested_at" | "finished_at"> | null): string =>
  [c?.status ?? "canceled", c?.requested_at ?? "", c?.finished_at ?? ""].join("|");
const CHANGED_CUTOVER = "화면을 연 뒤 전환 상태가 바뀌었습니다. 아무것도 바꾸지 않았습니다. 지금 상태를 확인하고 다시 눌러 주세요.";
/** 새 예약의 시각. 같은 초에 취소하고 다시 예약해도 앞 예약과 같지 않게 적어도 1초 뒤로 한다 */
function nextRequestedAt(prev: string | null): string {
  const t = now();
  if (!prev || t > prev) return t;
  return nowKst(new Date(new Date(`${prev.replace(" ", "T")}+09:00`).getTime() + 1000));
}
const ensureRow = () => exec("INSERT IGNORE INTO app_cutover (id, status) VALUES (1, 'canceled')");

/**
 * 예약하면 어느 예전 인트라넷 자료(덤프)로 바꿀지. 화면과 예약이 같은 이 함수를 쓴다.
 *   - 보통: 반영된 자료(imported_ref). 올라왔는데 반영 전인 새 자료(pending_ref)가 있으면 예약하지 않는다(사람이 본 시각과 실제 자료가 같게).
 *   - 멈춤(broken)에서 다시 예약: 버킷의 가장 새 자료(pending_ref, 없으면 imported_ref). 멈춘 동안은 바뀐 것만 가져오기를 하지 않아
 *     새 자료가 「반영 전」으로 남기만 하므로, 보통 규칙을 쓰면 다시 예약할 길이 없다. 어차피 통째로 바꾸는 작업이라 가장 새 자료로 한다.
 *   - 멈췄는데 처음 기준을 모름(lost): 다시 해도 이어지지 않으므로 받지 않고 되살리는 길을 알린다.
 *   - 어느 쪽이든 자동 가져오기가 멈춰 있으면(checked_at 이 SYNC_LATE_MIN 분보다 오래됨) 예약하지 않는다: 예약하는 순간 모두의 저장이 막히는데
 *     전환을 시작할 회차가 없다. checked_at 은 전환이 멈춘 동안에도 회차마다 새로 적히므로(sync-job work) 다시 예약할 길은 막히지 않는다.
 */
export function cutoverRef(status: CutPhase | CutoverStatus | undefined, st: Pick<SyncState, "imported_ref" | "pending_ref" | "checked_at"> | null, now: Date = new Date()): { ref: string } | { why: string } {
  if (status === "lost") return { why: BASE_LOST_DO };
  if (st && syncLate(st.checked_at, now))
    return { why: `자동 가져오기가 ${showStamp(st.checked_at)} 뒤로 예전 인트라넷 자료를 살펴보지 못해(${SYNC_LATE_MIN}분 넘음) 예약할 수 없습니다. 지금 예약하면 저장만 막히고 전환은 시작되지 않습니다. 시스템 담당에게 알려 자동 가져오기가 다시 된 뒤 예약하세요.` };
  if (status === "broken") {
    const ref = st?.pending_ref ?? st?.imported_ref;
    return ref ? { ref } : { why: "아직 넘어온 예전 인트라넷 자료가 없어 예약할 수 없습니다." };
  }
  if (!st?.imported_ref) return { why: "아직 넘어온 예전 인트라넷 자료가 없어 예약할 수 없습니다. 자동 가져오기가 한 번 성공한 뒤 예약하세요." };
  if (st.pending_ref)
    return { why: `예전 인트라넷 새 자료(${dumpWhen(st.pending_ref)})가 올라와 아직 반영 전입니다. ${SYNC_NEXT} 뒤에 화면의 시각을 확인하고 다시 예약하세요.` };
  return { ref: st.imported_ref };
}

/** 예약이 이미 시작한 저장을 기다리는 시간. 그동안 새 저장은 관문에서 기다리므로 잠금 대기 한도(15초)보다 짧아야 한다 */
const SETTLE_MS = (DB_LIMITS.lockWaitSec * 1000) / 2;
/** 예약하지 않기로 해 트랜잭션을 되돌린다. 글 = 까닭 */
class NotNow extends Error {}

/**
 * 예약. 이미 예약·진행 중이거나 끝났으면 거절한다. 두 사람이 동시에 눌러도 한 사람만 예약된다.
 * 확정하기 전에 이미 시작한 저장이 끝나기를 기다려 최근 저장한 사람을 다시 본다(saveGate.ts). 새 저장은 그동안 관문에서 기다린다.
 * check: 그때 부른다(받은 연결로만 읽는다). 까닭을 돌려주면 예약하지 않은 것으로 되돌리고 그 까닭을 돌려준다.
 * shownRef: 예약 화면에 보여 준 덤프(cutoverRef). 전환은 이 덤프로만 한다. 화면을 연 뒤 그 값이 바뀌었으면 예약하지 않는다.
 * seen: 예약 화면이 본 전환 상태(cutoverSeen). 그 사이 다른 사람이 예약했다 취소했거나 전환이 실패했으면 예약하지 않는다.
 * alsoDo: 예약됐을 때만 같은 트랜잭션에서 하는 일(변경 기록).
 */
export async function requestCutover(
  by: { neo_id: string; neo_name?: string | null },
  shownRef: string,
  seen: string,
  check: (db: Db) => Promise<string | null> = async () => null,
  alsoDo?: Also,
): Promise<string | null> {
  await ensureRow();
  // 이 연결 하나로 끝낸다(기다리는 저장들이 다른 연결을 다 쥐고 있을 수 있다). 저장을 기다린 뒤 확정된 것을 보려고 문장마다 새로 읽는다(readCommitted)
  return tx((c) => requestOn(c, by, shownRef, seen, check, alsoDo), undefined, { readCommitted: true }).catch((e) => {
    if (e instanceof NotNow) return e.message;
    throw e;
  });
}
async function requestOn(c: PoolConnection, by: { neo_id: string; neo_name?: string | null }, shownRef: string, seen: string, check: (db: Db) => Promise<string | null>, alsoDo?: Also): Promise<string | null> {
  const cur = (await holdCutover(c))!;
  await notRestoring(c);
  if (cur.status === "done") return "이미 전환이 끝났습니다.";
  if (cur.status === "requested" || cur.status === "running")
    return `이미 전환이 예약되어 있습니다${cur.requested_name ? ` (${cur.requested_name})` : ""}.`;
  if (seen !== cutoverSeen(cur)) return CHANGED_CUTOVER;
  const st = await getSyncState(c);
  const target = cutoverRef(syncPaceOf(cur, st, await syncHealth(c)).phase, st);
  if ("why" in target) return target.why;
  if (shownRef !== target.ref)
    return `화면을 연 뒤 예전 인트라넷 자료가 바뀌었습니다(${dumpWhen(target.ref)}). 화면을 새로고침해 시각을 확인하고 다시 예약하세요.`;
  // 멈춤(broken)에서 다시 예약하면 from_broken 칸에 적는다: 취소하거나 바꾸기 전에 실패해도 다시 멈춤으로 돌아가 저장을 계속 막는다
  const fromBroken = cur.status === "broken";
  await moveCutover(cur, {
    status: "requested",
    from_broken: fromBroken ? 1 : 0,
    dump_ref: target.ref,
    message: fromBroken ? cur.message : null, // 취소하거나 시작 전에 그만둬 멈춤으로 돌아가면 다시 보인다(예약·진행 중에는 화면이 보이지 않는다)
    requested_by: by.neo_id,
    requested_name: by.neo_name ?? null,
    requested_at: nextRequestedAt(cur.requested_at),
    started_at: null,
    finished_at: null,
  }, c);
  const why = (await waitSavesDone(SETTLE_MS, c)) ? await check(c) : "지금 저장 중인 직원이 있어 예약하지 않았습니다. 저장이 끝난 뒤(몇 분 안) 다시 눌러 주세요.";
  if (why) throw new NotNow(why);
  await alsoDo?.(c);
  return null;
}

/**
 * 전환이 예약됐거나 진행 중이면 저장을 받지 않는다: 그때 저장한 내용은 전환이 끝나면 사라진다.
 * 막을 까닭이 없으면 null. DB가 흔들려 상태를 모르면 오류를 올린다(저장을 받지 않는다).
 */
export async function savesBlocked(): Promise<string | null> {
  // 전환 상태와 DB 되살리기 표시(src/lib/restoreHold.ts)를 한 번에 묻는다(저장마다 도는 검사라 왕복 한 번)
  const r = await one<{ status: string | null; held: number }>(`SELECT (SELECT status FROM app_cutover WHERE id = 1) status, ${HOLD_EXISTS_SQL} held`);
  if (Number(r?.held) === 1) return RESTORE_HOLD_MSG;
  if (!BLOCKING.some((x) => x === r?.status)) return null;
  // 막혀 있을 때만 더 읽는다. 할 일은 설정 화면·맨 아래 줄과 같은 판단(syncPace)이 정한다
  return syncPaceOf(await getCutover(), await getSyncState(), await syncHealth()).blocked;
}

/**
 * 아직 시작하지 않은 예약만, 화면이 본 그 예약(seen = cutoverSeen)일 때만 취소한다. 멈춘 전환을 다시 예약했던 것이면 멈춤으로 돌아간다.
 * 취소했으면 null, 아니면 까닭. alsoDo: 취소됐을 때만 같은 트랜잭션에서 하는 일(변경 기록)
 */
export async function cancelCutover(seen: string, alsoDo?: Also): Promise<string | null> {
  return tx(async (c) => {
    const cur = await holdCutover(c);
    await notRestoring(c);
    if (cur?.status === "running" || cur?.status === "done") return "이미 시작되어 취소할 수 없습니다.";
    if (cur?.status !== "requested" || seen !== cutoverSeen(cur)) return CHANGED_CUTOVER;
    await moveCutover(cur, { status: cur.from_broken ? "broken" : "canceled", finished_at: now() }, c);
    await alsoDo?.(c);
    return null;
  });
}

/* ───── 가져오기 작업 쪽 ───── */

/** 「이 덤프까지 반영했다」는 회차 기록의 글. 멈춘 전환의 기준을 확인할 때 이 글을 찾으므로(cutoverBase) 바꾸지 않는다 */
export const importedNote = (ref: string) => `${dumpWhen(ref)} 자료까지 반영`;
/**
 * 전환의 기준: 처음 시작하기 바로 앞에 반영돼 있던 덤프. 새 인트라넷에서 바꾼 비밀번호와 같은 업체인지를 이것과 견주어 가린다.
 * 멈춘 전환을 다시 할 때는 처음 적은 것을 쓴다. 적혀 있지 않으면(sql/106 전에 멈춤) 지금 imported_ref 를 그대로 믿을 수 없다:
 * 예전 버전은 완료하기 전에 그 값을 전환에 쓴 덤프로 올렸다. 마지막으로 마친 가져오기의 기록이 같은 덤프를 말하면 올린 적이 없는 것이다
 * (전환은 그 기록을 비운 뒤에 값을 올렸고, 멈춘 동안에는 그 기록을 적지 않는다). 확정할 수 없으면 null
 */
function cutoverBase(cur: Pick<Cutover, "base_ref">, resuming: boolean, st: Pick<SyncState, "imported_ref"> | null, h: SyncHealth): string | null {
  if (resuming && cur.base_ref != null) return cur.base_ref;
  const ref = st?.imported_ref ?? "";
  if (!resuming || !ref) return ref;
  return h.checked?.detail.includes(importedNote(ref)) ? ref : null;
}
/** 「진행 중」으로 바꿀 때 적는 것(화면 예약과 명령줄이 함께 쓴다) */
async function startSet(cur: Cutover): Promise<Partial<Cutover>> {
  // 멈춘 상태(또는 멈춘 뒤 다시 예약한 상태)에서 하다 실패해도 '멈춤'이 풀리지 않게 적어 둔다
  const resuming = cur.status === "broken" || (cur.status === "requested" && !!cur.from_broken);
  return { status: "running", from_broken: resuming ? 1 : 0, base_ref: cutoverBase(cur, resuming, await getSyncState(), await syncHealth()), started_at: now() };
}
/** 예약을 집어 '진행 중'으로 바꾼다. 집었으면 그 내용을 돌려준다 */
export async function takeCutover(): Promise<Cutover | null> {
  const cur = await getCutover();
  if (cur?.status !== "requested") return null;
  return (await moveCutover(cur, await startSet(cur))) > 0 ? await getCutover() : null;
}
/**
 * 진행 중인 전환을 끝낸다. broken: 자료를 바꾸기 시작한 뒤 멈춤(저장을 계속 막는다).
 * 실패(ok = false)는 아직 진행 중일 때만 적는다: 이미 끝난 전환이면 아무것도 바꾸지 않는다.
 * 완료는 적은 응답만 끊겼을 수 있어, 적지 못했으면 다시 읽어 완료로 적혀 있을 때만 끝난 것으로 본다. 다시 읽지도 못하면 상태를 짐작하지 않고 처음 오류를 올린다
 */
export async function finishCutover(ok: boolean, message: string, broken = false) {
  const cur = await getCutover();
  if (cur?.status !== "running") {
    if (ok) throw new Error(NOT_RUNNING);
    return;
  }
  // 멈춘(broken) 전환을 다시 하다가 표를 바꾸기 전에 실패해도, 앞 회차가 바꾸다 만 자료는 그대로다.
  // 이때 '실패'로 적으면 저장과 가져오기가 다시 열리므로 계속 '멈춤'으로 둔다
  const wasBroken = !ok && !broken && !!cur.from_broken;
  const msg = wasBroken ? `앞서 멈춘 전환의 자료가 그대로라 저장을 계속 막아 둡니다. ${message}` : message;
  const end = { finished_at: now(), message: msg.slice(0, 1000) };
  if (!ok) {
    // 아무것도 바꾸지 않은 실패면 기준도 지운다: 다음 전환은 그때 반영된 자료로 새로 시작한다
    await moveCutover(cur, broken || wasBroken ? { status: "broken", ...end } : { status: "failed", base_ref: null, ...end });
    return;
  }
  try {
    if ((await moveCutover(cur, { status: "done", ...end })) > 0) return;
    throw new Error(NOT_RUNNING);
  } catch (e) {
    if (!(await cutoverDone().catch(() => false))) throw e;
  }
}
const NOT_RUNNING = "진행 중인 전환이 아니어서 결과를 기록하지 않았습니다";
/** 막기 전에 시작한 저장이 끝나기를 기다린 뒤 전환을 시작한다(가져오기 작업이 표를 바꾸기 전에 부른다) */
export async function settleSaves() {
  if (!(await waitSavesDone((SAVE_MAX_MIN + 1) * 60_000))) throw new Error("진행 중인 직원 저장이 끝나지 않아 전환을 시작하지 않았습니다. 잠시 뒤 다시 하세요");
}
/** 사람이 돌린 회차가 일을 시작하지 않고 거절됨(앞 회차가 도는 중, 되살리는 중, 이미 끝난 전환, 예약이 바뀜). 가져오기나 전환이 실패한 것이 아니라 실패 기록에 적지 않는다(sync-job.ts noteRunFail) */
export class NotRun extends Error {}
/** 예약이 기다리는데 명령줄이 그것을 집지 않고 시작하려 했다 */
export const BOOKED_MEANWHILE = "그사이 화면에서 전환이 예약되었습니다. 아무것도 바꾸지 않았습니다. 다시 실행하면 그 예약에서 확인한 자료로 합니다";
/** 예약 없이 명령줄(deploy/cutover.sh)로 전환을 시작할 때도 '진행 중'으로 적어, 그동안 화면이 저장을 받지 않게 한다. 적은 내용을 돌려준다. 기다리는 예약은 takeCutover 가 집는다(칠-02) */
export async function markCutoverRunning(): Promise<Cutover> {
  await ensureRow();
  // 화면에서 같은 때 예약·취소하면 상태가 바뀌어 0건이 된다. 다시 읽어 몇 번 해 본다
  for (let i = 0; i < 5; i++) {
    const cur = (await getCutover())!;
    if (cur.status === "requested") throw new NotRun(BOOKED_MEANWHILE);
    const set = await startSet(cur);
    const n = await moveCutover(cur, {
      ...set,
      dump_ref: null, // 명령줄 전환은 그때 버킷의 최신 덤프로 한다
      message: null,
      // 새 예약으로 적는다: 앞 예약의 번호가 남으면 지난 실패의 글이 이번 전환의 것처럼 보인다(육-03)
      requested_at: nextRequestedAt(cur.requested_at),
      requested_by: null,
      requested_name: null,
      finished_at: null,
    });
    if (n > 0) return (await getCutover())!;
  }
  throw new Error("전환 상태가 계속 바뀌어 '진행 중'으로 기록하지 못했습니다. 잠시 뒤 다시 실행하세요");
}

/* ───── 가져오기 기록 (app_sync_log) ───── */
// 표는 서버가 켜질 때·가져오기 작업이 시작할 때 만든다(src/lib/schema.ts). 없으면 오류로 드러낸다

export type SyncLogRow = { id: number; run_at: string; kind: string; tbl: string; pk: string; detail: string };
export async function recentSyncLog(limit = 100): Promise<SyncLogRow[]> {
  return rows<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind NOT IN ('확인', '실패') ORDER BY id DESC LIMIT ?", [limit]);
}
/**
 * 가져오기 기록의 프로젝트 가운데 지금 있는 것(기록의 pk 글자 그대로). 지운 프로젝트의 번호 겹침도 적으므로, 없으면 화면이 링크를 걸지 않는다.
 * 전환이 옛 표를 갈아 끼우는 중이거나 그러다 멈췄으면 프로젝트 표가 없거나 잠겨 있을 수 있어 읽지 않는다: 그때도 이 화면은 떠야 다시 예약할 수 있다
 */
export async function loggedProjects(log: Pick<SyncLogRow, "tbl" | "pk">[], cut: Pick<Cutover, "status" | "from_broken"> | null | undefined): Promise<Set<string>> {
  const ids = [...new Set(log.filter((r) => r.tbl === "fone_project").map((r) => Number(r.pk)))].filter(Number.isSafeInteger);
  if (!ids.length || cut?.status === "running" || cut?.status === "broken" || (cut?.status === "requested" && cut.from_broken)) return new Set();
  return new Set((await rows<{ pro_num: number }>("SELECT pro_num FROM fone_project WHERE pro_num IN (?)", [ids])).map((r) => String(r.pro_num)));
}
/** 가져오기 작업이 한 회차의 결과를 한 줄로 남긴다 */
export async function noteSyncRun(detail: string) {
  await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실행', '', '', ?)", [now(), detail.slice(0, 500)]);
}
/** 가져오기 작업이 실패하면 까닭을 한 줄 남긴다(화면에서 '바뀐 것 없음'과 '실패'를 가려 볼 수 있게). booking: 그 회차가 맡은 전환의 예약 번호(requested_at), 전환을 맡지 않았으면 빈 값 */
export async function noteSyncFail(detail: string, booking: string | null = null) {
  await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '실패', '', ?, ?)", [now(), booking ?? "", detail.slice(0, 500)]);
}
/** 가져오기 작업이 마지막으로 무사히 돈 시각. 바뀐 것이 없어도 적는다(한 줄만 두고 고쳐 쓴다) */
export async function noteSyncCheck(detail: string) {
  // 새 줄을 먼저 적고 앞 줄을 지운다: 그 사이에 화면을 열거나 끊겨도 「한 번도 마친 적 없음」으로 보이지 않게
  const r = await exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, '확인', '', '', ?)", [now(), detail.slice(0, 500)]);
  await exec("DELETE FROM app_sync_log WHERE kind = '확인' AND id < ?", [r.insertId]);
}
export type SyncHealth = { checked: SyncLogRow | null; failed: SyncLogRow | null };
/** 마지막으로 무사히 돈 때와 마지막 실패 */
export async function syncHealth(db: Db = pool()): Promise<SyncHealth> {
  const last = (kind: string) => one<SyncLogRow>("SELECT id, run_at, kind, tbl, pk, detail FROM app_sync_log WHERE kind = ? ORDER BY id DESC LIMIT 1", [kind], db);
  return { checked: (await last("확인")) ?? null, failed: (await last("실패")) ?? null };
}

/** 마지막 가져오기가 실패했고 그 뒤 성공한 적이 없나(「자료 가져오기·전환」 화면과 모든 화면 아래 안내가 같이 쓴다) */
export const syncFailing = ({ checked: c, failed: f }: SyncHealth): boolean =>
  !!f && (!c || f.run_at > c.run_at || (f.run_at === c.run_at && f.id > c.id)); // 같은 초면 나중에 적은 줄

/**
 * 마지막 실패의 글을 전환 화면에 보일까. 전환이 예약·진행 중이면 그 전환을 맡은 회차의 실패만 보인다: 그 앞의 실패에 적힌 할 일(「다시 예약해 주세요」)은 이미 했다.
 * 시각으로 견주면 같은 초의 실패와 예약을 가르지 못해 예약 번호로 본다(칠-03)
 */
export const showsFail = (cut: Pick<Cutover, "status" | "requested_at"> | null, h: SyncHealth): boolean =>
  syncFailing(h) && (!(cut?.status === "requested" || cut?.status === "running") || h.failed!.pk === cut.requested_at);

/** 지금 전환·자동 실행의 상태와 그 글(siteNotesText.syncPace)을 DB 의 기록으로 */
export const syncPaceOf = (cut: Pick<Cutover, "status" | "started_at" | "base_ref"> | null, st: Pick<SyncState, "checked_at" | "imported_ref"> | null, h: SyncHealth): SyncPace =>
  syncPace({ checkedAt: st?.checked_at, failedAt: h.failed?.run_at, failing: syncFailing(h), cut, baseLost: cut?.status === "broken" && cutoverBase(cut, true, st, h) === null });

/** 「자료 가져오기·전환」 화면이 전환을 기다리는 동안 묻는 답. 화면이 처음 그릴 때의 값도 이것으로 만든다(cutoverWatch.watchOf) */
export async function cutoverWatchNow(): Promise<CutoverWatch> {
  const [cut, st, h] = await Promise.all([getCutover(), getSyncState(), syncHealth()]);
  return watchOf(syncPaceOf(cut, st, h), cutoverSeen(cut));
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
  /** 그 입력의 내용 지문(afterCutover.watchDiff, sql/098)과 마지막으로 알린 때. 규칙은 nextOldInput */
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
 * 지문이 없는 경고(sql/098 전에 적힌 것)는 같은 덤프를 다시 견줄 때 지문만 채운다. 그 덤프가 없어 채우지 못한 채 새 덤프가 오면 같은지 알 수 없어 새 경고로 본다.
 * 다시 알림: 확인하지 않은 경고는 한국 시간 오전 9시부터 하루 한 번(remindOldInput). 알린 때를 적어 두므로 9시 회차가 늦거나 빠져도 그날 안에 알린다.
 */
export function oldInputOpen(st: Pick<SyncState, "old_input_ref" | "old_input_note" | "old_input_ack_at" | "old_input_ack_note"> | null): boolean {
  // 한 줄(건수)도 견준다: sql/098 전의 버전은 내용이 바뀌어도 확인을 지우지 않는다
  return !!st?.old_input_ref && !(st.old_input_ack_at && st.old_input_ack_note === st.old_input_note);
}
/**
 * 전환 뒤 예전 인트라넷 비교가 지금 어떤가. 「자료 가져오기·전환」 화면과 한 달 뒤 정리(sync-job closeAfterCutover)가 같은 이 판단을 쓴다.
 *   compare: failed = 마지막 회차가 실패 / pending = 올라온 새 자료를 아직 견주지 못했거나 전환 뒤 한 번도 마친 적 없음 / done = 마침
 *   open: 확인하지 않은 입력 경고가 있음(oldInputOpen)
 * 「입력 없음」이라고 말할 수 있는 것은 done 일 때뿐이다
 */
export type OldInputWatch = { compare: "failed" | "pending" | "done"; open: boolean };
export function oldInputWatch(st: Pick<SyncState, "pending_ref" | "old_watched_ref" | "old_input_ref" | "old_input_note" | "old_input_ack_at" | "old_input_ack_note"> | null, h: SyncHealth): OldInputWatch {
  const waiting = !h.checked || !st || (!!st.pending_ref && st.pending_ref !== st.old_watched_ref);
  return { compare: syncFailing(h) ? "failed" : waiting ? "pending" : "done", open: oldInputOpen(st) };
}
/** 「전환 뒤 바뀐 것」의 예전 인트라넷 쪽 비교를 마치지 못했으면 그 까닭(화면과 엑셀이 같이 쓴다). 마쳤거나 한 달 정리를 마쳤으면 null */
export function oldCompareUnsure(cut: Pick<Cutover, "status" | "closed_at"> | null, st: SyncState | null, h: SyncHealth): string | null {
  if (cut?.status !== "done" || cut.closed_at) return null;
  return { failed: "비교 실패", pending: "확인 중", done: null }[oldInputWatch(st, h).compare];
}
/** 그 까닭 옆에 적는 글 */
export const OLD_UNSURE_NOTE = "이 내용은 마지막으로 비교를 마친 자료의 것이라, 그 뒤 예전 인트라넷에 들어온 입력은 반영되어 있지 않습니다. 「자료 가져오기·전환」 화면에서 비교를 마친 때를 확인하세요.";
export type OldInputSeen = { ref: string; note: string; sig: string };
/** 덤프 watched 를 견준 결과(seen, 입력이 없으면 null)를 지난 상태에 적용한다. alert = 새 경고라 알려야 함 */
export function nextOldInput(st: Pick<SyncState, "old_watched_ref" | "old_input_ref" | "old_input_sig"> | null, watched: string, seen: Omit<OldInputSeen, "ref"> | null): { set: Record<string, string | null>; alert: boolean } {
  const noAck = { old_input_ack_note: null, old_input_ack_at: null, old_input_ack_by: null };
  if (!seen) return { set: { old_watched_ref: watched, old_input_ref: null, old_input_note: null, old_input_sig: null, old_input_told_at: null, ...noAck }, alert: false };
  if (st?.old_input_ref && (st.old_watched_ref === watched || st.old_input_sig === seen.sig)) return { set: { old_watched_ref: watched, old_input_sig: seen.sig }, alert: false };
  return { set: { old_watched_ref: watched, old_input_ref: watched, old_input_note: seen.note.slice(0, 500), old_input_sig: seen.sig, old_input_told_at: null, ...noAck }, alert: true };
}
/**
 * 관리팀이 지금 보이는 경고를 확인했다고 적는다. 비교를 마쳤고(oldInputWatch done) 화면이 보인 경고(old_input_ref)가 지금 것과 같을 때만 적는다.
 *   ok = 적음 / already = 다른 사람이 먼저 확인함(처음 확인한 사람을 둔다) / changed = 그사이 새 입력 / waiting = 비교를 마치지 못함
 * alsoDo: 적었을 때만 같은 트랜잭션에서 하는 일(변경 기록). note = 확인한 경고 한 줄
 */
export type AckResult = "ok" | "already" | "changed" | "waiting";
export async function ackOldInput(shownRef: string, by: string | (() => string), alsoDo?: (c: PoolConnection, note: string) => Promise<unknown>): Promise<AckResult> {
  return tx(async (c) => {
    // 잠금이 맨 앞: 보통 읽기(되살리기 표시를 보는 information_schema 도)가 앞서면 트랜잭션이 보는 시점이 굳어(MySQL 8.0 에서 확인),
    // 기다리는 사이 가져오기가 적은 새 입력을 못 보고 「지금 경고」를 확인한 것으로 적는다
    await one("SELECT id FROM app_sync_state WHERE id = 1 FOR UPDATE", [], c);
    await notRestoring(c);
    const st = await getSyncState(c);
    if (!st?.old_input_ref || st.old_input_ref !== shownRef) return "changed";
    if (!oldInputOpen(st)) return "already";
    if (oldInputWatch(st, await syncHealth(c)).compare !== "done") return "waiting";
    await exec(
      "UPDATE app_sync_state SET old_input_ack_note = old_input_note, old_input_ack_at = ?, old_input_ack_by = ? WHERE id = 1",
      // 함수로 받으면 잠근 뒤의 지금 이름을 적는다(actorRole.holdRole 이 그사이 바뀐 이름으로 맞춘다)
      [now(), typeof by === "string" ? by : by()],
      c,
    );
    await alsoDo?.(c, st.old_input_note ?? "");
    return "ok";
  });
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
export async function noteSyncState(importedRef: string | null, pendingRef: string | null, db: Db = pool()) {
  await exec(
    `INSERT INTO app_sync_state (id, imported_ref, pending_ref, checked_at) VALUES (1, ?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE imported_ref = n.imported_ref, pending_ref = n.pending_ref, checked_at = n.checked_at`,
    [importedRef, pendingRef, now()],
    db,
  );
}

/** 명령줄 전환이 본 「반영 전인 더 새 자료」만 적는다. 살펴본 때(checked_at)는 15분 자동 실행이 도는지를 말하므로 건드리지 않는다 */
export const notePendingRef = (pendingRef: string | null) => exec("UPDATE app_sync_state SET pending_ref = ? WHERE id = 1", [pendingRef]);

/* ───── 전환 뒤 한 달 (sql/060, afterCutover.ts) ───── */

/** 전환을 끝낼 때 쓴 덤프·사진 뜬 때·대조표를 적는다. 화면 예약과 명령줄 전환이 같은 이 함수를 지난다. 진행 중이 아니면 적지 않고 멈춘다 */
export async function noteCutoverResult(ref: string, snapshotAt: string, report: string, db: Db = pool()) {
  const cur = await getCutover(db);
  if (cur?.status !== "running" || !(await moveCutover(cur, { dump_ref: ref, snapshot_at: snapshotAt, closed_at: null, report }, db))) throw new Error(NOT_RUNNING);
  // 감시 결과는 이 전환에 쓴 자료를 기준으로 처음부터 다시 본다(다시 한 전환 앞의 경고가 남지 않게)
  await exec(
    `UPDATE app_sync_state SET old_watched_ref = NULL, old_input_ref = NULL, old_input_note = NULL, old_input_sig = NULL, old_input_told_at = NULL,
     old_input_ack_note = NULL, old_input_ack_at = NULL, old_input_ack_by = NULL WHERE id = 1`,
    [], db,
  );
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
/** 한 달 뒤 정리를 마친 때. 끝난 전환에만 적는다 */
export async function noteCutoverClosed(db: Db = pool()) {
  const cur = await getCutover(db);
  if (cur?.status !== "done" || !(await moveCutover(cur, { closed_at: now() }, db))) throw new Error("끝난 전환이 아니어서 정리를 마친 때를 기록하지 않았습니다");
  // 내용 지문에는 예전 비밀번호가 섞여 있을 수 있다. 예전 비밀번호 지문과 함께 지운다
  await exec("UPDATE app_sync_state SET old_input_sig = NULL WHERE id = 1", [], db);
}
/** 전환한 지 며칠(끝난 때부터, 한국 날짜 기준이 아니라 경과 시간). 전환 전이면 null */
export function daysSinceCutover(cut: Pick<Cutover, "status" | "finished_at"> | null, at: Date = new Date()): number | null {
  if (cut?.status !== "done" || !cut.finished_at) return null;
  const done = new Date(`${cut.finished_at.replace(" ", "T")}+09:00`);
  return Math.floor((at.getTime() - done.getTime()) / 86_400_000);
}
/** 전환 뒤 감시·되돌리기 자료를 두는 기간(12-17 결정) */
export const AFTER_CUTOVER_DAYS = 30;

/* ───── 버린 예전 인트라넷 수정 (동시-17, lib/syncDrop) ───── */
/** 이 건들(표·번호)에 최근 SYNC_DROP_DAYS 일 동안 남은 「양쪽수정」 기록. 건·칸마다 가장 최근 것 하나, 새것부터.
 * 건수로 자르지 않는다: 예전엔 새것 50줄만 읽어, 한 칸이 회차마다 되풀이되면 다른 칸의 알림이 밀려나 보이지 않았다(1차 검토 19). 칸은 detail 의 첫 「:」 앞(syncDrop.dropField) */
export async function syncDropsFor(refs: { tbl: string; pk: string | number }[], db: Db = pool()): Promise<SyncDrop[]> {
  if (!refs.length) return [];
  const where = refs.map(() => "(tbl = ? AND pk = ?)").join(" OR ");
  return rows<SyncDrop>(
    `SELECT DATE_FORMAT(L.run_at, '%Y-%m-%d %H:%i') run_at, L.tbl, L.pk, L.detail FROM app_sync_log L
     JOIN (SELECT MAX(id) id FROM app_sync_log
           WHERE kind = ? AND run_at >= DATE_SUB(?, INTERVAL ${SYNC_DROP_DAYS} DAY) AND (${where})
           GROUP BY tbl, pk, SUBSTRING_INDEX(detail, ':', 1)) M ON M.id = L.id
     ORDER BY L.id DESC`,
    [SYNC_DROP_KIND, now(), ...refs.flatMap((r) => [r.tbl, String(r.pk)])],
    db,
  );
}
