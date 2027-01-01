/**
 * 사용촉진 문서 읽기·쓰기. 규칙은 lib/leavePromo.ts, 표는 sql/112_leave_promo.sql.
 * 쓰기는 모두 연차 잠금 안에서 한다(settings.inMenuLock): 보낼 직원과 일수를 그 안에서 다시 세므로 두 관리팀이 함께 눌러도 한 번만 나가고, 화면에서 본 것과 달라졌으면 보내지 않는다.
 * 메일은 여기서 보내지 않는다. 저장이 끝난 뒤 promo/actions 가 보내고 결과만 적는다(noteMail).
 */
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { FormError } from "../form";
import { inMenuLock } from "../settings";
import { lockFresh } from "../fresh";
import { verJoin, verOf } from "../ver";
import { addDaysIso, kstTodayIso, yearOfDate } from "../dates";
import { activeSql, ceoTeamSql } from "../roleSql";
import { isAdminTeam, isCeo, nameKey, roleOf, sameId, type Member } from "../roles";
import { daysText, leaveSpan, usesOf, type PromoGroup, type Use } from "../leaveRules";
import {
  askSpans, busyDays, dayStates, docNo, docPrefix, dueSet, firstWindow, heldDays, inWindow, MAIL_WAIT_MS, mergePlan, openOf, PAPER_TITLE, pickDays, PLAN_TITLE, promoSets, replyBy, secondWindow, spansOf, undecided,
  type AskSpan, type DayState, type PickRule, type PromoSet, type PromoStep, type PromoWindow, type Span,
} from "../leavePromo";
import { periodText } from "../leaveText";
import type { MailResult } from "../mail";
import { cutsOf, dueOf, LEAVE_CLOSED, leaveBook, leaveBooks, lotsOf, needsStart, offDays, type LeaveBook } from "./leave";

export const PAPER_GONE = "문서가 없습니다. 화면을 새로 불러와 주세요.";
export const PROMO_CHANGED = "그사이 보낼 직원이나 남은 연차가 바뀌었습니다. 다시 확인한 뒤 보내 주세요.";

