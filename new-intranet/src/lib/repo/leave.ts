/**
 * 연차·휴가 읽기·쓰기. 규칙은 lib/leaveRules.ts, 표는 sql/111_leave.sql.
 * 쓰기는 모두 연차 잠금 안에서 한다(settings.inMenuLock): 남은 일수를 세는 동안 같은 직원의 다른 신청이 끼어들지 않고, 메뉴 닫기와도 엇갈리지 않는다.
 */
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { FormError } from "../form";
import { inMenuLock } from "../settings";
import { checkSeen, lockFresh } from "../fresh";
import { verJoin, verOf } from "../ver";
import { addDaysIso, kstTodayIso, yearOfDate, yearOfDateSql } from "../dates";
import { canLogin, isAdminTeam, isCeo, isMgmt, leaderKeyForSubteam, nameKey, roleOf, roleTeam, sameId, sameName, type Member } from "../roles";
import { activeSql, adminTeamSql, roleTeamSql, teamNameSql } from "../roleSql";
import { balanceNext, balanceNow, basisOf, daysText, dueLot, firstEnd, grantsDue, kindLabel, LEAVE_KINDS, leaveSpan, monthsAfter, nextGrant, planKey, planOf, regrant, seenSpan, settle, shortWhy, startFrom, turnOf, usesOf, type Balance, type Basis, type Grant, type LeaveFacts, type LeaveInput, type LeaveKind, type LeavePlan, type LeaveStep, type Lot, type Taken, type Use } from "../leaveRules";
import { dotDate, periodText } from "../leaveText";
import { holdPicked } from "./eventExtra";
import { holdMemberById, leadersByKey } from "./members";

export const LEAVE_CLOSED = "연차 메뉴가 닫혀 있습니다.";
/** 연차의 첫 화면. 대표의 /leave 는 직원별 연차로 다시 넘기며 안내를 버리므로, 안내를 붙여 보낼 때는 이 주소를 쓴다 */
export const leaveHome = (me: Member) => (isCeo(me) ? "/leave/members" : "/leave");
export const LEAVE_GONE = "신청 내역이 없습니다. 화면을 새로 불러와 주세요.";

export type LotRow = { id: number; neo_id: string; kind: "부여" | "시작" | "추가" | "공제"; grant_key: string | null; from_date: string; to_date: string; q: number; reason: string; memo: string; by_name: string; created_at: string };
/** name·team: 신청자의 지금 이름과 팀(REQ_COLS). asked_name·asked_team: 신청한 때의 것으로 신청서에만 적는다 */
export type LeaveRequest = {
  id: number; neo_id: string; name: string; team: string; asked_name?: string; asked_team?: string; kind: LeaveKind; sick?: number; start_date: string; end_date: string; start_time: string | null; reason: string;
  status: "대기" | "승인" | "반려" | "취소"; late: number; given_q?: number | null; left_q: number | null; next_given_q?: number | null; next_q?: number | null; next_use_q?: number | null;
  lead_id: string | null; lead_name: string | null; lead_at: string | null; ceo_id: string | null; ceo_name: string | null; ceo_at: string | null;
  end_id: string | null; end_name: string | null; end_at: string | null; end_reason: string; memo: string; created_at: string;
  /** 지금 센 일수(칸). 휴일이 바뀌면 달라진다(repo/leaveRecount) */ q: number;
};

const D = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d') ${c}`, T = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i') ${c}`;
const LOT_COLS = `id, neo_id, kind, grant_key, ${D("from_date")}, ${D("to_date")}, q, reason, memo, by_name, ${T("created_at")}`;
/**
 * 신청자의 지금 이름과 팀. 신청에 적힌 것은 신청한 때의 것이라, 팀을 옮기거나 이름을 바꾸면 결재 차례·열람·캘린더·같은 날 일정이 서로 다른 팀으로 갈렸다(12-31 검토).
 * 신청을 읽는 곳은 모두 REQ_COLS 를 쓰므로 여기서 한 번만 정한다. 직원 줄이 없으면(지워진 계정) 적힌 것을 쓴다
 */
const ofMember = (value: string, saved: string) => `COALESCE((SELECT ${value} FROM fone_member M WHERE M.neo_id = app_leave_request.neo_id ORDER BY M.neo_no LIMIT 1), app_leave_request.${saved})`;
const NOW_TEAM = ofMember(roleTeamSql("M.neo_subteam"), "team"), NOW_NAME = ofMember(`NULLIF(${teamNameSql("M.neo_name")}, '')`, "name");
export const REQ_COLS = `id, neo_id, ${NOW_NAME} name, ${NOW_TEAM} team, name asked_name, team asked_team, kind, sick, ${D("start_date")}, ${D("end_date")}, TIME_FORMAT(start_time, '%H:%i') start_time, reason, status, late, given_q, left_q, next_given_q, next_q, next_use_q,
  lead_id, lead_name, ${T("lead_at")}, ceo_id, ceo_name, ${T("ceo_at")}, end_id, end_name, ${T("end_at")}, end_reason, memo, ${T("created_at")},
  (SELECT CAST(COALESCE(SUM(D.q), 0) AS SIGNED) FROM app_leave_day D WHERE D.request_id = app_leave_request.id) q`;
/** 휴일이 되어 빠진 날과 그때의 몫(gone 칸) */
export const goneOf = (v: string | null) => (v ? (JSON.parse(v) as Use[]) : []);
const HAS_DAY = (t: string) => `EXISTS (SELECT 1 FROM app_leave_day D WHERE D.request_id = ${t}.id)`;
/**
 * 보이는 신청. 휴일이 바뀌어 나뉜 건(split)이 다시 0일이 되면 지우지 않고 감춘다: 빠진 날의 몫을 갖고 있다가 그 휴일이 지워지면 돌아온다(leaveRules.recount). 목록·결재·닫기 확인은 모두 이것으로 거르고,
 * 감춘 건은 함께 신청한 보이는 건의 결재·취소를 같이 받는다(together, 변경 기록도 건마다). 결재가 같은 단계인 보이는 짝이 없으면 감추지 않는다: 감추면 직원이 볼 수도 취소할 수도 없는 신청이 되고,
 * 따로 승인한 건이 짝의 반려로 말없이 끝나거나, 대기 중인 건을 두고 메뉴가 닫혔다. 끝난 건도 짝과 함께 끝난 것(끝낸 사람과 시각이 같음)만 감춘다: 따로 반려한 건과 그 사유가 목록에서 사라졌다(1차 재확인)
 */
const SHOWN = `(split = 0 OR ${HAS_DAY("app_leave_request")} OR NOT EXISTS (SELECT 1 FROM app_leave_request X WHERE X.ask_id = app_leave_request.ask_id AND X.id <> app_leave_request.id AND (X.split = 0 OR ${HAS_DAY("X")}) AND X.status = app_leave_request.status AND (X.lead_at IS NULL) = (app_leave_request.lead_at IS NULL) AND (X.ceo_at IS NULL) = (app_leave_request.ceo_at IS NULL) AND X.end_at <=> app_leave_request.end_at AND X.end_id <=> app_leave_request.end_id))`;
/** 결재·취소를 함께 받는 건: 그 건과, 그 건 때문에 감춰진 짝. 보이는 짝은 하나뿐이다(병가 한 번은 두 건까지) */
const together = async (r: LeaveRequest, c: Db): Promise<LeaveRequest[]> =>
  [r, ...(await rows<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE ask_id = (SELECT A.ask_id FROM app_leave_request A WHERE A.id = ?) AND id <> ? AND status IN ('대기', '승인') AND NOT ${SHOWN}`, [r.id, r.id], c))];
/** 결재·취소 화면의 지문 칸. 일수(q)도 본다: 결재 화면을 연 뒤 휴일이 바뀌어 일수가 달라졌으면 다시 보고 승인한다 */
export const LEAVE_VER = ["kind", "start_date", "end_date", "start_time", "q", "status", "lead_at", "ceo_at"] as const;
export const leaveVer = (r: LeaveRequest) => verOf(r, [...LEAVE_VER]);

/* ───── 읽기 ───── */

