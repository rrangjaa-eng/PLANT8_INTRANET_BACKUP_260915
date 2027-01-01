/**
 * 휴일을 추가·수정·삭제할 때 그날이 든 신청의 사용 일수를 다시 센다(27번). 세는 규칙은 leaveRules.recount.
 * 일수는 신청한 때의 휴일로 세어 적어 두므로(app_leave_day), 그 휴일이 바뀌는 곳(repo/calendar)이 같은 저장에서 다시 세어야 한다.
 * 저장은 연차 잠금(settings.menuLock)을 잡은 트랜잭션 안에서 부른다: 세는 사이 새 신청이 예전 휴일로 저장되지 않는다.
 */
import { exec, nowKst, rows, type Db } from "../db";
import { addDaysIso, kstTodayIso } from "../dates";
import { FormError } from "../form";
import { PAPER_TITLE, type PromoStep } from "../leavePromo";
import { daysText, isWorkDay, kindLabel, LEAVE_KINDS, movedLeft, recount, settle, sheetOf, usesOf, type Basis, type Counted, type Lot, type Use } from "../leaveRules";
import { periodText } from "../leaveText";
import { nameKey, sameId } from "../roles";
import { verJoin } from "../ver";
import { basisFor, cutsOf, factsOf, getLeave, keepBasis, leaveBooks, lotsOf, needsBasis, offDays, REQ_COLS, shortOf, type LeaveBook, type LeaveRequest } from "./leave";

export type Range = { start_date: string; end_date: string } | null;
/** basis: 신청한 때 남은 연차를 센 바탕(leaveRules.movedLeft). 연차에서도 병가에서도 나가지 않는 구분은 null. r.id 가 0 이면 병가 한 번에서 새로 나뉘는 건이고 twin 이 그 짝이 된 신청이다 */
type Hit = { twin?: number; r: LeaveRequest; was: Counted; now: Counted; basis: Basis | null };
/** 일수가 바뀌는 신청인가. 날은 그대로이고 적어 둔 몫(gone)이나 보이는 기간만 바뀌는 건은 저장만 하고 확인 창과 변경 기록에는 적지 않는다 */
const moves = (h: Hit) => JSON.stringify(h.was.days) !== JSON.stringify(h.now.days);
/** hits: 다시 적을 신청, papers: 바뀌는 날을 적어 보낸 사용촉진 문서, key: 확인 창에서 본 것의 지문(바뀌는 것이 없으면 "") */
export type HolidayEffect = { hits: Hit[]; papers: { name: string; step: PromoStep; day: string }[]; key: string };
export const RECOUNT_STALE = "휴일이 바뀌면 사용 일수가 바뀌는 신청이 있습니다. 다시 저장해 바뀌는 일수를 확인해 주세요.";

const inRange = (r: Range) => { const out: string[] = []; if (r) for (let d = r.start_date; d <= r.end_date; d = addDaysIso(d, 1)) out.push(d); return out; };

