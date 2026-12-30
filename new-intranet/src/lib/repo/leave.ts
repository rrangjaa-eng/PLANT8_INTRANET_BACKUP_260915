/**
 * 연차·휴가 읽기·쓰기. 규칙은 lib/leaveRules.ts, 표는 sql/111_leave.sql.
 * 쓰기는 모두 연차 잠금 안에서 한다(settings.inMenuLock): 남은 일수를 세는 동안 같은 직원의 다른 신청이 끼어들지 않고, 메뉴 닫기와도 엇갈리지 않는다.
 */
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { FormError } from "../form";
import { inMenuLock } from "../settings";
import { lockFresh } from "../fresh";
import { verOf } from "../ver";
import { addDaysIso, kstTodayIso } from "../dates";
import { isAdminTeam, isCeo, isMgmt, leaderKeyForSubteam, nameKey, roleOf, sameId, sameName, type Member } from "../roles";
import { balanceOf, clashes, DAY, daysText, grantsDue, LEAVE_KINDS, restOn, settle, sickSplit, turnOf, workDays, type Balance, type Grant, type LeaveKind, type LeaveStep, type Lot, type Taken, type Use } from "../leaveRules";
import { getMemberById, leadersByKey } from "./members";

export const LEAVE_CLOSED = "연차 메뉴가 닫혀 있습니다.";
export const LEAVE_GONE = "신청 내역이 없습니다. 화면을 새로 불러와 주세요.";
export const NO_HIRE = "입사일과 남은 연차가 아직 등록되지 않았습니다. 관리팀에 요청해 주세요.";

export type LotRow = { id: number; neo_id: string; kind: "부여" | "시작" | "추가" | "공제"; grant_key: string | null; from_date: string; to_date: string; q: number; reason: string; memo: string; by_name: string; created_at: string };
export type LeaveRequest = {
  id: number; neo_id: string; name: string; team: string; kind: LeaveKind; start_date: string; end_date: string; start_time: string | null; reason: string;
  status: "대기" | "승인" | "반려" | "취소"; late: number; left_q: number | null;
  lead_id: string | null; lead_name: string | null; lead_at: string | null; ceo_id: string | null; ceo_name: string | null; ceo_at: string | null;
  end_id: string | null; end_name: string | null; end_at: string | null; end_reason: string; memo: string; created_at: string;
};
export type LeaveInput = { kind: LeaveKind; start_date: string; end_date: string; start_time: string | null; reason: string };

