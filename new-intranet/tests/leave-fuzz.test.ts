/**
 * 연차가 늘 지켜야 할 규칙을, 입력·부여·신청·취소·휴일·해 넘김을 여러 순서로 섞어 확인한다(1차 재검토).
 * 경우를 하나씩 적은 시험은 적은 것만 본다. 연차는 입사일·기준일·부여를 누른 때가 겹쳐, 고칠 때마다 적지 않은 순서에서 어긋난 곳이 나왔다.
 *   ① 신청했다 취소하면 남은 연차가 처음과 같다  ② 휴일을 등록했다 삭제하면 신청서와 남은 연차가 처음과 같다
 *   ③ 신청서는 부여 = 신청 전 사용 + 이번 신청 + 남은 연차이고, 신청 전 사용은 신청 직전 화면의 「부여 - 남은 연차」와 같으며 휴일이 바뀌어도 그대로다  ④ 「부여」를 눌러도 남은 연차가 그대로다
 *   ⑤ 시작 입력 뒤 남은 연차 = 입력한 일수 + 기준일 뒤 부여 - 기준일부터 쓴 날  ⑥ 날이 지나거나 해가 바뀌어도 받은 신청이 모자란 것이 되지 않고, 「내년」이 새해의 「올해」가 된다
 *   ⑦ 입사일을 고쳤다 되돌리면 처음과 같다  ⑧ 받아들인 저장 뒤에 모자란 날이 늘지 않는다  ⑨ 추가·공제는 그 일수만큼만 바꾼다  ⑩ 쓴 일수를 모르는 연차를 「부족」이나 까닭 없는 무급으로 답하지 않고, 그것을 더해도 모자라면 모자란다고 답한다
 * 맞는 답은 고친 코드의 값(blind·needsStart)이 아니라 입사일로 생기는 부여(yearGrant·monthGrants)에서 따로 센다: 같은 값으로 견주면 그 값이 틀려도 드러나지 않는다
 * 씨앗이 정해져 있어 늘 같은 순서다. 길게 돌리기: FUZZ_N=2000 FUZZ_SEED=7. 로컬 DB 에 닿지 않으면 건너뛴다
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
const menu = vi.hoisted(() => ({ open: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const inMenuLock: typeof real.inMenuLock = (m, fn, first) => real.inMenuLock(m, (c) => fn(c, menu.open), first);
  return { ...real, inMenuLock };
});
import { addDaysIso, kstTodayIso, kstYear } from "@/lib/dates";
import { exec, pool, rows } from "@/lib/db";
import { FormError } from "@/lib/form";
import { BLIND, DAY, daysText, firstYear, LEAVE_KINDS, monthGrants, planKey, planOf, restOn, settle, sickSplit, usesOf, workDays, yearGrant, type LeaveInput, type LeaveKind, type Lot, type Use } from "@/lib/leaveRules";
import { adjustLeave, approveLeave, balance, balanceNextYear, bookVer, cancelLeave, cutsOf, dueOf, getLeave, grantLeave, hireEffect, leaveBook, leaveFacts, leaveVer, listLeaves, lotsOf, needsStart, rejectLeave, requestLeave, shortOf, startLeave } from "@/lib/repo/leave";
import { holidayEffect, saveRecount } from "@/lib/repo/leaveRecount";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

const P = "__t_lz_", N = Number(process.env.FUZZ_N ?? 60), SEED = Number(process.env.FUZZ_SEED ?? 1), none = async () => undefined;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: P + id, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const T = "__t섞기팀", me = who("a", T), lead = who("lead", T, T), adm = who("adm", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
const Y = kstYear();

let up = false;
const wipe = async () => {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart(P)]);
  await exec("DELETE FROM app_calendar WHERE title LIKE ?", [likeStart(P)]);
};
const clean = async () => { await wipe(); await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart(P)]); };
beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  await clean();
  for (const m of [me, lead, adm, ceo]) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
});
afterAll(async () => { vi.useRealTimers(); if (up) await clean(); await pool().end(); });

/** 정해진 차례의 난수(mulberry32) */
const dice = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