/** 휴일을 was 에서 now 로 바꾸면(추가면 was 가, 삭제면 now 가 null) 무엇이 바뀌는가. id: 바꾸는 일정 번호. 다른 휴일과 겹치는 날은 바뀌지 않는다 */
export async function holidayEffect(was: Range, now: Range, id: number, c: Db, today = kstTodayIso()): Promise<HolidayEffect> {
  const all = [...inRange(was), ...inRange(now)].sort(), none: HolidayEffect = { hits: [], papers: [], key: "" };
  if (!all.length) return none;
  const others = await offDays(all[0], all[all.length - 1], c, id), before = new Set([...others, ...inRange(was)]), after = new Set([...others, ...inRange(now)]);
  const days = [...new Set(all)].filter((d) => before.has(d) !== after.has(d) && isWorkDay(d));
  if (!days.length) return none;
  const [a, b] = [days[0], days[days.length - 1]];
  // 함께 신청한 건은 신청한 기간 하나로 본다
  const who = await rows<{ neo_id: string }>("SELECT DISTINCT neo_id FROM app_leave_request WHERE status IN ('대기', '승인') AND COALESCE(ask_from, start_date) <= ? AND COALESCE(ask_to, end_date) >= ?", [b, a], c);
  const ids = who.map((x) => x.neo_id), hits: Hit[] = [], lacks: string[] = [], blanks: string[] = [];
  if (ids.length) {
    const list = await rows<LeaveRequest & { ask_id: number; ask_from: string; ask_to: string; gone: string | null; split: number }>(`SELECT ${REQ_COLS}, COALESCE(ask_id, id) ask_id, DATE_FORMAT(COALESCE(ask_from, start_date), '%Y-%m-%d') ask_from, DATE_FORMAT(COALESCE(ask_to, end_date), '%Y-%m-%d') ask_to, CAST(gone AS CHAR) gone, split FROM app_leave_request WHERE neo_id IN (?) AND status IN ('대기', '승인') ORDER BY id`, [ids], c);
    const on = new Map<number, { date: string; q: number }[]>(list.map((r) => [r.id, []]));
    if (list.length) for (const d of await rows<{ id: number; date: string; q: number }>("SELECT request_id id, DATE_FORMAT(day, '%Y-%m-%d') date, q FROM app_leave_day WHERE request_id IN (?) ORDER BY day", [list.map((r) => r.id)], c)) on.get(d.id)!.push({ date: d.date, q: d.q });
    // 함께 신청한 건 가운데 취소·반려된 건이 갖고 있던 날: 이미 끝난 날이다
    const ended = new Map<number, Set<string>>();
    for (const d of await rows<{ ask: number; gone: string | null; day: string | null }>("SELECT COALESCE(R.ask_id, R.id) ask, CAST(R.gone AS CHAR) gone, DATE_FORMAT(D.day, '%Y-%m-%d') day FROM app_leave_request R LEFT JOIN app_leave_day D ON D.request_id = R.id WHERE R.neo_id IN (?) AND R.sick = 1 AND R.status NOT IN ('대기', '승인')", [ids], c))
      ended.set(d.ask, new Set([...(ended.get(d.ask) ?? []), ...(d.day ? [d.day] : []), ...goneOf(d.gone).map((g) => g.date)]));
    const books = await leaveBooks(ids, c);
    for (const neoId of new Map(ids.map((x) => [nameKey(x), x])).values()) {
      const mine = list.filter((r) => sameId(r.neo_id, neoId)), book = books(neoId);
      const counted = mine.map((r): Counted => ({ id: r.id, ask: r.ask_id, span: [r.ask_from, r.ask_to], sick: !!r.sick, split: !!r.split, kind: r.kind, start_date: r.start_date, end_date: r.end_date, start_time: r.start_time, days: on.get(r.id)!, gone: goneOf(r.gone) }));
      const next = recount(counted, before, after, factsOf(book, today), ended);
      if (!next.length) continue;
      if (next.some((n) => n.blank)) { blanks.push(mine[0].name); continue; }
      const later = [...counted.map((x) => next.find((n) => n.id === x.id) ?? x), ...next.filter((n) => !n.id)];
      const mineHits: Hit[] = [];
      for (const n of next) {
        if (!n.id) { const t = mine.find((x) => x.ask_id === n.ask)!; mineHits.push({ twin: t.id, r: { ...t, id: 0, kind: n.kind, start_date: n.start_date, end_date: n.end_date, q: 0 }, was: { ...n, days: [] }, now: n, basis: await basisFor(t, c) }); continue; }
        const r = mine.find((x) => x.id === n.id)!; mineHits.push({ r, was: counted.find((x) => x.id === n.id)!, now: n, basis: needsBasis(r) ? await basisFor(r, c) : null });
      }
      const takenOf = (l: readonly Counted[]) => l.flatMap((x) => x.days.map((d) => ({ day: d.date, kind: x.kind, q: d.q, start_time: x.start_time, status: "대기" }))), taken = takenOf(later);
      if (shortOf({ ...book, taken }, today) > shortOf(book, today)) lacks.push(...mineHits.filter(moves).map((h) => lineOf(h)));
      for (const h of mineHits) if (h.basis && LEAVE_KINDS[h.now.kind].group === "연차") h.basis = { ...h.basis, late: lateOf(h, { ...book, taken: takenOf(later.filter((x) => x !== h.now)) }, today) };
      hits.push(...mineHits);
    }
  }
  if (blanks.length) throw new FormError(`남은 연차를 입력하기 전인 직원의 병가가 있습니다. 직원별 연차에서 남은 연차를 먼저 입력해 주세요. (${blanks.join(", ")})`);
  if (lacks.length) throw new FormError(`근무일로 바뀌는 날의 남은 연차가 부족한 신청이 있습니다. 신청을 먼저 취소해 주세요. (${lacks.join(", ")})`);
  const papers = await rows<HolidayEffect["papers"][number]>(
    `SELECT P.name, P.step, DATE_FORMAT(D.day, '%Y-%m-%d') day FROM app_leave_paper_day D JOIN app_leave_paper P ON P.id = D.paper_id WHERE P.sent_at IS NOT NULL AND P.expires >= ? AND D.day IN (?) ORDER BY P.name, D.day, P.id`, [today, days], c);
  const shown = hits.filter(moves), key = shown.length || papers.length ? verJoin([...shown.map((h) => `${h.r.id}|${h.r.status}|${JSON.stringify([h.was.days, h.now.days])}`), ...papers.map((p) => `${p.name}|${p.step}|${p.day}`)]) : "";
  return { hits, papers, key };
}