/** 관리팀이 캘린더에 추가한 휴일(임시공휴일·회사 휴일). but: 세지 않을 일정 번호 */
export async function offDays(from: string, to: string, c: Db = pool(), but = 0): Promise<Set<string>> {
  const list = await rows<{ a: string; b: string }>("SELECT DATE_FORMAT(start_date, '%Y-%m-%d') a, DATE_FORMAT(end_date, '%Y-%m-%d') b FROM app_calendar WHERE kind = '휴일' AND start_date <= ? AND end_date >= ? AND id <> ?", [to, from, but], c);
  const out = new Set<string>();
  for (const { a, b } of list) for (let d = a < from ? from : a; d <= b && d <= to; d = addDaysIso(d, 1)) out.add(d);
  return out;
}

export type LeaveBook = { hire_date: string | null; start_date: string | null; /** 세기 시작한 날: 입사일을 처음 입력한 날, 메뉴를 열기 전에 입력했으면 연 날(startCounting). 아직 열지 않았으면 null */ first_on: string | null; lots: LotRow[]; taken: (Taken & { status: string })[] };
/** 직원마다의 장부: 입사일, 들어온 것·공제, 대기·승인 신청의 날들. ids 를 주지 않으면 모두. 키는 직원 아이디(roles.nameKey) */
export async function leaveBooks(ids?: readonly string[], c: Db = pool()): Promise<(neoId: string) => LeaveBook> {
  const w = (col: string) => (ids ? ` AND ${col} IN (?)` : ""), p = ids ? [ids.length ? ids : [""]] : [];
  const map = new Map<string, LeaveBook>(), at = (id: string) => { const k = nameKey(id); if (!map.has(k)) map.set(k, { hire_date: null, start_date: null, first_on: null, lots: [], taken: [] }); return map.get(k)!; };
  for (const m of await rows<{ neo_id: string; hire_date: string; start_date: string | null; first_on: string | null }>(`SELECT neo_id, ${D("hire_date")}, ${D("start_date")}, ${D("first_on")} FROM app_leave_member WHERE 1=1${w("neo_id")}`, p, c)) Object.assign(at(m.neo_id), { hire_date: m.hire_date, start_date: m.start_date, first_on: m.first_on });
  for (const l of await rows<LotRow>(`SELECT ${LOT_COLS} FROM app_leave_lot WHERE 1=1${w("neo_id")} ORDER BY id`, p, c)) at(l.neo_id).lots.push(l);
  const days = await rows<LeaveBook["taken"][number] & { neo_id: string }>(
    `SELECT R.neo_id, DATE_FORMAT(D.day, '%Y-%m-%d') day, R.kind, D.q, TIME_FORMAT(R.start_time, '%H:%i') start_time, R.status
     FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.status IN ('대기', '승인')${w("R.neo_id")} ORDER BY D.day, R.id`, p, c,
  );
  for (const { neo_id, ...d } of days) at(neo_id).taken.push(d);
  return at;
}
/** 한 직원의 장부 */
export const leaveBook = async (neoId: string, c: Db = pool()): Promise<LeaveBook> => (await leaveBooks([neoId], c))(neoId);
/**
 * 입사일만 입력하고 남은 연차는 아직인 직원: 오늘 쓸 수 있는 연차 가운데 쓴 일수를 모르는 것(unknownOf)이 있어 0일이 아니라 「입력 전」이다. 관리팀이 입력할 직원을 셀 때도 이것으로 센다.
 * 모르는 것이 없으면 입력할 것도 없다: 세기 시작한 뒤에 생긴 부여뿐인 직원(12월에 입사일을 입력한 직원의 이듬해 1월 1일), 아직 연차가 생기지 않은 새 입사자(0일)
 */
export const needsStart = (b: LeaveBook, today = kstTodayIso()): boolean => noBase(b) && unknownOf(b, today).some((g) => today <= g.to);
/**
 * 세기 시작하기 전의 연차를 모른다: 남은 일수 입력도, 그 전에 생긴 연차의 부여도 없다. 세기 시작한 뒤에 생긴 연차는 이미 세고 있으므로, 그것을 부여했다고 그 전의 연차까지 아는 것이 되지 않는다:
 * 부여가 하나라도 있으면 아는 것으로 보았더니, 부여를 누르는 순간 남은 연차가 늘었다(1차 재검토)
 */
const noBase = (b: LeaveBook) => !!b.hire_date && !b.start_date && !b.lots.some((l) => l.kind === "부여" && !(b.first_on && l.from_date > b.first_on));
/** 세기 시작한 날 뒤에 생긴 부여. 그날부터 신청을 여기서 받았으므로 쓴 일수를 모두 안다 */
const afterStart = (b: LeaveBook, g: Grant) => !!b.first_on && g.from > b.first_on;
const keysOf = (b: LeaveBook) => new Set(b.lots.map((l) => l.grant_key ?? ""));
/**
 * 때가 됐는데 아직 부여하지 않은 연차. 이 메뉴에서 세기 시작한 날(기준일, 없으면 입사일을 처음 입력한 날)에 쓸 수 있던 것은 사용 기한이 지나도 센다:
 * 부여했다면 장부에 남았을 줄이라, 빼면 부여를 언제 누르는지에 따라 남은 연차가 달라진다(12-31 재검토). 부여한 날이나 사용일로 정하면 같은 일이 다시 생긴다. 그날 전에 끝난 것은 쓴 일수를 모르므로 세지 않는다
 */
const pendingOf = (b: LeaveBook, today: string): (Grant & { key: string })[] => {
  if (!b.hire_date) return [];
  const since = b.start_date ?? b.first_on;
  return grantsDue(b.hire_date, b.start_date, today, keysOf(b)).filter((g) => today <= g.to || (!!since && since <= g.to));
};
/**
 * 쓸 수 있는 연차: 장부의 줄, 때가 됐는데 관리팀이 아직 부여를 누르지 않은 것(pendingOf), 내년 1월 1일에 부여할 것(leaveRules.nextGrant). 남은 연차·신청·승인·공제·신청서·사용촉진이 모두 이것으로 센다.
 * 부여하지 않은 것을 빼면 생긴 연차가 있어도 관리팀이 누를 때까지 신청이 막히고, 병가는 그만큼 무급이 된다. 입사일만 입력한 직원(남은 일수 입력도 부여도 없음)은 입력하기 전에 생긴 것은 이미 쓴 일수를 모르므로 세지 않고, 그 뒤에 생긴 것과 내년 것만 센다:
 * 그 뒤의 것까지 빼면 12월에 내년 연차로 받은 신청이 1월 1일이 되는 순간 모자란 것이 됐다(1차 검토)
 */
const countedOf = (b: LeaveBook, today: string) => pendingOf(b, today).filter((g) => !noBase(b) || afterStart(b, g));
/**
 * 쓴 일수를 모르는 연차: 입사일로 생긴 부여 가운데 장부에도 없고 세고 있지도 않으며, 입력한 남은 일수에 들어 있지도 않은 것. 기준일이나 세기 시작한 날 전에 끝난 것도 든다.
 * 아는 것과 모르는 것을 여기 한 곳에서 가른다: 「입력 전」(needsStart), 모자란지 모르는지(planOf), 이미 모자란 날(shortDays)이 저마다 기간을 정했더니, 입력을 마친 직원의 지난해 날짜가 「부족합니다」가 됐다(2027-01-01 재확인)
 */