export type Paper = {
  id: number; neo_id: string; name: string; team: string; hire_date: string; grp: PromoGroup; expires: string; step: PromoStep; doc_year: number | null; doc_no: number | null;
  granted_q: number; used_q: number; q: number; ceo_name: string; sent_at: string | null; by_name: string; mail: "" | MailResult; /** 마지막으로 메일을 보내기 시작한 때(초까지) */ mail_at: string | null; read_at: string | null; given_date: string | null;
  plan_at: string | null; plan_name: string | null; check_at: string | null; check_name: string | null; rev: number;
};
const D = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d') ${c}`, T = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i') ${c}`;
const COLS = `id, neo_id, name, team, ${D("hire_date")}, grp, ${D("expires")}, step, doc_year, doc_no, granted_q, used_q, q, ceo_name, ${T("sent_at")}, by_name, mail, DATE_FORMAT(mail_at, '%Y-%m-%d %H:%i:%s') mail_at, ${T("read_at")}, ${D("given_date")},
  ${T("plan_at")}, plan_name, ${T("check_at")}, check_name, rev`;
const PAPER_VER = ["rev"];
export const paperVer = (p: Paper) => verOf(p, PAPER_VER);

/** 받은 날: 인트라넷에서 확인한 날이나 종이로 서명받은 날. 먼저 받은 것 하나만 적힌다(readPaper·givePaper). 아직이면 null */
export const gotDate = (p: Pick<Paper, "read_at" | "given_date">): string | null => p.read_at?.slice(0, 10) ?? p.given_date;

/* ───── 읽기 ───── */

export type FullPaper = Paper & {
  days: DayState[];
  /** 같은 묶음에서 보낸 다른 차수. 보내지 않은 2차는 없는 것과 같다: 정해 둔 날짜가 직원 화면에 보이거나 계획서를 막지 않게 */ other: (Paper & { days: DayState[] }) | null;
};
async function withDays(list: Paper[], c: Db, today: string, books?: (id: string) => LeaveBook): Promise<FullPaper[]> {
  if (!list.length) return [];
  const book = books ?? (await leaveBooks([...new Set(list.map((p) => p.neo_id))], c)), days = new Map<number, Use[]>();
  for (const d of await rows<Use & { paper_id: number }>(`SELECT paper_id, DATE_FORMAT(day, '%Y-%m-%d') date, q FROM app_leave_paper_day WHERE paper_id IN (?) ORDER BY day`, [list.map((p) => p.id)], c))
    days.set(d.paper_id, [...(days.get(d.paper_id) ?? []), { date: d.date, q: d.q }]);
  const set = [...days.values()].flat().map((d) => d.date).sort(), off = set.length ? await offDays(set[0], set[set.length - 1], c) : new Set<string>();
  const key = (p: Paper, step: number) => `${nameKey(p.neo_id)}|${p.grp}|${p.expires}|${step}`;
  const all = new Map(list.map((p) => [key(p, p.step), { ...p, days: dayStates(days.get(p.id) ?? [], book(p.neo_id).taken, today, off) }]));
  return [...all.values()].map((p) => { const o = all.get(key(p, 3 - p.step)); return { ...p, other: o?.sent_at ? o : null }; });
}
/** 한 묶음의 문서(1차·2차)를 함께 읽는다 */
export async function getPaper(id: number, c: Db = pool(), today = kstTodayIso()): Promise<FullPaper | undefined> {
  const list = await rows<Paper>(`SELECT ${COLS} FROM app_leave_paper WHERE (neo_id, grp, expires) IN (SELECT neo_id, grp, expires FROM app_leave_paper WHERE id = ?)`, [id], c);
  return (await withDays(list, c, today)).find((p) => p.id === id);
}
const papersOf = async (neoId: string, c: Db, today: string) => withDays(await rows<Paper>(`SELECT ${COLS} FROM app_leave_paper WHERE neo_id = ? ORDER BY id`, [neoId], c), c, today);
/** 이 직원의 다른 문서들이 이미 정한 날. 같은 날을 두 문서에 정하지 않는다 */
const setDays = (list: readonly FullPaper[], not: (p: FullPaper) => boolean) => list.flatMap((p) => (not(p) ? [] : p.days.map((d) => d.date)));
/** 볼 수 있는가: 관리팀, 또는 보낸 문서를 받은 본인 */
export const seesPaper = (me: Member, p: Paper) => isAdminTeam(me) || (!!p.sent_at && sameId(me.neo_id, p.neo_id));

/** 남은 연차와 같은 줄(lotsOf)로 센다. 부여 전인 것을 빼면 거기서 나간 날이 정기분의 사용으로 적힌다. 내년에 부여할 것은 아직 촉진할 것이 아니다 */
const setsOf = (b: LeaveBook, today: string): PromoSet[] =>
  b.hire_date ? promoSets(b.hire_date, b.start_date, lotsOf(b, today).filter((l) => l.id > 0 || l.from <= today), [...cutsOf(b), ...usesOf(b.taken, "승인")]) : [];
const leftOf = (b: LeaveBook, p: Pick<Paper, "grp" | "expires">, today: string) => setsOf(b, today).find((s) => s.grp === p.grp && s.expires === p.expires)?.left ?? 0;
/** 직원이 계획서로 정할 수 있는 몫: 지금 남은 연차에서 회사가 이미 정한 날을 뺀 것 */
const planRoom = (b: LeaveBook, p: FullPaper, today: string) => leftOf(b, p, today) - (p.other ? openOf(p.other.days) : 0);

export type PromoRow = PromoSet & {
  neo_no: number; neo_id: string; name: string; team: string; hire_date: string; window: PromoWindow;
  /** 1차: 사용하지 않은 연차, 2차: 정하지 않은 연차 */ q: number;
  /** 화면에서 본 것. 보낼 때 다르면 멈춘다 */ seen: string;
  /** 아직 부여하지 않은 연차가 있다: 부여한 뒤에 보낸다 */ due: boolean; /** 그 까닭이 시작할 때 남은 연차를 입력하지 않은 것이다 */ blank: boolean;
  /** 2차만 */ first?: FullPaper; draft?: Paper; picked: DayState[]; ready: boolean;
};
export const rowKey = (r: Pick<PromoRow, "neo_no" | "grp" | "expires">) => `${r.neo_no}|${r.grp}|${r.expires}`;
const yearOf = (iso: string) => yearOfDate(iso)!;
/** 그해와 다음 해의 쉬는 날 */
const offAround = (iso: string, c: Db) => offDays(`${yearOf(iso)}-01-01`, `${yearOf(iso) + 1}-12-31`, c);
export type PromoSide = { rows: PromoRow[]; window: PromoWindow; /** 기한이 지나 보내지 못한 직원 */ missed: PromoRow[] };
type LeaveBooks = Awaited<ReturnType<typeof leaveBooks>>;
export type PromoBoard = { first: PromoSide; second: PromoSide; off: string[] };

/** 지금 보낼 직원. 대표와 로그인을 막은 계정은 뺀다. only: 한 직원만, known: 이미 읽은 장부(모든 직원) */
export async function promoBoard(c: Db = pool(), today = kstTodayIso(), only?: number, known?: LeaveBooks): Promise<PromoBoard> {
  const y = yearOf(today), off = await offAround(today, c);
  const members = await rows<Pick<Member, "neo_no" | "neo_id" | "neo_name" | "neo_subteam">>(
    `SELECT M.neo_no, M.neo_id, M.neo_name, M.neo_subteam FROM fone_member M WHERE ${activeSql("M.")} AND NOT ${ceoTeamSql("M.neo_subteam")}${only ? " AND M.neo_no = ?" : ""} ORDER BY M.neo_subteam, M.neo_name, M.neo_no`, only ? [only] : [], c);
  const ids = members.map((m) => m.neo_id), books = known ?? (await leaveBooks(ids, c));
  const papers = ids.length ? await withDays(await rows<Paper>(`SELECT ${COLS} FROM app_leave_paper WHERE expires >= ? AND neo_id IN (?)`, [today, ids], c), c, today, books) : [];
  const at = new Map(papers.map((p) => [`${nameKey(p.neo_id)}|${p.grp}|${p.expires}|${p.step}`, p]));
  const one = { rows: [] as PromoRow[], missed: [] as PromoRow[], soon: [] as PromoWindow[] }, two = { rows: [] as PromoRow[], missed: [] as PromoRow[], soon: [] as PromoWindow[] };
  const put = (side: typeof one, r: PromoRow) => { if (inWindow(r.window, today)) side.rows.push(r); else if (today > r.window.to) side.missed.push(r); else side.soon.push(r.window); };
  for (const m of members) {
    const b = books(m.neo_id), sets = setsOf(b, today), dues = dueOf(b, today).map(dueSet), hit = (s: Pick<PromoSet, "grp" | "expires">) => (d: typeof s) => d.grp === s.grp && d.expires === s.expires;
    // 하나도 부여하지 않은 묶음은 장부에 없다: 말없이 지나가지 않게 함께 보인다
    for (const d of dues) if (!sets.some(hit(d))) sets.push({ ...d, granted: 0, left: 0 });
    // 부여할 것이 하나라도 있으면 그 직원의 문서는 1차·2차 모두 부여한 뒤에 보낸다: 문서의 부여·사용 일수는 관리팀이 확인한 장부로 적는다
    const due = dues.length > 0;
    for (const s of sets) {
      if (s.expires < today || (s.left <= 0 && !dues.some(hit(s)))) continue;
      const k = `${nameKey(m.neo_id)}|${s.grp}|${s.expires}|`, first = at.get(`${k}1`), draft = at.get(`${k}2`);
      const base = { ...s, neo_no: m.neo_no, neo_id: m.neo_id, name: m.neo_name ?? "", team: roleOf(m as Member).team, hire_date: b.hire_date!, due, blank: needsStart(b, today) };
      if (!first) { put(one, { ...base, window: firstWindow(s.grp, s.expires, off), q: s.left, seen: verJoin([String(s.left)]), picked: [], ready: !due }); continue; }
      if (draft?.sent_at) continue;
      const q = undecided(s.left, first.days), got = gotDate(first), w = secondWindow(s.grp, s.expires, got ?? first.sent_at!.slice(0, 10), off);
      if (!q) continue;
      // 받지 않은 문서는 10일이 시작되지 않았다: 종이로 전달하고 받은 날을 적은 뒤에 2차 대상이 된다. 기한만 지난다
      if (!got) { if (today > w.to) two.missed.push({ ...base, window: w, q, seen: "", picked: [], ready: false }); else two.soon.push(w); continue; }
      const picked = draft?.days ?? [], busy = new Set([...busyDays(b.taken), ...setDays(papers, (p) => !sameId(p.neo_id, m.neo_id) || p.id === draft?.id)]);
      const ready = !due && picked.length > 0 && picked.reduce((n, d) => n + d.q, 0) === q && picked.every((d) => d.date > today && !busy.has(d.date) && !off.has(d.date));
      put(two, { ...base, window: w, q, seen: verJoin([String(q), ...picked.map((d) => `${d.date}=${d.q}`)]), first, draft, picked, ready });
    }
  }
  // 상자 머리의 기간: 지금 보낼 것 가운데 먼저 끝나는 것, 없으면 다음에 시작하는 것, 그것도 없으면 정기분의 다음 때
  const reg = (yy: number) => firstWindow("정기", `${yy}-12-31`, off), next = today <= reg(y).to ? reg(y) : reg(y + 1);
  const end = yearOf(next.from), pick = (s: typeof one, or: PromoWindow) => [...s.rows.map((r) => r.window)].sort((a, b) => a.to.localeCompare(b.to))[0] ?? [...s.soon].sort((a, b) => a.from.localeCompare(b.from))[0] ?? or;
  const side = (s: typeof one, or: PromoWindow): PromoSide => ({ rows: s.rows, missed: s.missed, window: pick(s, or) });
  return { first: side(one, next), second: side(two, secondWindow("정기", `${end}-12-31`, next.from, off)), off: [...off] };
}
/** 「사용촉진」 탭의 숫자: 지금 보낼 문서의 수. 1차는 부여 전이면 세지 않는다(부여할 것은 직원별 연차가 알린다). 2차는 발송 기한이 정해져 있어 부여가 남아 막힌 것도 센다. 메뉴가 열려 있는 화면에서만 부른다 */
export const promoCount = async (c: Db = pool(), today = kstTodayIso(), known?: LeaveBooks) => { const b = await promoBoard(c, today, undefined, known); return b.first.rows.filter((r) => !r.due).length + b.second.rows.length; };

/** next: 다음 할 일 칸. 관리팀이 지금 할 일이 먼저다: 발송 기한이 있는 「2차 발송」, 직원이 낸(다시 낸) 계획서의 확인, 그다음이 직원을 기다리는 것. reply: 회신 기한, late: 정하지 않은 채 그 기한이 지났는가 */
export type SentPaper = FullPaper & { undecided: number; missed: number; planQ: number; next: "" | "종이로 전달" | "사용계획서 확인" | "제출 대기" | "2차 발송" | "날짜 변경 대기" | "기한 지남"; reply: string | null; late: boolean };
const reading = (p: FullPaper, b: LeaveBook, today: string): SentPaper => {
  const got = gotDate(p), reply = got && p.step === 1 ? replyBy(got) : null, und = p.step === 1 && !p.other ? undecided(leftOf(b, p, today), p.days) : 0, live = p.expires >= today;
  const missed = p.days.reduce((n, d) => n + (d.state === "미사용" ? d.q - d.used : 0), 0), planQ = p.days.reduce((n, d) => n + d.q, 0);
  const waiting = !!reply && und > 0 && today <= reply, second = !!got && und > 0 && !waiting && today <= secondWindow(p.grp, p.expires, got).to;
  const next = !live ? "" : !got ? "종이로 전달" : second ? "2차 발송" : p.step === 1 && p.plan_at && !p.check_at ? "사용계획서 확인" : waiting ? "제출 대기" : und ? "기한 지남" : missed && p.step === 1 ? "날짜 변경 대기" : "";
  return { ...p, undecided: und, missed, planQ, next, reply, late: und > 0 && !!reply && today > reply };
};
/** 보낸 문서: 나중에 보낸 것부터 */
export async function sentPapers(year: number, c: Db = pool(), today = kstTodayIso()): Promise<SentPaper[]> {
  // 해를 넘겨 이어지는 묶음도 있으므로 1차·2차를 묶음째 읽고, 그해 보낸 것만 남긴다
  const list = await rows<Paper>(`SELECT ${COLS} FROM app_leave_paper WHERE expires BETWEEN ? AND ?`, [`${year}-01-01`, `${year + 1}-12-31`], c);
  const books = await leaveBooks([...new Set(list.map((p) => p.neo_id))], c);
  return (await withDays(list, c, today, books)).filter((p) => p.doc_year === year).map((p) => reading(p, books(p.neo_id), today)).sort((a, b) => b.doc_no! - a.doc_no!);
}
/** 직원이 낸 사용계획서 가운데 관리팀이 확인할 것의 수: 보낸 문서 목록의 「사용계획서 확인」과 같은 것(보낸 해와 관계없이) */
export async function plansToCheck(c: Db = pool(), today = kstTodayIso()): Promise<number> {
  const list = await rows<Paper>(`SELECT ${COLS} FROM app_leave_paper WHERE (neo_id, grp, expires) IN (SELECT neo_id, grp, expires FROM app_leave_paper WHERE step = 1 AND expires >= ? AND plan_at IS NOT NULL AND check_at IS NULL)`, [today], c);
  const books = await leaveBooks([...new Set(list.map((p) => p.neo_id))], c);
  return (await withDays(list, c, today, books)).filter((p) => p.sent_at && reading(p, books(p.neo_id), today).next === "사용계획서 확인").length;
}
/** 본인이 받고 아직 확인하지 않은 문서의 수(연차 화면의 「확인」) */
export const unreadPapers = async (me: Pick<Member, "neo_id">, c: Db = pool(), today = kstTodayIso()): Promise<number> =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_leave_paper WHERE neo_id = ? AND sent_at IS NOT NULL AND expires >= ? AND read_at IS NULL AND given_date IS NULL", [me.neo_id, today], c))?.n ?? 0);
export const paperYears = async (c: Db = pool()) => (await rows<{ y: number }>("SELECT DISTINCT doc_year y FROM app_leave_paper WHERE doc_year IS NOT NULL ORDER BY y DESC", [], c)).map((r) => Number(r.y));

/** 받은 문서에 정한 날 가운데 아직 신청하지 않은 것. 받음을 확인하기 전에는 확인이 먼저다 */
const asksOf = (p: FullPaper, b: LeaveBook, off: ReadonlySet<string>, today: string): AskSpan[] =>
  gotDate(p) ? askSpans(p.days, new Set(b.taken.map((t) => t.day)), off).filter((s) => s.from >= leaveSpan(today).min) : [];
/** 문서 한 장의 화면에 필요한 것. rule: 계획서를 쓸 수 있으면 고를 수 있는 날(못 쓰면 null). asks: 그 날짜로 신청할 수 있는 것 */
export type PaperPage = { paper: SentPaper; rule: PickRule | null; off: Set<string>; asks: AskSpan[] };
export async function paperPage(id: number, c: Db = pool(), today = kstTodayIso()): Promise<PaperPage | null> {
  const p = await getPaper(id, c, today);
  if (!p?.sent_at) return null;
  const b = await leaveBook(p.neo_id, c), off = await offAround(p.sent_at, c);
  return { paper: reading(p, b, today), rule: await planRule(p, b, off, today, c), off, asks: asksOf(p, b, off, today) };
}
async function planRule(p: FullPaper, b: LeaveBook, off: ReadonlySet<string>, today: string, c: Db): Promise<PickRule | null> {
  const waiting = heldDays(p.days, new Set(busyDays(b.taken))).filter((h) => !p.days.some((d) => d.date === h.date && d.used)).reduce((n, d) => n + d.q, 0);
  const limit = p.step === 1 && p.expires >= today && gotDate(p) ? planRoom(b, p, today) - waiting : 0;
  if (limit <= 0) return null;
  return { min: today, max: p.expires, off: [...off], busy: [...busyDays(b.taken), ...setDays(await papersOf(p.neo_id, c, today), (x) => x.id === p.id || !x.sent_at)], limit, all: false };
}
/** 본인이 할 일이 있는 문서: 확인하지 않은 것, 날짜를 정하지 않은 것, 못 쉰 날이 있는 것, 정한 날로 신청할 것 */
export async function myPapers(me: Pick<Member, "neo_id">, c: Db = pool(), today = kstTodayIso()): Promise<(SentPaper & { asks: AskSpan[] })[]> {
  const list = (await papersOf(me.neo_id, c, today)).filter((p) => p.sent_at && p.expires >= today);
  if (!list.length) return [];
  const b = await leaveBook(me.neo_id, c), off = await offAround(today, c);
  return list.map((p) => ({ ...reading(p, b, today), asks: asksOf(p, b, off, today) }));
}

export type PlanDay = { paper_id: number; from: string; to: string; q: number; /** 이름은 leavePromo.PLAN_DAY_NAME */ step: PromoStep; state: DayState["state"] };
/** 캘린더에 본인에게만 보이는 사용계획서 날과 회사 지정일. 다른 직원의 것은 읽는 길을 두지 않는다 */
export async function planDaysIn(me: Pick<Member, "neo_id">, from: string, to: string, c: Db = pool(), today = kstTodayIso()): Promise<PlanDay[]> {
  const off = await offDays(from, to, c);
  return (await papersOf(me.neo_id, c, today)).filter((p) => p.sent_at).flatMap((p) =>
    spansOf(p.days.filter((d) => from <= d.date && d.date <= to), off).map((s) => ({ paper_id: p.id, from: s.from, to: s.to, q: s.q, step: p.step, state: s.state as DayState["state"] })));
}

/** 변경 기록에 적는 모양 */
export const paperLog = (p: FullPaper) => ({
  name: p.name, doc: PAPER_TITLE[p.step], doc_no: docNo(p) || null, days: daysText(p.q), to_date: p.expires, read_at: p.read_at, given_date: p.given_date,
  plan: spansOf(p.days).map((s) => periodText(s.from, s.to)).join(", ") || null, plan_name: p.plan_name, check_name: p.check_name,
});

/** 문서 끝에 적는 대표 이름 */
export const ceoName = async (c: Db = pool()) =>
  (await one<{ neo_name: string | null }>(`SELECT neo_name FROM fone_member M WHERE ${activeSql("M.")} AND ${ceoTeamSql("M.neo_subteam")} ORDER BY neo_no LIMIT 1`, [], c))?.neo_name ?? "";

/* ───── 쓰기 ───── */

type Also<T> = (c: PoolConnection, x: T) => Promise<unknown>;
type Change = { before: FullPaper | null; after: FullPaper };
const write = <T>(fn: (c: PoolConnection) => Promise<T>) => inMenuLock("leave", async (c, open) => {
  if (!open) throw new FormError(LEAVE_CLOSED);
  return fn(c);
});
const adminOnly = (me: Member) => { if (!isAdminTeam(me)) throw new FormError("관리팀만 할 수 있습니다."); };
const stamp = (today: string) => `${today}${nowKst().slice(10)}`;
const putDays = async (c: Db, id: number, days: readonly Use[]) => {
  await exec("DELETE FROM app_leave_paper_day WHERE paper_id = ?", [id], c);
  if (days.length) await exec("INSERT INTO app_leave_paper_day (paper_id, day, q) VALUES ?", [days.map((d) => [id, d.date, d.q])], c);
};
const locked = async (c: PoolConnection, id: number, seen: string | null, today: string): Promise<FullPaper> => {
  if (seen !== null) await lockFresh<Paper>(c, { table: "app_leave_paper", key: "id", id, seen, keys: PAPER_VER, gone: PAPER_GONE, cols: COLS });
  const p = await getPaper(id, c, today);
  if (!p?.sent_at) throw new FormError(PAPER_GONE);
  return p;
};

export type PromoPick = { neo_no: number; grp: string; expires: string; seen: string };
export const parsePick = (v: string): PromoPick => { const [no, grp = "", expires = "", seen = ""] = v.split("|"); return { neo_no: Number(no) || 0, grp, expires, seen }; };
const same = (r: PromoRow, p: PromoPick) => r.neo_no === p.neo_no && r.grp === p.grp && r.expires === p.expires;

/**
 * 그해 마지막 문서번호. DB 되살리기나 전환으로 문서가 사라져도 종이와 메일은 직원에게 남아 있다.
 * 보낸 문서의 번호는 변경 기록에 남으므로(되살릴 때 다시 넣고, 전환 때도 비우지 않는다) 함께 보아 같은 번호를 다시 쓰지 않는다.
 * 문서번호 칸(doc_no)만 읽는다: 사유·메모에 사람이 적은 번호는 세지 않는다(JSON 글자 안의 따옴표는 \" 라 칸 이름으로 읽히지 않는다)
 */
async function lastDocNo(year: number, c: Db): Promise<number> {
  const kept = await one<{ n: number | null }>("SELECT MAX(doc_no) n FROM app_leave_paper WHERE doc_year = ?", [year], c), head = docPrefix(year);
  const lost = await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'leave' AND detail LIKE ?", [`%"doc_no":%${head}%`], c);
  return Math.max(Number(kept?.n ?? 0), ...lost.flatMap((r) => [...r.detail.matchAll(new RegExp(`"doc_no":(?:\\["[^"]*",)?"${head}(\\d+)"`, "g"))].map((m) => Number(m[1]))));
}
/**
 * 고른 직원에게 1차 또는 2차를 보낸다. 하나라도 화면에서 본 것과 다르면 아무것도 보내지 않는다.
 * 이미 보낸 직원은 건너뛴다(두 번 누름·다른 관리팀이 먼저 누름). 돌려주는 값: 새로 보낸 문서
 */