/** 바탕으로는 모자란 신청이, 신청한 뒤 받은 연차 가운데 어느 것에서 나가는가(leaveRules.Basis.late). b: 이 신청을 뺀 지금 장부. 모자라지 않으면 적지 않는다 */
function lateOf({ basis, now }: Hit, b: LeaveBook, today: string): Basis["late"] {
  const { lots: had, cuts, uses } = basis!, short = (mine: readonly Use[]) => settle(had, [...cuts, ...uses, ...mine]).short.reduce((n, x) => n + x.q, 0);
  if (short(now.days) <= short([])) return undefined;
  const lots = lotsOf(b, today), used = settle(lots, [...cutsOf(b), ...usesOf(b.taken), ...now.days]).of(now.days);
  // 부여를 누르면 번호가 바뀌므로 법정 연차는 기간으로도 견준다
  const is = (l: Lot) => had.some((x) => x.id === l.id || (l.legal && x.legal && x.from === l.from && x.to === l.to));
  return [...new Set(lots.filter((l) => used.has(l.id) && !is(l)).map((l) => l.to))].sort();
}
const goneOf = (v: string | null) => (v ? (JSON.parse(v) as Use[]) : []);
const sum = (x: Counted) => x.days.reduce((n, d) => n + d.q, 0);
const lineOf = ({ r, was, now }: Hit) => `${r.name} ${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)}: ${daysText(sum(was))} → ${daysText(sum(now))}`;
const MAX_LINES = 15;
const cut = (list: string[]) => (list.length > MAX_LINES ? [...list.slice(0, MAX_LINES), `외 ${list.length - MAX_LINES}건`] : list);
/** 확인 창의 글. what: 「저장」·「삭제」. 바뀌는 것이 없으면 빈 글 */
export function effectText(e: HolidayEffect, what: string): string {
  if (!e.key) return "";
  const hits = e.hits.filter(moves);
  return [
    ...(hits.length ? [`사용 일수가 바뀌는 신청 ${hits.length}건`, ...cut(hits.map(lineOf)), ""] : []),
    ...(e.papers.length ? [`이 날짜로 보낸 사용촉진 문서 ${e.papers.length}건`, ...cut(e.papers.map((p) => `${p.name} ${p.step === 1 ? "연차 사용계획서" : PAPER_TITLE[2]} ${periodText(p.day, p.day)}`)), ""] : []),
    `${what}하시겠습니까?`,
  ].join("\n");
}

/** 다시 센 것을 적는다. 신청마다 바꾸기 전과 뒤를 alsoDo 로 넘긴다(변경 기록) */
export async function saveRecount(e: HolidayEffect, c: Db, alsoDo: (x: { before: LeaveRequest; after: LeaveRequest }) => Promise<unknown>): Promise<void> {
  await keepBasis([...new Set(e.hits.map((h) => h.r.neo_id))], c);
  for (const h of e.hits) {
    const { r: old, twin, was, now, basis } = h;
    // 병가의 돌아온 날이 들 쪽(연차나 무급)이 없으면 그 건이 생긴다. 함께 신청한 것이라 신청일·사유·결재는 짝과 같다
    const r = twin ? { ...old, id: (await exec(`INSERT INTO app_leave_request (ask_id, ask_from, ask_to, neo_id, name, team, kind, sick, start_date, end_date, reason, status, split, lead_id, lead_name, lead_at, ceo_id, ceo_name, ceo_at, memo, created_at, updated_at)
      SELECT ask_id, ask_from, ask_to, neo_id, name, team, ?, sick, ?, ?, reason, status, 1, lead_id, lead_name, lead_at, ceo_id, ceo_name, ceo_at, memo, created_at, updated_at FROM app_leave_request WHERE id = ?`, [now.kind, now.start_date, now.end_date, twin], c)).insertId } : old;
    await exec("DELETE FROM app_leave_day WHERE request_id = ?", [r.id], c);
    if (now.days.length) await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES ?", [now.days.map((d) => [r.id, d.date, d.q])], c);
    const m = basis && LEAVE_KINDS[now.kind].group === "연차" ? (twin ? sheetOf(basis, now.days, r.created_at.slice(0, 10)) : movedLeft(r, basis, was.days, now.days)) : { given_q: null, left_q: null, next_given_q: null, next_q: null, next_use_q: null };
    await exec("UPDATE app_leave_request SET start_date = ?, end_date = ?, late = ?, given_q = ?, left_q = ?, next_given_q = ?, next_q = ?, next_use_q = ?, basis = ?, gone = ?, updated_at = ? WHERE id = ?", [now.start_date, now.end_date, now.start_date < r.created_at.slice(0, 10) ? 1 : 0, m.given_q, m.left_q, m.next_given_q, m.next_q, m.next_use_q, basis && JSON.stringify(basis), now.gone.length ? JSON.stringify(now.gone) : null, nowKst(), r.id], c);
    if (moves(h)) await alsoDo({ before: r, after: (await getLeave(r.id, c))! });
  }
}