const unknownOf = (b: LeaveBook, today: string): (Grant & { key: string })[] => {
  if (!b.hire_date) return [];
  const on = new Set(countedOf(b, today).map((g) => g.key)), { start_date: at } = b;
  return grantsDue(b.hire_date, null, today, keysOf(b)).filter((g) => !on.has(g.key) && !(at && g.from <= at && at <= g.to));
};
export const lotsOf = (b: LeaveBook, today: string): (Lot & { key: string | null })[] => {
  const next = b.hire_date && nextGrant(b.hire_date, b.start_date, today, keysOf(b));
  const coming = [...countedOf(b, today).map((g) => ({ ...dueLot(g), key: g.key })), ...(next ? [{ ...next, key: null }] : [])];
  return [...b.lots.filter((l) => l.kind !== "공제").map((l) => ({ id: l.id, key: l.grant_key, from: l.kind === "시작" && b.hire_date ? startFrom(b.hire_date, l.from_date, l.to_date) : l.from_date, to: l.to_date, q: l.q, legal: l.kind !== "추가" })), ...coming];
};
/** 관리팀이 공제한 것. 사용촉진 문서도 같은 것을 쓴다(회사 추가분부터 빠진다: leaveRules.settle) */
export const cutsOf = (b: LeaveBook): Use[] => b.lots.filter((l) => l.kind === "공제").map((l) => ({ date: l.from_date, q: l.q, cut: true }));
const partsOf = (b: LeaveBook, today: string) => ({ lots: lotsOf(b, today), cuts: cutsOf(b), taken: b.taken });
/** 오늘 쓸 수 있는 연차(올해) */
export const balance = (b: LeaveBook, today = kstTodayIso()): Balance => balanceNow(partsOf(b, today), today);
/** 내년 연차: 내년 1월 1일에 부여할 일수와 그중 미리 신청한 것·남은 것. 입사일이 없으면 모두 0 */
export const balanceNextYear = (b: LeaveBook, today = kstTodayIso()): Balance => balanceNext(partsOf(b, today), today);
/** 남은 연차를 사용 기한마다 나눈 것(기한이 빠른 것부터). 다 쓴 기한은 빼되, 모두 다 썼으면 기한만 0일로 남긴다 */
export function leftByEnd(b: LeaveBook, today = kstTodayIso()): { to: string; q: number }[] {
  const lots = lotsOf(b, today), { left } = settle(lots, [...cutsOf(b), ...usesOf(b.taken)]), sum = new Map<string, number>();
  for (const l of lots) if (l.from <= today && today <= l.to) sum.set(l.to, (sum.get(l.to) ?? 0) + left.get(l.id)!);
  const all = [...sum].sort(([x], [y]) => x.localeCompare(y)).map(([to, q]) => ({ to, q })), some = all.filter((x) => x.q > 0);
  return some.length ? some : all;
}
/** 신청 계산에 쓰는 사실(leaveRules.planOf). 본인의 신청 창에도 이것만 보낸다: 장부의 메모·사유는 담지 않는다 */
export async function leaveFacts(neoId: string, c: Db = pool(), today = kstTodayIso()): Promise<LeaveFacts> {
  const b = await leaveBook(neoId, c), { min, max } = leaveSpan(today);
  return { ...factsOf(b, today), blind: unknownOf(b, today).filter((g) => g.to >= min).map(dueLot), off: [...(await offDays(min, max, c))] };
}
/** 장부에서 아는 것과 모르는 것을 함께 담는다. 연차가 모자란지, 병가가 무급인지 정하는 곳은 모두 이것을 받는다: 아는 것(lots)만 넘기면 모르는 것이 없는 것으로 답한다 */
export const factsOf = (b: LeaveBook, today: string) => ({ ...partsOf(b, today), hired: !!b.hire_date, ready: !needsStart(b, today), blind: unknownOf(b, today).map(dueLot) });

export const getLeave = (id: number, c: Db = pool()) => one<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE id = ?`, [id], c);

/**
 * 신청한 때 남은 연차를 센 바탕(leaveRules.Basis). 바탕을 적기 전의 신청은 그때의 것으로 모은다: 그때까지 적힌 장부와, 먼저 신청해 그때 살아 있던 연차.
 * 병가 한 번은 두 건이 되므로, 함께 신청한 짝은 먼저 신청한 것으로 세지 않는다.
 * 모은 것은 장부를 고치기 전에 신청에 적는다(keepBasis): 그 뒤에는 장부가 바뀌어도 같은 바탕으로 센다
 */
export async function basisFor(r: LeaveRequest, c: Db = pool()): Promise<Basis> {
  const saved = (await one<{ basis: string | null }>("SELECT basis FROM app_leave_request WHERE id = ?", [r.id], c))?.basis;
  if (saved) return JSON.parse(saved) as Basis;
  const b = await leaveBook(r.neo_id, c), lots = b.lots.filter((l) => l.created_at <= r.created_at), early = !lots.some((l) => l.kind === "시작") && b.lots.some((l) => l.kind === "시작"); // 남은 일수를 입력하기 전의 신청
  const then: LeaveBook = { ...b, start_date: early ? null : b.start_date, lots };
  const taken = await rows<LeaveBook["taken"][number]>(
    `SELECT DATE_FORMAT(D.day, '%Y-%m-%d') day, R.kind, D.q, TIME_FORMAT(R.start_time, '%H:%i') start_time, R.status FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id
     WHERE R.neo_id = ? AND R.id < ? AND COALESCE(R.ask_id, R.id) <> (SELECT COALESCE(A.ask_id, A.id) FROM app_leave_request A WHERE A.id = ?) AND (R.status IN ('대기', '승인') OR DATE_FORMAT(R.end_at, '%Y-%m-%d %H:%i') > ?) ORDER BY D.day, R.id`, [r.neo_id, r.id, r.id, r.created_at], c);
  const day = r.created_at.slice(0, 10);
  return basisOf({ ...partsOf(then, day), taken, ready: !needsStart(then, day) });
}
/** 바탕을 적어 두는 신청: 연차에서 나가는 것과 병가. 무급뿐인 병가도 휴일을 지우면 연차 건이 생긴다 */
export const needsBasis = (r: Pick<LeaveRequest, "kind" | "sick">) => LEAVE_KINDS[r.kind].group === "연차" || !!r.sick;
/**
 * 바탕을 적기 전의 신청에 지금 모은 바탕을 적어 둔다. 모을 때 쓰는 것(입사일·기준일·장부의 줄, 다른 신청의 날들)은 고치면 예전 값이 남지 않으므로, 그것을 고치는 저장(startIn, leaveRecount.saveRecount)이 고치기 전에 부른다:
 * 부르지 않으면 입사일을 고친 뒤 신청서의 「이번 신청」이 다른 연차에서 나간 것으로 바뀌어 합이 어긋난다
 */
export async function keepBasis(neoIds: readonly string[], c: Db): Promise<void> {
  if (!neoIds.length) return;
  const old = await rows<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE neo_id IN (?) AND basis IS NULL`, [neoIds], c);
  for (const r of old) if (needsBasis(r)) await exec("UPDATE app_leave_request SET basis = ? WHERE id = ?", [JSON.stringify(await basisFor(r, c)), r.id], c);
}

/** 신청자의 팀(r.team: 지금 팀)과 지금 팀장으로 지금 차례를 정하는 함수를 만든다. 신청이 여러 건이어도 팀장은 한 번만 읽는다 */
async function turns(c: Db) {
  const leads = await leadersByKey(c);
  const step = (r: LeaveRequest): LeaveStep | null => {
    const k = nameKey(leaderKeyForSubteam(r.team)), list = (k && leads.get(k)) || [];
    // 신청자가 그 팀의 팀장이면 팀장이 둘이어도 바로 대표 차례다
    return turnOf(r, list.length > 0 && !list.some((x) => sameId(x.id, r.neo_id)));
  };
  /** 이 사람이 지금 결재할 단계. 아니면 null */
  const mine = (me: Member, r: LeaveRequest): LeaveStep | null => {
    const s = step(r);
    if (!s || sameId(me.neo_id, r.neo_id)) return null;
    if (s === "대표") return isCeo(me) ? s : null;
    return roleOf(me).leader && sameName(roleOf(me).team, r.team) ? s : null;
  };
  return { step, mine };
}
export const myTurn = async (me: Member, r: LeaveRequest, c: Db = pool()): Promise<LeaveStep | null> => (await turns(c)).mine(me, r);
/** 신청마다 지금 누구 차례인지 붙인다 */
export async function withTurn<R extends LeaveRequest>(list: R[], c: Db = pool()): Promise<(R & { turn: LeaveStep | null })[]> {
  const t = await turns(c);
  return list.map((r) => ({ ...r, turn: t.step(r) }));
}