const D = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d') ${c}`, T = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i') ${c}`;
const LOT_COLS = `id, neo_id, kind, grant_key, ${D("from_date")}, ${D("to_date")}, q, reason, memo, by_name, ${T("created_at")}`;
const REQ_COLS = `id, neo_id, name, team, kind, ${D("start_date")}, ${D("end_date")}, TIME_FORMAT(start_time, '%H:%i') start_time, reason, status, late, left_q,
  lead_id, lead_name, ${T("lead_at")}, ceo_id, ceo_name, ${T("ceo_at")}, end_id, end_name, ${T("end_at")}, end_reason, memo, ${T("created_at")}`;
/** 결재·취소 화면의 지문 칸 */
export const LEAVE_VER = ["kind", "start_date", "end_date", "start_time", "status", "lead_at", "ceo_at"] as const;
export const leaveVer = (r: LeaveRequest) => verOf(r, [...LEAVE_VER]);

/* ───── 읽기 ───── */

/** 관리팀이 캘린더에 추가한 휴일(임시공휴일·회사 휴일) */
export async function offDays(from: string, to: string, c: Db = pool()): Promise<Set<string>> {
  const list = await rows<{ a: string; b: string }>("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') a, DATE_FORMAT(end_date, '%Y-%m-%d') b FROM app_calendar WHERE kind = '휴일' AND start_date <= ? AND end_date >= ?", [to, from], c);
  const out = new Set<string>();
  for (const { a, b } of list) for (let d = a < from ? from : a; d <= b && d <= to; d = addDaysIso(d, 1)) out.add(d);
  return out;
}

export type LeaveBook = { hire_date: string | null; start_date: string | null; lots: LotRow[]; taken: (Taken & { status: string })[] };
/** 한 직원의 장부: 입사일, 들어온 것·공제, 대기·승인 신청의 날들 */
export async function leaveBook(neoId: string, c: Db = pool()): Promise<LeaveBook> {
  const m = await one<{ hire_date: string; start_date: string | null }>(`SELECT ${D("hire_date")}, ${D("start_date")} FROM app_leave_member WHERE neo_id = ?`, [neoId], c);
  const lots = await rows<LotRow>(`SELECT ${LOT_COLS} FROM app_leave_lot WHERE neo_id = ? ORDER BY id`, [neoId], c);
  const taken = await rows<Taken & { status: string }>(
    `SELECT DATE_FORMAT(D.day, '%Y-%m-%d') day, R.kind, D.q, TIME_FORMAT(R.start_time, '%H:%i') start_time, R.status
     FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id = ? AND R.status IN ('대기', '승인') ORDER BY D.day, R.id`, [neoId], c,
  );
  return { hire_date: m?.hire_date ?? null, start_date: m?.start_date ?? null, lots, taken };
}
const lotsOf = (b: LeaveBook): Lot[] => b.lots.filter((l) => l.kind !== "공제").map((l) => ({ id: l.id, from: l.from_date, to: l.to_date, q: l.q, legal: l.kind !== "추가" }));
const cutsOf = (b: LeaveBook): Use[] => b.lots.filter((l) => l.kind === "공제").map((l) => ({ date: l.from_date, q: l.q }));
/** 연차에서 나간 날(병가·경조휴가·기타휴가·재택은 아니다) */
const usesOf = (b: LeaveBook, status?: string): Use[] =>
  b.taken.filter((t) => LEAVE_KINDS[t.kind].group === "연차" && (!status || t.status === status)).map((t) => ({ date: t.day, q: t.q }));
export const balance = (b: LeaveBook, today = kstTodayIso()): Balance => balanceOf(lotsOf(b), { cut: cutsOf(b), ok: usesOf(b, "승인"), wait: usesOf(b, "대기") }, today);
const shortQ = (b: LeaveBook, more: Use[] = []) => settle(lotsOf(b), [...cutsOf(b), ...usesOf(b), ...more]).short.reduce((n, u) => n + u.q, 0);

export const getLeave = (id: number, c: Db = pool()) => one<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE id = ?`, [id], c);

/** 신청자의 지금 팀(지워진 계정이면 신청한 때의 팀)과, 본인이 아닌 팀장이 있는가 */
async function leadOf(r: { neo_id: string; team: string }, c: Db): Promise<{ team: string; lead: boolean }> {
  const m = await getMemberById(r.neo_id, c), team = m ? roleOf(m).team : r.team, k = nameKey(leaderKeyForSubteam(team));
  return { team, lead: !!k && !!(await leadersByKey(c)).get(k)?.some((x) => !sameId(x.id, r.neo_id)) };
}
/** 이 사람이 지금 결재할 단계. 아니면 null */
export async function myTurn(me: Member, r: LeaveRequest, c: Db = pool()): Promise<LeaveStep | null> {
  const { team, lead } = await leadOf(r, c), step = turnOf(r, lead);
  if (!step || sameId(me.neo_id, r.neo_id)) return null;
  if (step === "대표") return isCeo(me) ? step : null;
  return roleOf(me).leader && sameName(roleOf(me).team, team) ? step : null;
}
/** 볼 수 있는가: 본인, 관리팀·대표, 같은 팀의 팀장 */
export const seesLeave = (me: Member, r: Pick<LeaveRequest, "neo_id" | "team">) => sameId(me.neo_id, r.neo_id) || isMgmt(me) || (roleOf(me).leader && sameName(roleOf(me).team, r.team));