type Req = { id: number; status: string; kind: LeaveKind; sick: number; q: number; given_q: number | null; left_q: number | null; next_given_q: number | null; next_q: number | null; next_use_q: number | null; created: string; basis: string | null; days: string };
const reqs = () => rows<Req>(`SELECT id, status, kind, sick, DATE_FORMAT(start_date, '%Y-%m-%d') start_date, DATE_FORMAT(end_date, '%Y-%m-%d') end_date, late, given_q, left_q, next_given_q, next_q, next_use_q, DATE_FORMAT(created_at, '%Y-%m-%d') created, basis,
  (SELECT CAST(COALESCE(SUM(D.q), 0) AS SIGNED) FROM app_leave_day D WHERE D.request_id = R.id) q,
  COALESCE((SELECT GROUP_CONCAT(CONCAT(DATE_FORMAT(D.day, '%Y-%m-%d'), '=', D.q) ORDER BY D.day) FROM app_leave_day D WHERE D.request_id = R.id), '') days FROM app_leave_request R WHERE neo_id = ? ORDER BY id`, [me.neo_id]);
/** 화면에 보이는 신청. 휴일이 바뀌어 0일이 된 나뉜 건은 감춰진다 */
const shown = async () => { const on = new Set((await listLeaves({ neo_id: me.neo_id })).map((x) => x.id)); return (await reqs()).filter((x) => on.has(x.id)); };
const book = () => leaveBook(me.neo_id);
const nums = async () => { const b = await book(), t = kstTodayIso(); return { now: balance(b, t), next: balanceNextYear(b, t), blank: needsStart(b, t), short: shortOf(b, t) }; };
const live = (r: Req) => r.status === "대기" || r.status === "승인";
/** 신청서에 적히는 것 */
const sheets = async () => Promise.all((await shown()).filter(live).map(async ({ basis: _, ...r }) => { const s = await leaveSheet((await getLeave(r.id))!, adm); return { ...r, until: s.until, left: s.left, next: s.next }; }));