/** 목록에서 거르는 것. 연도는 신청한 기간의 해, 팀은 화면에 보이는 것과 같이 신청자의 지금 팀 */
/** open: 그해 것에, 해와 관계없이 이날 아직 끝나지 않은 것(결재 중, 앞으로 쓸 것, 앞날의 반려)을 더한다 */
export type LeaveFilter = { neo_id?: string; year?: number; open?: string; team?: string; kind?: LeaveKind; status?: LeaveRequest["status"] };
export type LeaveListed = LeaveRequest & { turn: LeaveStep | null };
export async function listLeaves(f: LeaveFilter, c: Db = pool()): Promise<LeaveListed[]> {
  const w: string[] = [SHOWN], p: unknown[] = [], add = (sql: string, ...v: unknown[]) => { w.push(sql); p.push(...v); };
  if ("neo_id" in f) add("neo_id = ?", f.neo_id);
  if (f.year) {
    const inYear = "(start_date <= ? AND end_date >= ?)", days = [`${f.year}-12-31`, `${f.year}-01-01`];
    if (f.open) add(`(${inYear} OR status = '대기' OR (status IN ('승인', '반려') AND end_date >= ?))`, ...days, f.open);
    else add(inYear, ...days);
  }
  if (f.team) add(`${NOW_TEAM} = ?`, roleTeam(f.team));
  if (f.kind) add("kind = ?", f.kind);
  if (f.status) add("status = ?", f.status);
  const list = await rows<LeaveRequest>(
    `SELECT ${REQ_COLS} FROM app_leave_request WHERE ${w.join(" AND ")} ORDER BY start_date DESC, id DESC`, p, c);
  return withTurn(list, c);
}
/** 지금 내가 결재할 신청: 먼저 신청한 것부터 */
export async function myLeaves(me: Member, c: Db = pool()): Promise<LeaveListed[]> {
  if (!isCeo(me) && !roleOf(me).leader) return [];
  const list = await listLeaves({ status: "대기" }, c), t = await turns(c);
  return list.filter((r) => t.mine(me, r)).sort((a, b) => a.id - b.id);
}
/** 신청이 있는 해(최근부터). 목록의 연도 칸 */
export const leaveYears = async (neoId?: string, c: Db = pool()): Promise<number[]> =>
  (await rows<{ y: number }>(`SELECT DISTINCT ${yearOfDateSql("start_date")} y FROM app_leave_request WHERE ${SHOWN}${neoId === undefined ? "" : " AND neo_id = ?"} ORDER BY y DESC`, neoId === undefined ? [] : [neoId], c)).map((r) => Number(r.y));
/** 앞으로 쉴 대기·승인 신청(오늘 쉬는 것 포함, 먼저 쉬는 것부터). 로그인을 막을 때 관리팀에 보인다: 자동으로 취소하지 않는다(12-31 사용자 결정) */
export const futureLeaves = (neoId: string, c: Db = pool(), today = kstTodayIso()) =>
  rows<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE neo_id = ? AND status IN ('대기', '승인') AND end_date >= ? AND ${SHOWN} ORDER BY start_date, id`, [neoId, today], c);
/** 직원별 연차 목록에 두는 직원: 대표가 아니고, 로그인할 수 있거나 연차 기록이 남은 사람. 퇴사해 로그인을 막아도 지난 기록은 관리팀·대표가 계속 본다 */
export const listsLeave = (m: Member, b: LeaveBook) => !isCeo(m) && (canLogin(m) || !!b.hire_date || b.lots.length > 0 || b.taken.length > 0);
/** 이 기간에 걸친 대기·승인 신청(캘린더). 모든 날이 휴일이 되어 쉬는 날이 남지 않은 신청은 뺀다 */
export const leavesIn = (from: string, to: string, c: Db = pool()) =>
  rows<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE status IN ('대기', '승인') AND start_date <= ? AND end_date >= ? AND EXISTS (SELECT 1 FROM app_leave_day D WHERE D.request_id = app_leave_request.id) ORDER BY id`, [to, from], c);

/** 볼 수 있는가: 본인, 관리팀·대표, 신청자의 지금 팀 팀장 */
export const seesLeave = (me: Member, r: Pick<LeaveRequest, "neo_id" | "team">) => sameId(me.neo_id, r.neo_id) || isMgmt(me) || (roleOf(me).leader && sameName(roleOf(me).team, r.team));

/** 변경 기록에서 신청 하나의 이름 */
export const leaveTitle = (r: LeaveRequest) => `${r.name} ${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)}`;
/**
 * 변경 기록에 적는 모양. 일수는 읽은 때의 것이다.
 * 병가로 신청한 것(남은 연차로 채운 날 포함)의 사유와 반려·취소 사유는 건강 정보라 원문 대신 「입력함」만 남긴다. 원문은 신청 화면에서 본다(12-31 사용자 결정)
 */
export function leaveLog(r: LeaveRequest) {
  const why = (v: string) => (r.sick && v.trim() ? "입력함" : v);
  return {
    name: r.name, kind: kindLabel(r.kind), start_date: r.start_date, end_date: r.end_date, start_time: r.start_time, days: daysText(r.q), reason: why(r.reason),
    status: r.status, lead_name: r.lead_name, ceo_name: r.ceo_name, end_reason: why(r.end_reason),
  };
}

/* ───── 쓰기 ───── */

type Also<T> = (c: PoolConnection, x: T) => Promise<unknown>;
const write = <T>(fn: (c: PoolConnection) => Promise<T>) => inMenuLock("leave", async (c, open) => {
  if (!open) throw new FormError(LEAVE_CLOSED);
  return fn(c);
});
/** 관리팀 입력은 메뉴가 닫혀 있어도 된다: 여는 날 전에 입사일과 남은 일수를 채워 둔다. of: 직원 줄도 잡아야 하면 그 직원(저장하는 사람과 번호 차례로 함께 잡는다: eventExtra.holdPicked) */
const prepare = <T>(me: Member, fn: (c: PoolConnection, open: boolean) => Promise<T>, of?: readonly string[]) => inMenuLock("leave", async (c, open) => {
  if (!isAdminTeam(me)) throw new FormError("관리팀만 입력할 수 있습니다.");
  return fn(c, open);
}, of === undefined ? undefined : (c) => holdPicked([...of], c));

/** 만들 신청을 센다. 할 수 없으면 까닭을 안내한다 */
function mustPlan(f: LeaveFacts, v: LeaveInput, today: string): LeavePlan {
  const p = planOf(f, v, today);
  if (typeof p === "string") throw new FormError(p);
  return p;
}
export const planLeave = async (me: Pick<Member, "neo_id">, v: LeaveInput, c: Db = pool(), today = kstTodayIso()): Promise<LeavePlan> => mustPlan(await leaveFacts(me.neo_id, c, today), v, today);

/** seen: 화면에서 확인한 나뉨(planKey). 그 사이 남은 연차가 바뀌었으면 저장하지 않고 다시 보게 한다 */
export async function requestLeave(me: Member, v: LeaveInput, seen: string, alsoDo: Also<LeaveRequest>): Promise<number[]> {
  if (isCeo(me)) throw new FormError("대표의 연차는 이 메뉴에서 신청하지 않습니다.");
  return write(async (c) => {
    const today = kstTodayIso(), f = await leaveFacts(me.neo_id, c, today), p = mustPlan(f, v, today), basis = JSON.stringify(basisOf(f)), now = nowKst(), ids: number[] = [];
    if (planKey(p) !== seen) throw new FormError("그사이 남은 연차나 휴일이 바뀌었습니다. 사용 일수를 다시 확인해 주세요.");
    for (const x of p.parts) {
      const { insertId } = await exec(
        "INSERT INTO app_leave_request (neo_id, name, team, kind, sick, start_date, end_date, ask_from, ask_to, start_time, reason, late, given_q, left_q, next_given_q, next_q, next_use_q, basis, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [me.neo_id, me.neo_name ?? "", roleOf(me).team, x.kind, v.kind === "병가" ? 1 : 0, x.start_date, x.end_date, v.start_date, v.end_date, v.start_time, v.reason.trim(), x.start_date < today ? 1 : 0, ...(LEAVE_KINDS[x.kind].group === "연차" ? [p.sheet!.given_q, p.sheet!.left_q, p.sheet!.next_given_q, p.sheet!.next_q, p.sheet!.next_use_q] : [null, null, null, null, null]), needsBasis({ kind: x.kind, sick: v.kind === "병가" ? 1 : 0 }) ? basis : null, now, now], c,
      );
      await exec("UPDATE app_leave_request SET ask_id = ? WHERE id = ?", [ids[0] ?? insertId, insertId], c);
      await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES ?", [x.days.map((d) => [insertId, d.day, d.q])], c);
      await alsoDo(c, (await getLeave(insertId, c))!);
      ids.push(insertId);
    }
    return ids;
  });
}