/* ───── 쓰기 ───── */

type Also<T> = (c: PoolConnection, x: T) => Promise<unknown>;
const write = <T>(fn: (c: PoolConnection) => Promise<T>) => inMenuLock("leave", async (c, open) => {
  if (!open) throw new FormError(LEAVE_CLOSED);
  return fn(c);
});
/** 관리팀 입력은 메뉴가 닫혀 있어도 된다: 여는 날 전에 입사일과 남은 일수를 채워 둔다 */
const prepare = <T>(me: Member, fn: (c: PoolConnection) => Promise<T>) => inMenuLock("leave", async (c) => {
  if (!isAdminTeam(me)) throw new FormError("관리팀만 입력할 수 있습니다.");
  return fn(c);
});

/** 신청 한 번이 만드는 한 건. 병가는 연차와 병가(무급) 두 건이 될 수 있다 */
export type LeavePart = { kind: LeaveKind; start_date: string; end_date: string; q: number; days: Taken[] };
export type LeavePlan = { parts: LeavePart[]; left: number | null; late: boolean };
/** 화면에서 확인한 나뉨. 신청하는 사이 남은 연차가 바뀌면 달라진다 */
export const planKey = (p: LeavePlan) => p.parts.map((x) => `${x.kind}:${x.days.map((d) => `${d.day}=${d.q}`).join(",")}`).join("|");
const partOf = (kind: LeaveKind, start_time: string | null, u: readonly Use[], span?: [string, string]): LeavePart => ({
  kind, start_date: span?.[0] ?? u[0].date, end_date: span?.[1] ?? u[u.length - 1].date, q: u.reduce((n, x) => n + x.q, 0),
  days: u.map((x) => ({ day: x.date, kind, q: x.q, start_time })),
});

/** 신청할 수 있는지 보고, 만들 신청과 신청 뒤 남은 연차를 센다. 화면의 미리 계산과 저장이 함께 쓴다 */
export async function planLeave(me: Pick<Member, "neo_id">, v: LeaveInput, c: Db = pool(), today = kstTodayIso()): Promise<LeavePlan> {
  const k = LEAVE_KINDS[v.kind], y = Number(today.slice(0, 4));
  if (v.end_date < v.start_date) throw new FormError("종료일은 시작일보다 빠를 수 없습니다.");
  if (k.oneDay && v.end_date !== v.start_date) throw new FormError(`${v.kind}는 하루만 신청할 수 있습니다.`);
  if ((v.kind === "반반차") !== !!v.start_time) throw new FormError("반반차의 시작 시각을 선택해 주세요.");
  if (v.start_date < `${y - 1}-01-01` || v.end_date > `${y + 1}-12-31`) throw new FormError("작년부터 내년까지의 날짜만 신청할 수 있습니다.");
  const b = await leaveBook(me.neo_id, c), work = workDays(v.start_date, v.end_date, await offDays(v.start_date, v.end_date, c));
  if (!work.length) throw new FormError("선택한 기간이 모두 휴일입니다.");
  // 휴가는 이미 반차를 신청한 날이면 그날의 나머지 몫만 쉰다
  const days = work.map((date): Use => { const r = k.group === "휴가" ? restOn(b.taken, date) : 0; return { date, q: k.oneDay ? k.days : r > 0 && r < DAY ? DAY - r : DAY }; });
  const hit = days.find((d) => clashes(b.taken, { day: d.date, kind: v.kind, q: d.q, start_time: v.start_time }));
  if (hit) throw new FormError(`${hit.date.replaceAll("-", ".")}에 이미 신청한 내역이 있습니다.`);
  const whole = partOf(v.kind, v.start_time, days, [v.start_date, v.end_date]);
  const plan = (parts: LeavePart[], count: boolean): LeavePlan => ({
    parts, late: v.start_date < today,
    left: count ? balance({ ...b, taken: [...b.taken, ...parts.flatMap((x) => x.days.map((d) => ({ ...d, status: "대기" })))] }, today).left : null,
  });
  if (k.group !== "연차" && v.kind !== "병가") return plan([whole], false);
  if (!b.hire_date) throw new FormError(NO_HIRE);
  if (v.kind === "병가") {
    const { leave, sick } = sickSplit(lotsOf(b), [...cutsOf(b), ...usesOf(b)], days);
    return plan(!leave.length ? [whole] : !sick.length ? [{ ...whole, kind: "연차", days: whole.days.map((d) => ({ ...d, kind: "연차" as const })) }] : [partOf("연차", null, leave), partOf("병가", null, sick)], true);
  }
  const lack = shortQ(b, days) - shortQ(b);
  if (lack > 0) throw new FormError(`남은 연차가 ${daysText(lack)} 부족합니다.`);
  return plan([whole], true);
}

