/**
 * 휴일을 추가·수정·삭제할 때 그날이 든 신청의 사용 일수를 다시 센다(27번). 세는 규칙은 leaveRules.recount.
 * 일수는 신청한 때의 휴일로 세어 적어 두므로(app_leave_day), 그 휴일이 바뀌는 곳(repo/calendar)이 같은 저장에서 다시 세어야 한다.
 * 저장은 연차 잠금(settings.menuLock)을 잡은 트랜잭션 안에서 부른다: 세는 사이 새 신청이 예전 휴일로 저장되지 않는다.
 */
import { exec, nowKst, rows, type Db } from "../db";
import { addDaysIso, kstTodayIso } from "../dates";
import { FormError } from "../form";
import { PAPER_TITLE, type PromoStep } from "../leavePromo";
import { daysText, isWorkDay, kindLabel, LEAVE_KINDS, movedLeft, recount, settle, sheetOf, usesOf, type Basis, type Counted, type Gone } from "../leaveRules";
import { periodText } from "../leaveText";
import { nameKey, sameId } from "../roles";
import { verJoin } from "../ver";
import { basisFor, cutsOf, factsOf, getLeave, keepBasis, leaveBooks, lotsOf, needsBasis, offDays, REQ_COLS, shortOf, type LeaveBook, type LeaveRequest } from "./leave";