export async function sendPapers(me: Member, step: PromoStep, picks: readonly PromoPick[], alsoDo: Also<Change>, today = kstTodayIso()): Promise<{ sent: FullPaper[]; already: number }> {
  adminOnly(me);
  if (!picks.length) throw new FormError("보낼 직원을 선택해 주세요.");
  return write(async (c) => {
    const b = await promoBoard(c, today), list = (step === 1 ? b.first : b.second).rows, go: PromoRow[] = [];
    let already = 0;
    for (const p of picks) {
      const r = list.find((x) => same(x, p));
      if (r && r.seen === p.seen && r.ready) go.push(r);
      else if (!r && (await one("SELECT P.id FROM app_leave_paper P JOIN fone_member M ON M.neo_id = P.neo_id WHERE M.neo_no = ? AND P.grp = ? AND P.expires = ? AND P.step = ? AND P.sent_at IS NOT NULL", [p.neo_no, p.grp, p.expires, step], c))) already++;
      else throw new FormError(PROMO_CHANGED);
    }
    const year = yearOf(today), now = stamp(today), sent: FullPaper[] = [];
    let no = await lastDocNo(year, c);
    const ceo = await ceoName(c);
    for (const r of go) {
      const before = r.draft ? (await getPaper(r.draft.id, c, today))! : null;
      const v = [r.name, r.team, r.hire_date, year, ++no, r.granted, r.granted - r.left, r.q, ceo, now, nowKst(), me.neo_id, me.neo_name ?? ""];
      const id = r.draft
        ? (await exec("UPDATE app_leave_paper SET name = ?, team = ?, hire_date = ?, doc_year = ?, doc_no = ?, granted_q = ?, used_q = ?, q = ?, ceo_name = ?, sent_at = ?, mail_at = ?, by_id = ?, by_name = ?, rev = rev + 1 WHERE id = ?", [...v, r.draft.id], c), r.draft.id)
        : (await exec("INSERT INTO app_leave_paper (name, team, hire_date, doc_year, doc_no, granted_q, used_q, q, ceo_name, sent_at, mail_at, by_id, by_name, neo_id, grp, expires, step) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [...v, r.neo_id, r.grp, r.expires, step], c)).insertId;
      const p = (await getPaper(id, c, today))!;
      await alsoDo(c, { before, after: p });
      sent.push(p);
    }
    return { sent, already };
  });
}

/** 2차에 적을, 회사가 정한 날. 정하지 않은 연차를 남김없이 정한다. 보내기 전에는 다시 정할 수 있다 */
export async function saveCompanyDays(me: Member, pick: PromoPick, spans: readonly Span[], alsoDo: Also<Change>, today = kstTodayIso()): Promise<void> {
  adminOnly(me);
  await write(async (c) => {
    const b = await promoBoard(c, today, pick.neo_no), r = b.second.rows.find((x) => same(x, pick));
    if (!r || r.due || r.seen !== pick.seen) throw new FormError("그사이 정하지 않은 연차나 날짜가 바뀌었습니다. 다시 확인해 주세요.");
    const days = pickDays(spans, await companyRule(r, b.off, c, today));
    if (typeof days === "string") throw new FormError(days);
    const before = r.draft ? (await getPaper(r.draft.id, c, today))! : null;
    const id = r.draft?.id ?? (await exec("INSERT INTO app_leave_paper (neo_id, name, team, hire_date, grp, expires, step, q, by_id, by_name) VALUES (?,?,?,?,?,?,2,?,?,?)", [r.neo_id, r.name, r.team, r.hire_date, r.grp, r.expires, r.q, me.neo_id, me.neo_name ?? ""], c)).insertId;
    await exec("UPDATE app_leave_paper SET q = ?, rev = rev + 1 WHERE id = ?", [r.q, id], c);
    await putDays(c, id, days);
    await alsoDo(c, { before, after: (await getPaper(id, c, today))! });
  });
}
export async function companyRule(r: PromoRow, off: readonly string[], c: Db = pool(), today = kstTodayIso()): Promise<PickRule> {
  return { min: addDaysIso(today, 1), max: r.expires, off, busy: [...busyDays((await leaveBook(r.neo_id, c)).taken), ...setDays(await papersOf(r.neo_id, c, today), (p) => p.id === r.draft?.id)], limit: r.q, all: true };
}

/** 메일 결과. 발송은 저장 뒤라 따로 적는다. 한 번 간 메일은 겹쳐 보낸 다른 메일의 실패로 바꾸지 않는다 */
export const noteMail = (id: number, r: MailResult) => exec("UPDATE app_leave_paper SET mail = ? WHERE id = ? AND mail <> 'sent'", [r, id]);
/** 보내는 중: 결과가 아직 없고 시작한 지 MAIL_WAIT_MS 안이다. 그보다 지났으면 보내다 끊긴 것으로 보아 「메일 확인 안 됨」이고 다시 보낼 수 있다 */
export const mailing = (p: Pick<Paper, "mail" | "mail_at">): boolean => p.mail === "" && !!p.mail_at && p.mail_at > nowKst(new Date(Date.now() - MAIL_WAIT_MS));
/**
 * 메일 한 통을 보내기 바로 앞에 부른다. 저장할 때(sendPapers·claimMail) 맡은 것이 아직 내 것이면 시작한 때를 지금으로 고친다.
 * 여러 명에게 차례로 보내다 앞 메일이 늦어져 그사이 다른 관리팀이 다시 보내기를 눌렀으면 false: 여기서는 보내지 않는다
 */
export const beginMail = async (p: Pick<Paper, "id" | "mail_at">): Promise<boolean> =>
  (await exec("UPDATE app_leave_paper SET mail_at = ? WHERE id = ? AND mail = '' AND mail_at = ?", [nowKst(), p.id, p.mail_at], pool())).affectedRows > 0;
const MAIL_VER = ["mail", "mail_at"];
/** 「메일 다시 보내기」의 지문 */
export const mailVer = (p: Paper) => verOf(p, MAIL_VER);
export const MAIL_BUSY = "메일을 보내는 중입니다. 잠시 뒤 결과를 확인해 주세요.";
/**
 * 메일을 다시 보내기 전에 맡는다. 같은 화면에서 두 번 누르거나 두 관리팀이 함께 눌러도, 첫 발송이 아직 끝나지 않았어도 한 통만 보내게 한다.
 * 맡으면 결과를 비우고 시작한 때를 적는다: 보내다 끊기면 MAIL_WAIT_MS 뒤 「메일 확인 안 됨」이 되어 다시 보낼 수 있다
 */
export async function claimMail(me: Member, id: number, seen: string, alsoDo: Also<Change>, today = kstTodayIso()): Promise<FullPaper> {
  adminOnly(me);
  return write(async (c) => {
    await lockFresh<Paper>(c, { table: "app_leave_paper", key: "id", id, seen, keys: MAIL_VER, gone: PAPER_GONE, cols: COLS, stale: MAIL_BUSY,
      open: (p) => { if (!p.sent_at) throw new FormError(PAPER_GONE); if (p.mail === "sent") throw new FormError("이미 메일을 보냈습니다."); if (mailing(p)) throw new FormError(MAIL_BUSY); } });
    const before = (await getPaper(id, c, today))!;
    await exec("UPDATE app_leave_paper SET mail = '', mail_at = ? WHERE id = ?", [nowKst(), id], c);
    const after = (await getPaper(id, c, today))!;
    await alsoDo(c, { before, after });
    return after;
  });
}

/** 받음 확인. 본인만 하고, 처음 받은 때를 그대로 둔다(종이로 먼저 받았으면 그날이다). 돌려주는 값: 이번에 확인했는가 */
export async function readPaper(me: Member, id: number, alsoDo: Also<Change>, today = kstTodayIso()): Promise<boolean> {
  return write(async (c) => {
    const before = await locked(c, id, null, today);
    if (!sameId(me.neo_id, before.neo_id)) throw new FormError(PAPER_GONE);
    if (gotDate(before)) return false;
    await exec("UPDATE app_leave_paper SET read_at = ?, rev = rev + 1 WHERE id = ?", [stamp(today), id], c);
    await alsoDo(c, { before, after: (await getPaper(id, c, today))! });
    return true;
  });
}
/** 종이로 전달하고 서명받은 날. 인트라넷에서 확인했으면 적지 않는다 */
export async function givePaper(me: Member, id: number, date: string, seen: string, alsoDo: Also<Change>, today = kstTodayIso()): Promise<void> {
  adminOnly(me);
  await write(async (c) => {
    const before = await locked(c, id, seen, today);
    if (before.read_at) throw new FormError("직원이 인트라넷에서 이미 확인했습니다.");
    if (date < before.sent_at!.slice(0, 10) || date > today) throw new FormError("보낸 날부터 오늘까지의 날짜를 입력해 주세요.");
    await exec("UPDATE app_leave_paper SET given_date = ?, given_id = ?, rev = rev + 1 WHERE id = ?", [date, me.neo_id, id], c);
    await alsoDo(c, { before, after: (await getPaper(id, c, today))! });
  });
}
/** 종이로 전달한 직원의 계획서는 관리팀이 종이를 보고 입력한다 */
export const canPlan = (me: Member, p: Paper) => sameId(me.neo_id, p.neo_id) || (isAdminTeam(me) && !!p.given_date);
/** 사용계획서 제출과 날짜 변경. 연차 신청은 만들지 않는다 */
export async function submitPlan(me: Member, id: number, spans: readonly Span[], seen: string, alsoDo: Also<Change>, today = kstTodayIso()): Promise<void> {
  if (isCeo(me)) throw new FormError(PAPER_GONE);
  await write(async (c) => {
    const before = await locked(c, id, seen, today);
    if (!canPlan(me, before)) throw new FormError(PAPER_GONE);
    if (before.step !== 1) throw new FormError("이 문서에는 회사가 날짜를 정했습니다.");
    if (!gotDate(before)) throw new FormError("받은 문서를 먼저 확인해 주세요.");
    const b = await leaveBook(before.neo_id, c), rule = await planRule(before, b, await offAround(today, c), today, c);
    if (!rule) throw new FormError("정할 수 있는 연차가 없습니다.");
    const days = pickDays(spans, rule);
    if (typeof days === "string") throw new FormError(days);
    await putDays(c, id, mergePlan(before.days, days, rule.limit, heldDays(before.days, new Set(busyDays(b.taken)))));
    await exec("UPDATE app_leave_paper SET plan_at = ?, plan_id = ?, plan_name = ?, check_at = NULL, check_id = NULL, check_name = NULL, rev = rev + 1 WHERE id = ?", [stamp(today), me.neo_id, me.neo_name ?? "", id], c);
    await alsoDo(c, { before, after: (await getPaper(id, c, today))! });
  });
}
/** 관리팀의 계획서 확인. 본 뒤 날짜가 바뀌었으면 다시 보게 한다. 돌려주는 값: 이번에 확인했는가 */
export async function checkPlan(me: Member, id: number, seen: string, alsoDo: Also<Change>, today = kstTodayIso()): Promise<boolean> {
  adminOnly(me);
  return write(async (c) => {
    const now = await locked(c, id, null, today);
    if (now.check_at) return false;
    const before = await locked(c, id, seen, today);
    if (!before.plan_at) throw new FormError(`제출한 ${PLAN_TITLE}가 없습니다.`);
    await exec("UPDATE app_leave_paper SET check_at = ?, check_id = ?, check_name = ?, rev = rev + 1 WHERE id = ?", [stamp(today), me.neo_id, me.neo_name ?? "", id], c);
    await alsoDo(c, { before, after: (await getPaper(id, c, today))! });
    return true;
  });
}