/** seen: 화면에서 확인한 나뉨(planKey). 그 사이 남은 연차가 바뀌었으면 저장하지 않고 다시 보게 한다 */
export async function requestLeave(me: Member, v: LeaveInput, seen: string, alsoDo: Also<LeaveRequest>): Promise<number[]> {
  if (isCeo(me)) throw new FormError("대표의 연차는 이 메뉴에서 신청하지 않습니다.");
  return write(async (c) => {
    const p = await planLeave(me, v, c), now = nowKst(), today = kstTodayIso(), ids: number[] = [];
    if (planKey(p) !== seen) throw new FormError("그사이 남은 연차나 휴일이 바뀌었습니다. 사용 일수를 다시 확인해 주세요.");
    for (const x of p.parts) {
      const { insertId } = await exec(
        "INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, start_time, reason, late, left_q, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        [me.neo_id, me.neo_name ?? "", roleOf(me).team, x.kind, x.start_date, x.end_date, v.start_time, v.reason.trim(), x.start_date < today ? 1 : 0, LEAVE_KINDS[x.kind].group === "연차" ? p.left : null, now, now], c,
      );
      await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES ?", [x.days.map((d) => [insertId, d.day, d.q])], c);
      await alsoDo(c, (await getLeave(insertId, c))!);
      ids.push(insertId);
    }
    return ids;
  });
}

const locked = (c: PoolConnection, id: number, seen: string, open: (r: LeaveRequest) => void) =>
  lockFresh<LeaveRequest>(c, { table: "app_leave_request", key: "id", id, seen, keys: LEAVE_VER, gone: LEAVE_GONE, cols: REQ_COLS, open });
const mustWait = (r: LeaveRequest) => { if (r.status !== "대기") throw new FormError(`이미 ${r.status}된 신청입니다.`); };
const NOT_TURN = "지금 결재할 수 있는 신청이 아닙니다.";

/** 승인. 대표까지 필요한 구분은 팀장이 승인하면 대표 차례가 된다. 돌려주는 값: 이 승인으로 완료됐는가 */
export async function approveLeave(me: Member, id: number, seen: string, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>): Promise<boolean> {
  return write(async (c) => {
    const before = await locked(c, id, seen, mustWait), step = await myTurn(me, before, c);
    if (!step) throw new FormError(NOT_TURN);
    const now = nowKst(), col = step === "팀장" ? "lead" : "ceo", done = step === "대표" || !LEAVE_KINDS[before.kind].ceo;
    await exec(`UPDATE app_leave_request SET ${col}_id = ?, ${col}_name = ?, ${col}_at = ?, status = ?, updated_at = ? WHERE id = ?`, [me.neo_id, me.neo_name ?? "", now, done ? "승인" : "대기", now, id], c);
    await alsoDo(c, { before, after: (await getLeave(id, c))! });
    return done;
  });
}