export type Range = { start_date: string; end_date: string } | null;
/** basis: 신청한 때 남은 연차를 센 바탕(leaveRules.movedLeft). 연차에서도 병가에서도 나가지 않는 구분은 null. r.id 가 0 이면 병가 한 번에서 새로 나뉘는 건이고 twin 이 그 짝이 된 신청이다 */
type Hit = { twin?: number; r: LeaveRequest; was: Counted; now: Counted; basis: Basis | null };
/** 일수가 바뀌는 신청인가. 날은 그대로이고 적어 둔 몫(gone)만 정리되는 건은 저장만 하고 확인 창과 변경 기록에는 적지 않는다 */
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
  // 병가가 둘로 나뉜 신청은 그 사이의 날도 한 기간이라 함께 묶어 본다
  const who = await rows<{ neo_id: string }>(
    `SELECT DISTINCT neo_id FROM (SELECT neo_id, MIN(start_date) a, MAX(end_date) b FROM app_leave_request WHERE status IN ('대기', '승인')
     GROUP BY neo_id, IF(sick = 1, CONCAT('s', created_at), CONCAT('r', id))) X WHERE a <= ? AND b >= ?`, [b, a], c);
  const ids = who.map((x) => x.neo_id), hits: Hit[] = [], lacks: string[] = [], blanks: string[] = [];
  if (ids.length) {
    const list = await rows<LeaveRequest & { pair: string; split: number; gone: string | null }>(`SELECT ${REQ_COLS}, split, CAST(gone AS CHAR) gone, IF(sick = 1, CONCAT('s', created_at), CONCAT('r', id)) pair FROM app_leave_request WHERE neo_id IN (?) AND status IN ('대기', '승인') ORDER BY id`, [ids], c);
    const on = new Map<number, { date: string; q: number }[]>(list.map((r) => [r.id, []]));
    if (list.length) for (const d of await rows<{ id: number; date: string; q: number }>("SELECT request_id id, DATE_FORMAT(day, '%Y-%m-%d') date, q FROM app_leave_day WHERE request_id IN (?) ORDER BY day", [list.map((r) => r.id)], c)) on.get(d.id)!.push({ date: d.date, q: d.q });
    // 짝 가운데 취소·반려된 건에 들었거나 거기서 빠져 있던 날: 이미 끝난 날이다
    const ended = new Map<string, Set<string>>();
    for (const d of await rows<{ pair: string; gone: string | null; day: string | null }>("SELECT CONCAT('s', R.created_at) pair, CAST(R.gone AS CHAR) gone, DATE_FORMAT(D.day, '%Y-%m-%d') day FROM app_leave_request R LEFT JOIN app_leave_day D ON D.request_id = R.id WHERE R.neo_id IN (?) AND R.sick = 1 AND R.status NOT IN ('대기', '승인')", [ids], c))
      ended.set(d.pair, new Set([...(ended.get(d.pair) ?? []), ...(d.day ? [d.day] : []), ...(d.gone ? (JSON.parse(d.gone) as Gone[]).map((g) => g.date) : [])]));
    const books = await leaveBooks(ids, c);
    for (const neoId of new Map(ids.map((x) => [nameKey(x), x])).values()) {
      const mine = list.filter((r) => sameId(r.neo_id, neoId)), book = books(neoId);
      const counted = mine.map((r): Counted => ({ id: r.id, pair: r.pair, sick: !!r.sick, kind: r.kind, start_date: r.start_date, end_date: r.end_date, start_time: r.start_time, days: on.get(r.id)!, gone: r.gone ? (JSON.parse(r.gone) as Gone[]) : [],
        spare: !!r.split && mine.some((x) => x !== r && x.pair === r.pair && x.memo === r.memo && x.status === r.status && x.lead_at === r.lead_at && x.ceo_at === r.ceo_at) }));
      const next = recount(counted, before, after, factsOf(book, today), ended);
      if (!next.length) continue;
      if (next.some((n) => n.blank)) { blanks.push(mine[0].name); continue; }
      const later = [...counted.map((x) => next.find((n) => n.id === x.id) ?? x), ...next.filter((n) => !n.id)];
      const mineHits: Hit[] = [];
      for (const n of next) {
        if (!n.id) { const t = mine.find((x) => x.pair === n.pair)!; mineHits.push({ twin: t.id, r: { ...t, id: 0, kind: n.kind, start_date: n.start_date, end_date: n.end_date, q: 0 }, was: { ...n, days: [] }, now: n, basis: await basisFor(t, c) }); continue; }
        const r = mine.find((x) => x.id === n.id)!; mineHits.push({ r, was: counted.find((x) => x.id === n.id)!, now: n, basis: needsBasis(r) ? await basisFor(r, c) : null });
      }
      const taken = later.flatMap((x) => x.days.map((d) => ({ day: d.date, kind: x.kind, q: d.q, start_time: x.start_time, status: "대기" })));
      if (shortOf({ ...book, taken }, today) > shortOf(book, today)) lacks.push(...mineHits.filter(moves).map((h) => lineOf(h)));
      for (const h of mineHits) if (h.basis && LEAVE_KINDS[h.now.kind].group === "연차") h.basis = { ...h.basis, late: lateOf(h, { ...book, taken }, today) };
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

/** 이번에 든 날 가운데 신청한 때의 바탕으로는 모자란 것이 지금 어느 연차에서 나가는가(leaveRules.Basis.late). 받은 연차는 그때의 바탕에 없어 사용 기한을 알 수 없다 */
function lateOf({ basis, was, now }: Hit, b: LeaveBook, today: string): Basis["late"] {
  const has = (d: string) => now.days.some((x) => x.date === d), kept = (basis!.late ?? []).filter((x) => has(x.date));
  const short = new Set(settle(basis!.lots, [...basis!.cuts, ...basis!.uses, ...now.days]).short.map((x) => x.date)), lots = lotsOf(b, today), uses = usesOf(b.taken), at = settle(lots, [...cutsOf(b), ...uses]);
  const late = now.days.filter((d) => short.has(d.date) && !was.days.some((x) => x.date === d.date)).flatMap((d) => [...at.of(uses.filter((u) => u.date === d.date))].map((id) => ({ date: d.date, to: lots.find((l) => l.id === id)!.to })));
  return kept.length || late.length ? [...kept, ...late] : undefined;
}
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
    // 휴일이 바뀌어 나뉘었던 건이 다시 0일이 되면 나뉘기 전으로 돌아간다: 남겨 두면 결재 목록에 0일 병가가 나온다(1차 재확인)
    if (now.drop) {
      await exec("DELETE FROM app_leave_day WHERE request_id = ?", [old.id], c);
      await exec("DELETE FROM app_leave_request WHERE id = ?", [old.id], c);
      await alsoDo({ before: old, after: { ...old, q: 0 } });
      continue;
    }
    // 병가의 돌아온 날이 들 쪽(연차나 무급)이 없으면 그 건이 생긴다. 함께 신청한 것이라 신청일·사유·결재는 짝과 같다
    const r = twin ? { ...old, id: (await exec(`INSERT INTO app_leave_request (neo_id, name, team, kind, sick, start_date, end_date, reason, status, split, lead_id, lead_name, lead_at, ceo_id, ceo_name, ceo_at, memo, created_at, updated_at)
      SELECT neo_id, name, team, ?, sick, ?, ?, reason, status, 1, lead_id, lead_name, lead_at, ceo_id, ceo_name, ceo_at, memo, created_at, updated_at FROM app_leave_request WHERE id = ?`, [now.kind, now.start_date, now.end_date, twin], c)).insertId } : old;
    await exec("DELETE FROM app_leave_day WHERE request_id = ?", [r.id], c);
    if (now.days.length) await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES ?", [now.days.map((d) => [r.id, d.date, d.q])], c);
    const m = basis && LEAVE_KINDS[now.kind].group === "연차" ? (twin ? sheetOf(basis, now.days, r.created_at.slice(0, 10)) : movedLeft(r, basis, was.days, now.days)) : { given_q: null, left_q: null, next_given_q: null, next_q: null, next_use_q: null };
    await exec("UPDATE app_leave_request SET start_date = ?, end_date = ?, late = ?, given_q = ?, left_q = ?, next_given_q = ?, next_q = ?, next_use_q = ?, basis = ?, gone = ?, updated_at = ? WHERE id = ?", [now.start_date, now.end_date, now.start_date < r.created_at.slice(0, 10) ? 1 : 0, m.given_q, m.left_q, m.next_given_q, m.next_q, m.next_use_q, basis && JSON.stringify(basis), now.gone.length ? JSON.stringify(now.gone) : null, nowKst(), r.id], c);
    if (moves(h)) await alsoDo({ before: r, after: (await getLeave(r.id, c))! });
  }
}