/** 한 직원의 한 줄거리. log 에 지나온 차례를 남겨, 어긋나면 그 차례를 그대로 보인다 */
async function story(seed: number) {
  const r = dice(seed), int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1)), pick = <X>(l: readonly X[]): X => l[int(0, l.length - 1)], log: string[] = [];
  let clock = Date.parse(`${Y}-${pick(["01-01", "01-04", "03-15", "06-15", "10-20", "12-20"])}T10:00:00+09:00`);
  const tick = (ms = 120_000) => { clock += ms; vi.setSystemTime(new Date(clock)); };
  const today = () => kstTodayIso(), year = () => Number(today().slice(0, 4));
  const same = (what: string, a: unknown, b: unknown) => expect(a, `${what}\n씨앗 ${seed}\n${log.join("\n")}`).toEqual(b);
  /** 하고 난 뒤 받아들여졌는지. 막는 것은 안내 글(FormError)뿐이다 */
  const done = async (what: string, act: () => Promise<unknown>) => {
    tick();
    const short = (await nums()).short;
    try { await act(); } catch (e) { if (!(e instanceof FormError)) { log.push(`! ${what}`); throw new Error(`${(e as Error).message}\n${log.join("\n")}`); } log.push(`${today()} ${what} → 막힘: ${e.message}`); return false; }
    log.push(`${today()} ${what}`);
    const after = (await nums()).short;
    if (after > short) same("⑧ 저장한 뒤 모자란 날이 늘었다", after, short);
    return true;
  };
  tick(0);
  menu.open = r() < 0.8;
  let hire = pick([`${Y - 5}-03-02`, `${Y - 1}-01-01`, `${Y - 1}-03-10`, `${Y - 1}-08-01`, `${Y - 1}-12-15`, `${Y}-01-01`, addDaysIso(today(), -int(1, 300)), addDaysIso(today(), -int(0, 28))]), base = 0;
  const off = new Map<number, string>();
  /** 휴일의 모음마다 그때의 신청서와 남은 연차. 휴일이 아닌 것이 바뀌면 비운다 */
  let seen = new Map<string, string>();
  const offKey = () => [...off.values()].sort().join();

  /** 입사일로 생긴 부여 가운데 쓴 일수를 모르는 것: 세고 있지 않고, 기준일의 남은 일수에 들어 있지도 않다 */
  const unknown = async (): Promise<Lot[]> => {
    const b = await book(), t = today(), on = new Set(lotsOf(b, t).map((l) => l.key)), all = monthGrants(hire).map((g, i) => ({ ...g, key: `M${i + 1}`, id: -1000 - i }));
    for (let y = Number(hire.slice(0, 4)) + 1; y <= year(); y++) { const g = yearGrant(hire, y); if (g) all.push({ ...g, key: `Y${y}`, id: -5000 - y }); }
    return all.filter((g) => g.from <= t && !on.has(g.key) && !(b.start_date && g.from <= b.start_date && b.start_date <= g.to)).map(({ id, from, to, q }) => ({ id, from, to, q, legal: true }));
  };
  const start = async (day: string, d: number, m: number) => {
    const b = await book(), first = firstYear(hire, today());
    const lefts = [{ to: `${year()}-12-31`, q: d }, ...(first ? [{ to: first, q: m }] : [])];
    if (!(await done(`시작 입력 기준일 ${day}, ${lefts.map((l) => `${l.to} ${l.q}칸`).join(" ")}`, () => startLeave(adm, me.neo_id, { hire_date: hire, start_date: day, lefts }, bookVer(b), none)))) return;
    base++;
    if (hire > day) same("기준일에 입사 전인데 남은 일수를 받았다", d + (first ? m : 0), 0);
    // 입력한 일수는 그날 남은 일수 전체다: 그날 쓸 수 있는 추가분이 들어 있고, 그날까지의 공제는 이미 빠져 있다
    const a = await book(), t = today(), later = lotsOf(a, t).filter((l) => l.from <= t && t <= l.to && a.lots.every((x) => x.id !== l.id || (x.kind !== "시작" && !(x.kind === "추가" && x.from_date <= day)))).reduce((n, l) => n + l.q, 0) - cutsOf(a).filter((x) => x.date > day).reduce((n, x) => n + x.q, 0);
    const used = a.taken.filter((x) => LEAVE_KINDS[x.kind].group === "연차" && x.day >= day).reduce((n, x) => n + x.q, 0) - balanceNextYear(a, t).used - balanceNextYear(a, t).waiting;
    same("⑤ 시작 입력 뒤 남은 연차", balance(a, t).left, d + (first ? m : 0) + later - used);
  };
  const near = () => { const y = year(); return pick([addDaysIso(today(), int(-40, 60)), `${y}-${pick(["12-28", "01-05", "07-06"])}`, `${y + 1}-${pick(["01-04", "01-25", "03-08"])}`, `${y - 1}-12-${int(10, 30)}`]); };
  const ask = async () => {
    const kind = pick<LeaveKind>(["연차", "연차", "연차", "오전 반차", "반반차", "병가", "병가", "재택"]), a = near(), one = LEAVE_KINDS[kind].oneDay, v: LeaveInput = { kind, start_date: a, end_date: one ? a : addDaysIso(a, int(0, 12)), start_time: kind === "반반차" ? "10:00" : null, reason: "" };
    const was = await nums(), f = await leaveFacts(me.neo_id), p = planOf(f, v, today());
    const gaps = await unknown(), one1 = LEAVE_KINDS[kind], days = workDays(v.start_date, v.end_date, new Set(f.off)).map((date): Use => { const rest = one1.group === "휴가" ? restOn(f.taken, date) : 0; return { date, q: one1.oneDay ? one1.days : rest > 0 && rest < DAY ? DAY - rest : DAY }; });
    const all = [...f.lots, ...gaps], uses = [...f.cuts, ...usesOf(f.taken)], short = (u: Use[]) => settle(all, u).short.reduce((n, x) => n + x.q, 0), lack = short([...uses, ...days]) - short(uses);
    if (!gaps.some((l) => l.from <= today() && today() <= l.to)) same("모르는 연차가 없는데 「입력 전」이다", was.blank, false);
    if (typeof p === "string") {
      if (p.includes("부족합니다")) same("⑩ 모르는 연차를 부족하다고 답했다", p, lack > 0 ? p.replace(/[\d.]+일 부족/, `${daysText(lack)} 부족`) : BLIND);
      if (p === BLIND) same("⑩ 모르는 연차를 더해도 모자란데 까닭이 다르다", lack, 0);
      return;
    }
    if (kind === "병가") { const sum = (u: Use[]) => u.reduce((n, x) => n + x.q, 0); same("⑩ 모르는 연차를 까닭 없이 무급으로 나눴다", !!p.blind, sum(sickSplit(all, uses, days).sick) < p.parts.filter((x) => x.kind === "병가").reduce((n, x) => n + x.q, 0)); }
    let ids: number[] = [];
    if (!(await done(`신청 ${kind} ${v.start_date}~${v.end_date}`, async () => { ids = await requestLeave(me, v, planKey(p), none); }))) return;
    for (const id of ids) before.set(id, [was.now.granted - was.now.left, was.next.granted - was.next.left]);
    const now = await nums(), made = (await reqs()).filter((x) => ids.includes(x.id) && LEAVE_KINDS[x.kind].group === "연차");
    for (const x of made) {
      if (x.left_q !== null) { same("③ 신청서의 부여", x.given_q, was.now.granted); same("③ 신청서의 남은 연차", x.left_q, now.now.left); }
      if (x.next_q !== null) { same("③ 신청서의 내년 부여", x.next_given_q, was.next.granted); same("③ 신청서의 내년 남은 연차", x.next_q, now.next.left); same("③ 내년에서 나간 칸", x.next_use_q, was.next.left - now.next.left); }
    }
    if (r() < 0.3) { await exec("UPDATE app_leave_request SET basis = NULL WHERE id IN (?)", [ids]); for (const id of ids) before.delete(id); log.push("  (바탕을 적기 전의 신청)"); }
    if (r() < 0.35) {
      for (const id of ids) if (!(await done(`방금 신청한 ${id} 취소`, async () => cancelLeave(adm, id, leaveVer((await getLeave(id))!), "시험", none)))) return;
      same("① 신청했다 취소한 뒤", await nums(), was);
    }
  };
  const end = async () => {
    const list = (await shown()).filter(live);
    if (!list.length) return;
    const x = pick(list), how = x.status === "대기" ? pick(["승인", "승인", "반려", "취소"]) : "취소", ver = async () => leaveVer((await getLeave(x.id))!), was = await nums();
    await done(`${how} ${x.id}`, async () => {
      if (how === "취소") return cancelLeave(adm, x.id, await ver(), "시험", none);
      if (how === "반려") return rejectLeave(lead, x.id, await ver(), "시험", none);
      if (!(await approveLeave(lead, x.id, await ver(), none))) await approveLeave(ceo, x.id, await ver(), none);
    });
    if (how === "승인") { const now = await nums(); same("승인해도 남은 연차는 그대로", [now.now.left, now.next.left], [was.now.left, was.next.left]); }
  };
  const give = async () => {
    const b = await book(), due = dueOf(b), was = await nums();
    if (!due.length || was.blank) return;
    const keys = r() < 0.5 ? due.map((g) => g.key) : [pick(due).key];
    if (await done(`부여 ${keys.join()}`, () => grantLeave(adm, me.neo_id, keys, none, bookVer(b)))) same("④ 부여를 누른 뒤", await nums(), was);
  };
  const adjust = async () => {
    const kind = pick(["추가", "공제"] as const), t = today(), past = r() < 0.2, from = past ? `${year() - 1}-12-01` : kind === "추가" ? t : addDaysIso(t, -int(0, 20)), to = past ? `${year() - 1}-12-31` : `${year()}-12-31`, q = int(1, 12), was = await nums();
    if (!(await done(`${kind} ${from}~${to} ${q}칸`, () => adjustLeave(adm, me.neo_id, { kind, from, to, q, reason: "시험" }, none)))) return;
    const now = await nums();
    if (!past && from.slice(0, 4) === t.slice(0, 4) && !was.short) { if (kind === "추가") {
      // 기한이 먼저 끝나는 것부터 쓰므로, 추가한 연차가 올해 날짜를 채우면 해를 넘기는 첫해 연차가 풀려 내년 날짜를 채운다: 올해와 내년을 더해 그 일수만큼 는다
      same("⑨ 추가한 뒤", now.now.left + now.next.left, was.now.left + was.next.left + q);
      if (now.now.left < was.now.left) same("⑨ 추가했는데 올해 것이 줄었다", now.now.left, was.now.left);
    } else if (now.now.left > was.now.left || now.now.left < was.now.left - q) same("⑨ 공제한 뒤", now.now.left, was.now.left - q); }
  };
  /** again: 방금 지운 휴일을 그대로 다시 등록했다 지운다. 적어 둔 몫이 남거나 빠지면 두 번째에야 어긋난다 */
  const holiday = async (again?: string) => {
    let cut = "";
    const t = today(), drop = !again && off.size > 0 && r() < 0.55;
    if (!seen.has(offKey())) seen.set(offKey(), JSON.stringify([await sheets(), await nums()]));
    const set = async (id: number, a: string, b: string, del: boolean) => done(`휴일 ${del ? "삭제" : "등록"} ${a}~${b}`, async () => {
      const range = { start_date: a, end_date: b }, e = await holidayEffect(del ? range : null, del ? null : range, id, pool());
      if (del) await exec("DELETE FROM app_calendar WHERE id = ?", [id]);
      await saveRecount({ ...e, hits: e.hits.filter((h) => h.r.neo_id === me.neo_id) }, pool(), none);
    });
    if (drop) {
      const id = pick([...off.keys()]), [a, b] = off.get(id)!.split("~");
      const paid = (await reqs()).filter((x) => live(x) && !x.sick && LEAVE_KINDS[x.kind].group === "연차").length;
      if (!(await set(id, a, b, true))) { if (!paid && !(await nums()).blank) same("병가로 낸 신청은 모자라면 무급으로 나뉜다", "휴일 삭제가 막힘", "저장"); return; }
      off.delete(id); cut = `${a}~${b}`;
    } else {
      const used = (await reqs()).flatMap((x) => x.days.split(",").filter(Boolean).map((d) => d.slice(0, 10))), one = used.length && r() < 0.8 ? pick(used) : addDaysIso(t, int(1, 30)), [a, b] = again ? again.split("~") : [one, addDaysIso(one, int(0, 2))];
      const { insertId } = await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, team, memo, by_id, by_name, created_at, updated_at) VALUES ('휴일', ?, ?, ?, '', '', ?, '', NOW(), NOW())", [P, a, b, adm.neo_id]);
      if (!(await set(insertId, a, b, false))) { await exec("DELETE FROM app_calendar WHERE id = ?", [insertId]); return; }
      off.set(insertId, `${a}~${b}`);
    }
    const now = JSON.stringify([await sheets(), await nums()]), was = seen.get(offKey());
    if (was && was !== now) same("② 휴일을 되돌린 뒤", JSON.parse(now), JSON.parse(was));
    seen.set(offKey(), now);
    if (cut && r() < 0.5) await holiday(cut);
  };
  const turnHire = async () => {
    const was = await nums(), old = hire, to = pick([addDaysIso(hire, int(-60, 60)), `${Y - 1}-08-01`, `${Y - 3}-05-01`, `${Y}-01-01`]);
    if (to > today() || to === old) return;
    const set = async (d: string) => done(`입사일 ${hire} → ${d}`, async () => { const b = await book(), e = await hireEffect(me.neo_id, b, d); await startLeave(adm, me.neo_id, { hire_date: d, start_date: null, lefts: [] }, bookVer(b), none, e.key); hire = d; });
    if (!(await set(to)) || r() < 0.3) return;
    if (await set(old)) same("⑦ 입사일을 고쳤다 되돌린 뒤", await nums(), was);
  };
  const pass = async () => {
    const was = await nums(), y = year(), b = await book(), had = lotsOf(b, today()), jump = r() < 0.35;
    const to = jump ? Date.parse(`${y + 1}-01-${pick(["01", "04", "15"])}T10:00:00+09:00`) : clock + int(1, 45) * 86400_000;
    if (Number(new Date(to).getUTCFullYear()) > Y + 2) return;
    tick(to - clock);
    log.push(`${today()} 날이 지남`);
    const now = await nums(), lots = lotsOf(await book(), today());
    if (now.short > was.short) same("⑥ 날이 지났을 뿐인데 모자란 날이 늘었다", now.short, was.short);
    if (year() === y + 1 && lots.every((l) => l.from <= `${y}-12-31` || l.key?.startsWith("Y") ) && lots.filter((l) => l.from > `${y}-12-31` && l.from.startsWith(String(year()))).length === 1 && had.some((l) => l.key === null && l.from === `${y + 1}-01-01`) && !lots.some((l) => l.from <= `${y}-12-31` && l.to > `${y}-12-31`) && !cutsOf(b).some((c) => c.date > `${y}-12-31`))
      same("⑥ 전날의 내년 연차가 올해 연차가 된다", now.now.left, was.next.left);
  };
  /** ③ 휴일이 여러 번 바뀐 뒤에도 신청서의 합이 맞고 신청 전 사용이 그대로인가 */
  const before = new Map<number, [number | null, number | null]>();
  const sums = async () => {
    for (const x of await sheets()) {
      if (LEAVE_KINDS[x.kind].group !== "연차") continue;
      if (x.q) same(`③ 신청 ${x.id}의 사용 기한이 비었다`, x.until.length > 0, true);
      const was = before.get(x.id), now: [number | null, number | null] = [x.left?.before ?? null, x.next?.before ?? null];
      for (const t of [x.left, x.next]) if (t) same(`③ 신청 ${x.id}의 합`, t.granted, t.before + t.q + t.left);
      if (was) same(`③ 신청 ${x.id}의 신청 전 사용`, now, now.map((v, i) => (v === null ? null : was[i])));
    }
  };

  if (!(await done(`입사일 ${hire}${menu.open ? "" : " (메뉴 닫힘)"}`, async () => startLeave(adm, me.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await book()), none)))) return;
  if (!menu.open) { if (r() < 0.5) await start(today(), int(0, 40), int(0, 20)); tick(int(0, 20) * 86400_000); menu.open = true; await exec("UPDATE app_leave_member SET first_on = ? WHERE neo_id = ? AND first_on IS NULL", [today(), me.neo_id]); log.push(`${today()} 메뉴 열기`); }
  for (let i = int(8, 22); i > 0; i--) {
    const x = r();
    if (x >= 0.52 && x < 0.72) await holiday();
    else {
      await (x < 0.3 ? ask() : x < 0.4 ? end() : x < 0.46 ? give() : x < 0.52 ? adjust() : x < 0.82 ? pass() : x < 0.88 ? turnHire() : base ? ask() : start(pick([today(), `${year()}-01-01`, addDaysIso(today(), -int(0, 30))]), pick([0, 0, 2, 20, 44]), pick([0, 4, 12])));
      seen = new Map();
    }
    await sums();
  }
}

it("어떤 순서로 섞어도 연차의 규칙이 지켜진다", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const bad = new Map<string, string>(), count = new Map<string, number>();
  for (let i = 0; i < N; i++) {
    await wipe();
    try { await story(SEED * 100_000 + i); } catch (e) { const m = (e as Error).message, k = m.split("\n")[0].replace(/\d+/g, "N"); count.set(k, (count.get(k) ?? 0) + 1); const old = bad.get(k); if (!old || m.length < old.length) bad.set(k, `${m}\n${JSON.stringify((e as { actual?: unknown }).actual)} ≠ ${JSON.stringify((e as { expected?: unknown }).expected)}`); }
  }
  expect([...bad].map(([k, m]) => `[${count.get(k)}번] ${m}`).join("\n\n")).toBe("");
}, 60_000 + N * 2_000);