/** 승인·반려·취소에는 다시 채울 칸이 없으므로 STALE_SAVE 를 쓰지 않는다 */
export const LEAVE_STALE = "이 화면을 연 뒤에 신청 내용이나 결재가 바뀌었습니다. 새로 불러온 화면을 확인해 주세요.";
/** 볼 수 없는 신청은 없는 신청과 같은 답: 번호를 바꿔 넣어 다른 사람의 신청이 있는지 알 수 없게 */
const locked = (me: Member, c: PoolConnection, id: number, seen: string, open: (r: LeaveRequest) => void) =>
  lockFresh<LeaveRequest>(c, { table: "app_leave_request", key: "id", id, seen, keys: LEAVE_VER, gone: LEAVE_GONE, cols: REQ_COLS, open: (r) => { if (!seesLeave(me, r)) throw new FormError(LEAVE_GONE); open(r); }, stale: LEAVE_STALE });
const mustWait = (r: LeaveRequest) => { if (r.status !== "대기") throw new FormError(`이미 ${r.status}된 신청입니다.`); };
const NOT_TURN = "지금 결재할 수 있는 신청이 아닙니다.";

/** 승인. 대표까지 필요한 구분은 팀장이 승인하면 대표 차례가 된다. 돌려주는 값: 이 승인으로 완료됐는가 */
export async function approveLeave(me: Member, id: number, seen: string, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>): Promise<boolean> {
  return write(async (c) => {
    const before = await locked(me, c, id, seen, mustWait), step = await myTurn(me, before, c);
    if (!step) throw new FormError(NOT_TURN);
    const now = nowKst(), col = step === "팀장" ? "lead" : "ceo", done = step === "대표" || !LEAVE_KINDS[before.kind].ceo;
    const both = await together(before, c);
    await exec(`UPDATE app_leave_request SET ${col}_id = ?, ${col}_name = ?, ${col}_at = ?, status = ?, updated_at = ? WHERE id IN (?)`, [me.neo_id, me.neo_name ?? "", now, done ? "승인" : "대기", now, both.map((r) => r.id)], c);
    for (const r of both) await alsoDo(c, { before: r, after: (await getLeave(r.id, c))! });
    return done;
  });
}

async function endLeave(me: Member, status: "반려" | "취소", reason: string, before: LeaveRequest, c: PoolConnection, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>) {
  const now = nowKst(), both = await together(before, c);
  await exec("UPDATE app_leave_request SET status = ?, end_id = ?, end_name = ?, end_at = ?, end_reason = ?, updated_at = ? WHERE id IN (?)", [status, me.neo_id, me.neo_name ?? "", now, reason.trim(), now, both.map((r) => r.id)], c);
  // 함께 신청한 병가의 남은 건은 이제 제 날만 쉰다. 끝낼 때 다시 세지 않으면 다음에 휴일을 바꿀 때에야 기간이 달라졌다
  for (const r of await rows<{ id: number; a: string; b: string; created: string; gone: string | null }>("SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') a, DATE_FORMAT(end_date, '%Y-%m-%d') b, DATE_FORMAT(created_at, '%Y-%m-%d') created, CAST(gone AS CHAR) gone FROM app_leave_request WHERE ask_id = (SELECT A.ask_id FROM app_leave_request A WHERE A.id = ?) AND sick = 1 AND status IN ('대기', '승인')", [before.id], c)) {
    const days = await rows<Use>("SELECT DATE_FORMAT(day, '%Y-%m-%d') date, q FROM app_leave_day WHERE request_id = ?", [r.id], c), [a, b] = seenSpan({ span: [r.a, r.b], days, gone: goneOf(r.gone) }, true);
    await exec("UPDATE app_leave_request SET start_date = ?, end_date = ?, late = ? WHERE id = ?", [a, b, a < r.created ? 1 : 0, r.id], c);
  }
  for (const r of both) await alsoDo(c, { before: r, after: (await getLeave(r.id, c))! });
}
export async function rejectLeave(me: Member, id: number, seen: string, reason: string, alsoDo: Also<{ before: LeaveRequest; after: LeaveRequest }>): Promise<void> {
  if (!reason.trim()) throw new FormError("반려 사유를 입력해 주세요.");
  await write(async (c) => {
    const before = await locked(me, c, id, seen, mustWait);
    if (!(await myTurn(me, before, c))) throw new FormError(NOT_TURN);
    await endLeave(me, "반려", reason, before, c, alsoDo);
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
    const before = await locked(me, c, id, seen, (r) => { const why = cancelBlock(me, r, reason); if (why) throw new FormError(why); });
    // 시작한 뒤의 취소는 본인으로서가 아니라 관리팀으로서 바로잡는 것이다
    if (before.status === "승인" && kstTodayIso() >= before.start_date) await notOwn(me, before.neo_id, c);
    await endLeave(me, "취소", reason, before, c, alsoDo);
  });
}

/* ───── 관리팀 ───── */

export const OWN_LEAVE = "본인의 연차는 다른 관리팀 직원이 입력해야 합니다.";
/** 관리팀 직원이 본인 연차를 혼자 조정하지 못하게 한다. 로그인할 수 있는 관리팀 직원이 혼자뿐이면 맡길 사람이 없어 막지 않는다 */
async function notOwn(me: Member, neoId: string, c: Db) {
  if (await ownShut(me, neoId, c)) throw new FormError(OWN_LEAVE);
}
/** 본인 연차라 직접 조정할 수 없는가. 화면은 이것으로 단추를 끈다 */
export const ownShut = async (me: Member, neoId: string, c: Db = pool()): Promise<boolean> =>
  isAdminTeam(me) && sameId(me.neo_id, neoId) && !!(await one(`SELECT 1 FROM fone_member WHERE ${adminTeamSql("neo_subteam")} AND ${activeSql("")} AND neo_id <> ? LIMIT 1`, [me.neo_id], c));