async function endLeave(me: Member, id: number, status: "반려" | "취소", reason: string, before: LeaveRequest, c: PoolConnection, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>) {
  const now = nowKst();
  await exec("UPDATE app_leave_request SET status = ?, end_id = ?, end_name = ?, end_at = ?, end_reason = ?, updated_at = ? WHERE id = ?", [status, me.neo_id, me.neo_name ?? "", now, reason.trim(), now, id], c);
  await alsoDo(c, { before, after: (await getLeave(id, c))! });
}
export async function rejectLeave(me: Member, id: number, seen: string, reason: string, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>): Promise<void> {
  if (!reason.trim()) throw new FormError("반려 사유를 입력해 주세요.");
  await write(async (c) => {
    const before = await locked(c, id, seen, mustWait);
    if (!(await myTurn(me, before, c))) throw new FormError(NOT_TURN);
    await endLeave(me, id, "반려", reason, before, c, alsoDo);
  });
}
/** 취소할 수 있는가: 본인은 대기 중이거나 시작 전날까지. 관리팀은 시작한 뒤에도 사유를 입력하고 바로잡는다 */
export function cancelBlock(me: Member, r: LeaveRequest, reason: string, today = kstTodayIso()): string | null {
  if (r.status !== "대기" && r.status !== "승인") return `이미 ${r.status}된 신청입니다.`;
  if (sameId(me.neo_id, r.neo_id) && (r.status === "대기" || today < r.start_date)) return null;
  if (isAdminTeam(me)) return reason.trim() ? null : "취소 사유를 입력해 주세요.";
  return sameId(me.neo_id, r.neo_id) ? "시작일부터는 직접 취소할 수 없습니다. 관리팀에 요청해 주세요." : "이 신청을 취소할 권한이 없습니다.";
}
export async function cancelLeave(me: Member, id: number, seen: string, reason: string, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>): Promise<void> {
  await write(async (c) => {
    const before = await locked(c, id, seen, (r) => { const why = cancelBlock(me, r, reason); if (why) throw new FormError(why); });
    await endLeave(me, id, "취소", reason, before, c, alsoDo);
  });
}

/* ───── 관리팀 ───── */

const addLotIn = (c: Db, me: Member, neoId: string, kind: LotRow["kind"], v: { key: string | null; from: string; to: string; q: number; reason: string }) =>
  exec("INSERT INTO app_leave_lot (neo_id, kind, grant_key, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [neoId, kind, v.key, v.from, v.to, v.q, v.reason, me.neo_id, me.neo_name ?? "", nowKst()], c);

/** 입사일과, 처음 한 번만 입력하는 남은 일수(기한마다 한 줄). 남은 일수를 입력한 뒤에는 추가·공제로 바로잡는다 */
export async function startLeave(me: Member, neoId: string, v: { hire_date: string; start_date: string | null; lefts: { to: string; q: number }[] }, alsoDo: Also<{ before: LeaveBook; after: LeaveBook }>): Promise<void> {
  await prepare(me, async (c) => {
    if (!(await getMemberById(neoId, c))) throw new FormError("직원이 없습니다. 이미 삭제되었을 수 있습니다.");
    const before = await leaveBook(neoId, c);
    if (before.start_date && (v.start_date || v.lefts.length)) throw new FormError("시작할 때 남은 일수는 이미 입력했습니다. 추가나 공제로 조정해 주세요.");
    if (before.hire_date && before.hire_date !== v.hire_date && before.lots.some((l) => l.kind === "부여")) throw new FormError("부여한 연차가 있어 입사일을 바꿀 수 없습니다.");
    if (v.lefts.some((l) => !v.start_date || l.to < v.start_date || l.q <= 0)) throw new FormError("남은 일수의 기준일과 사용 기한을 확인해 주세요.");
    await exec(`INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?,?,?,?,?,?) AS n
      ON DUPLICATE KEY UPDATE hire_date = n.hire_date, start_date = COALESCE(app_leave_member.start_date, n.start_date), by_id = n.by_id, by_name = n.by_name, updated_at = n.updated_at`,
      [neoId, v.hire_date, v.start_date, me.neo_id, me.neo_name ?? "", nowKst()], c);
    for (const l of v.lefts) await addLotIn(c, me, neoId, "시작", { key: `S${l.to}`, from: v.start_date!, to: l.to, q: l.q, reason: "" });
    await alsoDo(c, { before, after: await leaveBook(neoId, c) });
  });
}
export const dueOf = (b: LeaveBook, today = kstTodayIso()): (Grant & { key: string })[] =>
  b.hire_date ? grantsDue(b.hire_date, b.start_date, today, new Set(b.lots.map((l) => l.grant_key ?? ""))) : [];
/** 때가 된 연차를 관리팀이 확인하고 부여한다. keys: 화면에서 확인한 것(그 뒤 새로 생긴 것은 넣지 않는다). 돌려주는 값: 부여한 것 */
export async function grantLeave(me: Member, neoId: string, keys: readonly string[], alsoDo: Also<(Grant & { key: string })[]>): Promise<number> {
  return prepare(me, async (c) => {
    const due = dueOf(await leaveBook(neoId, c)).filter((g) => keys.includes(g.key));
    for (const g of due) await addLotIn(c, me, neoId, "부여", { ...g, reason: g.name });
    if (due.length) await alsoDo(c, due);
    return due.length;
  });
}
/** 회사 추가(적용 기간)와 공제. 사유는 반드시 입력한다 */
export async function adjustLeave(me: Member, neoId: string, v: { kind: "추가" | "공제"; from: string; to: string; q: number; reason: string }, alsoDo: Also<number>): Promise<number> {
  if (!v.reason.trim()) throw new FormError("사유를 입력해 주세요.");
  if (v.q <= 0) throw new FormError("일수를 입력해 주세요.");
  if (v.kind === "추가" && v.to < v.from) throw new FormError("적용 기간의 종료일은 시작일보다 빠를 수 없습니다.");
  return prepare(me, async (c) => {
    const b = await leaveBook(neoId, c);
    if (!b.hire_date) throw new FormError("입사일을 먼저 입력해 주세요.");
    const lack = v.kind === "공제" ? shortQ(b, [{ date: v.from, q: v.q }]) - shortQ(b) : 0;
    if (lack > 0) throw new FormError(`남은 연차보다 ${daysText(lack)} 많이 공제할 수 없습니다.`);
    const { insertId } = await addLotIn(c, me, neoId, v.kind, { key: null, from: v.from, to: v.kind === "공제" ? v.from : v.to, q: v.q, reason: v.reason.trim() });
    await alsoDo(c, insertId);
    return insertId;
  });
}
/** 연차·휴가 내역의 관리팀 메모 */
export async function saveLeaveMemo(me: Member, where: "lot" | "request", id: number, seen: string, memo: string, alsoDo: Also<{ neo_id: string; memo: string }>): Promise<void> {
  await prepare(me, async (c) => {
    const before = await lockFresh<{ neo_id: string; memo: string }>(c, { table: where === "lot" ? "app_leave_lot" : "app_leave_request", key: "id", id, seen, keys: ["memo"], gone: LEAVE_GONE, cols: "neo_id, memo" });
    await exec(`UPDATE ${where === "lot" ? "app_leave_lot" : "app_leave_request"} SET memo = ? WHERE id = ?`, [memo.trim(), id], c);
    await alsoDo(c, before);
  });
}
/** 메뉴를 닫을 수 없는 까닭: 승인 대기 신청이 있으면 결재할 화면이 없어진다. 메뉴 문을 잡은 뒤 센다 */
export async function leaveCloseBlock(c: Db): Promise<string | null> {
  const n = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_leave_request WHERE status = '대기'", [], c))?.n ?? 0);
  return n ? `승인 대기 중인 신청이 ${n}건 있어 닫을 수 없습니다.` : null;
}