const addLotIn = (c: Db, me: Member, neoId: string, kind: LotRow["kind"], v: { key: string | null; from: string; to: string; q: number; reason: string }) =>
  exec("INSERT INTO app_leave_lot (neo_id, kind, grant_key, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [neoId, kind, v.key, v.from, v.to, v.q, v.reason, me.neo_id, me.neo_name ?? "", nowKst()], c);

const BOOK_VER = ["hire_date", "start_date"];
const bookKeys = (b: LeaveBook) => ({ hire_date: b.hire_date, start_date: b.start_date });
/** 입사일·남은 일수 입력 창의 지문 */
export const bookVer = (b: LeaveBook) => verOf(bookKeys(b), BOOK_VER);
type LotMove = { l: LotRow; /** null 이면 부여를 취소한다 */ to: Pick<LotRow, "from_date" | "to_date" | "q" | "reason"> | null };
export type HireEffect = { lots: LotMove[]; text: string; key: string };
export const HIRE_STALE = "입사일을 바꾸면 이미 부여한 연차나 보낸 문서와 달라집니다. 다시 저장해 바뀌는 내용을 확인해 주세요.";
/**
 * 입사일을 hired 로 고치면 장부가 어떻게 바뀌는가(1-1 점검 28번): 이미 부여한 줄은 새 입사일로 다시 세고, 첫해 매월분으로 입력한 남은 일수는 새 기한으로 옮긴다.
 * 세기 시작한 뒤의 것으로 부여한 줄이 새 입사일로는 그 전의 것이 되면 부여를 취소한다: 그때의 연차는 쓴 일수를 모르므로 「입력 전」이 되고, 관리팀이 남은 일수를 입력한다(takeStart).
 * text·key: 확인 창의 글과 그 지문. 바뀌는 줄이 없으면 빈 글이고, 신청한 연차가 모자라지면 저장하지 못한다
 */
export async function hireEffect(neoId: string, b: LeaveBook, hired: string, c: Db = pool(), today = kstTodayIso()): Promise<HireEffect> {
  const was = b.hire_date;
  if (!was || was === hired) return { lots: [], text: "", key: "" };
  const given = b.lots.filter((l) => l.kind === "부여" && l.grant_key && !(b.start_date && l.from_date <= b.start_date)), unsure = noBase(b), next = regrant(given.map((l) => l.grant_key!), hired, b.start_date, today), end = firstEnd(hired), lots: LotMove[] = [];
  for (const l of given) {
    const g = next.get(l.grant_key!);
    if (!g || (unsure && !afterStart(b, g))) lots.push({ l, to: null });
    else if (g.from !== l.from_date || g.to !== l.to_date || g.q !== l.q || g.name !== l.reason) lots.push({ l, to: { from_date: g.from, to_date: g.to, q: g.q, reason: g.name } });
  }
  for (const l of b.lots) if (l.kind === "시작" && l.to_date === firstEnd(was) && l.to_date !== end && !l.grant_key?.endsWith("-12-31")) {
    // 열쇠는 그대로 둔다: 입사일이 1월 1일이면 새 기한이 올해분과 같은 12월 31일이라 열쇠가 겹친다. 새 입사일로는 첫해가 기준일 전에 끝났으면 옮길 곳이 없다
    if (end < l.from_date) throw new FormError("시작할 때 입력한 첫해 매월분을 새 입사일로 옮길 수 없습니다. 입사일을 다시 확인해 주세요.");
    lots.push({ l, to: { from_date: l.from_date, to_date: end, q: l.q, reason: l.reason } });
  }
  // 기준일에 입사 전이면 남은 일수가 있을 수 없다(takeStart 와 같은 규칙). 남은 일수를 입력한 뒤에는 입사일로도 그렇게 되지 않게 한다
  if (b.start_date && hired > b.start_date) {
    const { left } = settle(lotsOf(b, today), [...cutsOf(b), ...usesOf(b.taken)]);
    if (b.lots.some((l) => l.kind === "시작" && left.get(l.id)!)) throw new FormError(`기준일 ${dotDate(b.start_date)}에 남은 연차를 입력한 직원입니다. 입사일이 기준일보다 늦으면 남은 연차를 먼저 공제해 주세요.`);
  }
  const after = movedBook(b, hired, lots);
  if (shortOf(after, today) > shortOf(b, today)) throw new FormError("입사일을 바꾸면 이미 신청한 연차가 부여할 일수보다 많아집니다. 신청을 먼저 취소해 주세요.");
  const papers = await rows<{ step: number; grp: string; sent: string }>("SELECT step, grp, DATE_FORMAT(sent_at, '%Y-%m-%d') sent FROM app_leave_paper WHERE neo_id = ? AND sent_at IS NOT NULL AND expires >= ? ORDER BY sent_at, id", [neoId, today], c);
  if (!lots.length && !papers.length) return { lots, text: "", key: "" };
  const blank = needsStart(after, today), leftOf = (x: LeaveBook) => (needsStart(x, today) ? "입력 전" : daysText(balance(x, today).left)), s0 = balance(b, today), have = keysOf(b), due = (blank ? [] : dueOf(after, today)).filter((g) => !have.has(g.key) && !dueOf(b, today).some((x) => x.key === g.key && x.q === g.q));
  const until = (d: string, q: number) => `${daysText(q)} (${dotDate(d)}까지)`, nameOf = (l: LotRow) => (l.kind === "시작" ? "시작할 때 남은 연차" : `${l.reason} ${dotDate(l.from_date)}`);
  const text = [
    `입사일 ${dotDate(was)} → ${dotDate(hired)}`,
    ...(lots.length ? ["", "바뀌는 연차"] : []), ...lots.map(({ l, to }) => `${nameOf(l)}: ${to && to.to_date === l.to_date ? daysText(l.q) : until(l.to_date, l.q)} → ${!to ? "부여 취소" : to.to_date === l.to_date ? daysText(to.q) + (to.from_date === l.from_date ? "" : ` (부여일 ${dotDate(to.from_date)})`) : until(to.to_date, to.q)}`),
    ...(due.length ? ["", "새로 부여할 연차", ...due.map((g) => `${g.name} ${dotDate(g.from)}: ${until(g.to, g.q)}`)] : []),
    "", `남은 연차: ${leftOf(b)} → ${leftOf(after)}`,
    ...(s0.used || s0.waiting ? [`이미 사용 ${daysText(s0.used)}, 신청 중 ${daysText(s0.waiting)}`] : []),
    ...(papers.length ? ["", `이미 보낸 사용촉진 문서 ${papers.length}건`, ...papers.map((p) => `${p.step}차 ${p.grp} ${dotDate(p.sent)}`)] : []),
    "", "저장하시겠습니까?",
  ].join("\n");
  return { lots, text, key: verJoin([hired, text]) };
}
const movedBook = (b: LeaveBook, hired: string, lots: readonly LotMove[]): LeaveBook =>
  ({ ...b, hire_date: hired, lots: b.lots.flatMap((l) => { const m = lots.find((x) => x.l.id === l.id); return m ? (m.to ? [{ ...l, ...m.to }] : []) : [l]; }) });
/**
 * 기준일의 남은 일수를 입력하면 장부가 어떻게 바뀌는가. 입력한 일수가 곧 그날 남은 일수 전체다: 기준일 전에 쓴 날은 이미 뺐고, 그날 쓸 수 있는 것은 모두 들어 있다.
 *   - drop: 기준일에 쓸 수 있던 부여. 입력한 일수에 들어 있으므로 시작 줄이 대신한다. 그 전에 끝난 부여는 거기서 나간 날의 근거라 둔다.
 *   - 관리팀이 먼저 추가한 연차도 입력한 일수에 들어 있다. 사유가 적힌 줄이라 지우지 않고, 그날 그 줄에 남은 칸만큼 시작 줄에서 뺀다(less). 빼지 않으면 추가한 일수가 두 번 세어진다.
 *   - 기준일까지의 공제는 이미 뺀 일수를 입력한 것이고, 기준일의 신청은 아직 빼지 않은 것이다(기준일부터 쉬는 날은 입력한 일수에서 나간다). 날짜를 하나로 잘랐더니, 잘못 추가한 것을 그날 공제로 바로잡은 직원의 입력이 그만큼 줄었다(1차 재확인)
 *   - 기준일 전 날짜로 이미 낸 신청·기준일까지의 공제가 있으면 그만큼 더해 적는다(more). 더하지 않으면 그 날들이 한 번 더 빠진다. 0일로 입력한 줄에도 더하므로, 저장하지 않을 0일 줄은 더한 뒤에 뺀다
 */
type StartLine = StartInput["lefts"][number] & { more: number; less: number };
function takeStart(b: LeaveBook, start: string, lefts: StartInput["lefts"], today: string): { drop: LotRow[]; lefts: StartLine[] } {
  if (start < b.hire_date! && lefts.some((l) => l.q)) throw new FormError("기준일에 아직 입사 전인 직원은 남은 일수를 0일로 입력해 주세요.");
  const drop = b.lots.filter((l) => l.kind === "부여" && l.from_date <= start && start <= l.to_date), rest: LeaveBook = { ...b, start_date: start, lots: b.lots.filter((l) => !drop.includes(l)) };
  const out = (lefts.length ? [...lefts] : [{ to: `${yearOfDate(start)}-12-31`, q: 0 }]).sort((x, y) => x.to.localeCompare(y.to)).map((l): StartLine => ({ ...l, more: 0, less: 0 }));
  const { left, short } = settle(lotsOf(rest, today), [...cutsOf(b).filter((x) => x.date <= start), ...usesOf(b.taken).filter((x) => x.date < start)]);
  const added = b.lots.filter((l) => l.kind === "추가" && l.from_date <= start && start <= l.to_date).map((l) => ({ to: l.to_date, q: left.get(l.id)! })), total = added.reduce((n, l) => n + l.q, 0);
  if (total > out.reduce((n, l) => n + l.q, 0)) throw new FormError(`기준일에 추가한 연차가 ${daysText(total)} 남아 있습니다. 이 일수를 포함한 남은 일수를 입력해 주세요.`);
  for (const a of added) for (const l of [...out].sort((x, y) => Number(y.to === a.to) - Number(x.to === a.to))) { const n = Math.min(a.q, l.q); l.q -= n; l.less += n; a.q -= n; }
  for (const u of short) { const l = out.find((x) => startFrom(b.hire_date!, start, x.to) <= u.date && u.date <= x.to); if (l) { l.q += u.q; l.more += u.q; } }
  return { drop, lefts: out.filter((l) => l.q > 0) };
}
/** 시작 줄의 일수가 입력한 것과 다른 까닭. 연차 내역에 보인다 */
const startNote = (l: StartLine) => [l.more && `기준일 전에 신청하거나 공제한 ${daysText(l.more)} 포함`, l.less && `추가한 연차 ${daysText(l.less)} 제외`].filter(Boolean).join(", ");
/** 입사일과, 처음 한 번만 입력하는 남은 일수(기한마다 한 줄). 남은 일수를 입력한 뒤에는 추가·공제로 바로잡는다. effect: 확인 창에서 본 것의 지문(HireEffect.key) */
export async function startLeave(me: Member, neoId: string, v: StartInput, seen: string, alsoDo: Also<{ before: LeaveBook; after: LeaveBook }>, effect = ""): Promise<void> {
  await startMany(me, [{ neo_id: neoId, v, seen, effect }], (c, _, x) => alsoDo(c, x));
}
type StartInput = { hire_date: string; start_date: string | null; lefts: { to: string; q: number }[] };
export type StartPick = { neo_id: string; v: StartInput; seen: string; effect?: string; /** 여러 명을 한 번에 저장할 때 안내에 붙일 이름 */ name?: string };
/** 여러 직원의 입사일과 남은 일수를 한 번에 저장한다(1-1 점검 31번). 한 명이라도 저장할 수 없으면 아무도 저장하지 않고 누구인지 알려 준다 */
export async function startMany(me: Member, picks: readonly StartPick[], alsoDo: (c: PoolConnection, neoId: string, x: { before: LeaveBook; after: LeaveBook }) => Promise<unknown>): Promise<void> {
  await prepare(me, async (c, open) => {
    for (const p of picks) {
      try {
        await startIn(c, open, me, p, (x, b) => alsoDo(x, p.neo_id, b));
      } catch (e) {
        if (p.name && e instanceof FormError) e.message = `${p.name}: ${e.message}`;
        throw e;
      }
    }
  }, picks.map((p) => p.neo_id));
}
/** 기준일이 지난해면 올해 1월 1일의 부여가 입력한 일수에 또 더해진다. 입력하는 것은 지금 쓸 수 있는 연차라 올해 날짜면 된다 */
export const START_YEAR = "기준일은 올해 날짜로 입력해 주세요.";
async function startIn(c: PoolConnection, open: boolean, me: Member, { neo_id: neoId, v, seen, effect = "" }: StartPick, alsoDo: Also<{ before: LeaveBook; after: LeaveBook }>): Promise<void> {
  // 직원 줄을 잡고 본다(차례는 startMany 의 prepare 가 맞춘다): 저장하는 사이 직원이 삭제되면 주인 없는 연차 기록이 남는다
  if (!(await holdMemberById(neoId, c))) throw new FormError("직원이 없습니다. 이미 삭제되었을 수 있습니다.");
  await notOwn(me, neoId, c);
  const before = await leaveBook(neoId, c);
  checkSeen(seen, bookKeys(before), BOOK_VER);
  if (before.start_date && (v.start_date || v.lefts.length)) throw new FormError("시작할 때 남은 일수는 이미 입력했습니다. 추가나 공제로 조정해 주세요.");
  const today = kstTodayIso(), e = await hireEffect(neoId, before, v.hire_date, c, today), moved = movedBook(before, v.hire_date, e.lots);
  if (e.key && e.key !== effect) throw new FormError(HIRE_STALE);
  // 입력은 「입력 전」인 직원만 받는다(화면도 그때만 칸을 보인다). 부여를 눌렀는지로 정하면 안 된다: 누르지 않아도 이미 세고 있는 연차를 입력이 대신해, 거기서 나간 날이 모자란 것이 된다(1차 재검토)
  // 아직 받은 연차도 세고 있는 연차도 없는 새 입사자는 대신할 것이 없으므로 받는다(입사일과 함께 입력)
  if (v.start_date && !needsStart(moved, today) && (moved.lots.some((l) => l.kind === "부여") || countedOf(moved, today).length)) throw new FormError("이미 부여한 연차가 있습니다. 추가나 공제로 조정해 주세요.");
  if (v.lefts.some((l) => !v.start_date || l.to < v.start_date || l.q < 0)) throw new FormError("남은 일수의 기준일과 사용 기한을 확인해 주세요.");
  if (v.start_date && yearOfDate(v.start_date) !== yearOfDate(today)) throw new FormError(START_YEAR);
  await keepBasis([neoId], c);
  for (const { l, to } of e.lots) await (to ? exec("UPDATE app_leave_lot SET from_date = ?, to_date = ?, q = ?, reason = ? WHERE id = ?", [to.from_date, to.to_date, to.q, to.reason, l.id], c) : exec("DELETE FROM app_leave_lot WHERE id = ?", [l.id], c));
  await exec(`INSERT INTO app_leave_member (neo_id, hire_date, start_date, first_on, by_id, by_name, updated_at) VALUES (?,?,?,?,?,?,?) AS n
    ON DUPLICATE KEY UPDATE hire_date = n.hire_date, start_date = COALESCE(app_leave_member.start_date, n.start_date), by_id = n.by_id, by_name = n.by_name, updated_at = n.updated_at`,
    [neoId, v.hire_date, v.start_date, open ? today : null, me.neo_id, me.neo_name ?? "", nowKst()], c);
  const start = v.start_date ? takeStart(moved, v.start_date, v.lefts, today) : { drop: [], lefts: [] };
  if (start.drop.length) await exec("DELETE FROM app_leave_lot WHERE id IN (?)", [start.drop.map((l) => l.id)], c);
  for (const l of start.lefts) await addLotIn(c, me, neoId, "시작", { key: `S${l.to}`, from: v.start_date!, to: l.to, q: l.q, reason: startNote(l) });
  const after = await leaveBook(neoId, c);
  if (v.start_date && shortDays(after, today).some((u) => u.date >= v.start_date!)) throw new FormError("이미 신청한 연차가 입력한 남은 일수보다 많습니다. 신청을 먼저 취소해 주세요.");
  await alsoDo(c, { before, after });
}
/** 메뉴를 열 때: 닫혀 있는 동안 입사일을 입력한 직원은 오늘부터 센다. 닫혀 있는 동안에는 신청을 받지 않아 그사이 쓴 일수를 모른다 */
export const startCounting = (c: Db) => exec("UPDATE app_leave_member SET first_on = ? WHERE first_on IS NULL", [kstTodayIso()], c);
/** 전에 연 적이 있는 메뉴인가. 닫았다 다시 열면 세던 것을 그대로 잇고, 닫혀 있던 동안 쓴 연차는 지난 날짜 신청이나 공제로 넣는다: 잠깐 닫았다 연 것만으로 모두 「입력 전」이 되지 않게(1차 재검토) */
export const openedBefore = async (c: Db) => !!(await one("SELECT 1 FROM app_leave_member WHERE first_on IS NOT NULL LIMIT 1", [], c));
/** 신청·공제 가운데 쓸 수 있는 연차로 채우지 못한 날. 쓴 일수를 모르는 연차(unknownOf)에서 나갔을 수 있는 날은, 그 연차의 일수까지는 모자란 것으로 보지 않는다 */
const shortDays = (b: LeaveBook, today: string) => settle([...lotsOf(b, today), ...unknownOf(b, today).map(dueLot)], [...cutsOf(b), ...usesOf(b.taken)]).short;
/** 신청·공제가 쓸 수 있는 연차보다 많은 칸 수 */
export const shortOf = (b: LeaveBook, today: string) => shortDays(b, today).reduce((n, x) => n + x.q, 0);
/** 관리팀이 부여할 것. 기한이 지난 것은 거기서 나간 날이 있을 때만: 쓴 날의 근거가 장부에 남게 한다. 쓰지 않고 지난 것은 부여할 까닭이 없다 */
export const dueOf = (b: LeaveBook, today = kstTodayIso()): (Grant & { key: string })[] => {
  const { left } = settle(lotsOf(b, today), [...cutsOf(b), ...usesOf(b.taken)]);
  return pendingOf(b, today).filter((g) => today <= g.to || (left.get(dueLot(g).id) ?? g.q) < g.q);
};
/** 남은 연차에 이미 세고 있지만 관리팀이 아직 부여를 누르지 않은 것. 부여 내역에 함께 보인다: 빼면 남은 연차와 내역의 합이 다르다 */
export const notGiven = (b: LeaveBook, today = kstTodayIso()) => { if (needsStart(b, today)) return []; const on = new Set(countedOf(b, today).map((g) => g.key)); return dueOf(b, today).filter((g) => on.has(g.key)).sort((x, y) => y.from.localeCompare(x.from)); };
export const NOT_GIVEN = "관리팀 부여 전";
export const GRANT_STALE = "이 화면을 연 뒤에 부여할 연차가 바뀌었습니다. 새로 불러온 화면을 확인해 주세요.";
/**
 * 때가 된 연차를 관리팀이 확인하고 부여한다. keys: 화면에서 확인한 것(그 뒤 새로 생긴 것은 넣지 않는다). 돌려주는 값: 부여한 것.
 * 이미 부여한 것은 건너뛴다(두 번 누름). 그사이 입사일이나 기준일이 바뀌어 부여할 것이 아니게 됐으면 저장하지 않는다. seen: 화면의 지문(bookVer). 일수까지 견준다
 */
export async function grantLeave(me: Member, neoId: string, keys: readonly string[], alsoDo: Also<(Grant & { key: string })[]>, seen = ""): Promise<number> {
  return prepare(me, (c) => grantIn(c, me, { neo_id: neoId, keys, seen }, alsoDo));
}
async function grantIn(c: PoolConnection, me: Member, { neo_id, keys, seen }: GrantPick, alsoDo: Also<(Grant & { key: string })[]>): Promise<number> {
  const b = await leaveBook(neo_id, c), have = keysOf(b), due = dueOf(b).filter((g) => keys.includes(g.key));
  if (!keys.length || keys.some((k) => !have.has(k) && !due.some((g) => g.key === k)) || (due.length && seen && seen !== bookVer(b))) throw new FormError(GRANT_STALE);
  for (const g of due) await addLotIn(c, me, neo_id, "부여", { ...g, reason: g.name });
  if (due.length) await alsoDo(c, due);
  return due.length;
}
export type GrantPick = { neo_id: string; keys: readonly string[]; seen: string };
/** 여러 직원에게 한 번에 부여한다(1-1 점검 30번). 직원마다 grantLeave 와 같은 확인을 하고, 한 명이라도 어긋나면 아무도 저장하지 않는다. 돌려주는 값: 이번에 부여한 직원 수 */
export async function grantMany(me: Member, picks: readonly GrantPick[], alsoDo: (c: PoolConnection, neoId: string, list: (Grant & { key: string })[]) => Promise<unknown>): Promise<number> {
  return prepare(me, async (c) => {
    let n = 0;
    for (const p of picks) if (await grantIn(c, me, p, (x, list) => alsoDo(x, p.neo_id, list))) n++;
    return n;
  });
}
/** 회사 추가(부여일·사용 기한)와 공제. 사유는 반드시 입력한다 */
export async function adjustLeave(me: Member, neoId: string, v: { kind: "추가" | "공제"; from: string; to: string; q: number; reason: string }, alsoDo: Also<number>): Promise<number> {
  if (!v.reason.trim()) throw new FormError("사유를 입력해 주세요.");
  if (v.q <= 0) throw new FormError("일수를 입력해 주세요.");
  if (v.kind === "추가" && v.to < v.from) throw new FormError("사용 기한은 부여일보다 빠를 수 없습니다.");
  return prepare(me, async (c) => {
    const b = await leaveBook(neoId, c);
    if (!b.hire_date) throw new FormError("입사일을 먼저 입력해 주세요.");
    await notOwn(me, neoId, c);
    const today = kstTodayIso(), cut: Use[] = [{ date: v.from, q: v.q, cut: true }], why = v.kind === "공제" ? shortWhy(factsOf(b, today), cut) : null;
    if (why === "입력 전") throw new FormError("공제일의 남은 연차가 입력되지 않았습니다. 남은 연차를 먼저 입력해 주세요.");
    if (why === "모름") throw new FormError("공제일에 사용할 수 있던 연차가 입력되지 않았습니다. 그 기간의 연차를 먼저 추가해 주세요.");
    if (why) throw new FormError(`남은 연차보다 ${daysText(why)} 많이 공제할 수 없습니다.`);
    const { insertId } = await addLotIn(c, me, neoId, v.kind, { key: null, from: v.from, to: v.kind === "공제" ? v.from : v.to, q: v.q, reason: v.reason.trim() });
    await alsoDo(c, insertId);
    return insertId;
  });
}
/** 메모를 적은 줄. 변경 기록에 누구의 언제 것인지 함께 남긴다. label: 「정기 부여」「추가」「연차」 */
export type LeaveMemoOf = { neo_id: string; memo: string; name: string; label: string; from_date: string; to_date: string };
/** 연차·휴가 내역의 관리팀 메모 */
export async function saveLeaveMemo(me: Member, where: "lot" | "request", id: number, seen: string, memo: string, alsoDo: Also<LeaveMemoOf>): Promise<void> {
  await prepare(me, async (c) => {
    const before = await lockFresh<{ neo_id: string; memo: string }>(c, { table: where === "lot" ? "app_leave_lot" : "app_leave_request", key: "id", id, seen, keys: ["memo"], gone: LEAVE_GONE, cols: "neo_id, memo" });
    await exec(`UPDATE ${where === "lot" ? "app_leave_lot" : "app_leave_request"} SET memo = ? WHERE id = ?`, [memo.trim(), id], c);
    await alsoDo(c, { ...before, ...(await memoOf(where, id, c)) });
  });
}
async function memoOf(where: "lot" | "request", id: number, c: Db): Promise<Pick<LeaveMemoOf, "name" | "label" | "from_date" | "to_date">> {
  if (where === "request") { const r = (await getLeave(id, c))!; return { name: r.name, label: kindLabel(r.kind), from_date: r.start_date, to_date: r.end_date }; }
  const l = (await one<LotRow & { name: string | null }>(`SELECT ${LOT_COLS}, (SELECT M.neo_name FROM fone_member M WHERE M.neo_id = app_leave_lot.neo_id ORDER BY M.neo_no LIMIT 1) name FROM app_leave_lot WHERE id = ?`, [id], c))!;
  return { name: l.name?.trim() || l.neo_id, label: l.kind === "부여" ? l.reason : l.kind === "시작" ? "시작할 때 남은 연차" : l.kind, from_date: l.from_date, to_date: l.to_date };
}
/** 메뉴를 닫을 수 없는 까닭: 승인 대기 신청이 있으면 결재할 화면이 없어진다. 메뉴 문을 잡은 뒤 센다 */
export async function leaveCloseBlock(c: Db): Promise<string | null> {
  const n = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM app_leave_request WHERE status = '대기' AND ${SHOWN}`, [], c))?.n ?? 0);
  return n ? `승인 대기 중인 신청이 ${n}건 있어 닫을 수 없습니다.` : null;
}
