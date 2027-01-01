/**
 * 휴일을 추가·수정·삭제하면 그날이 든 신청의 일수를 다시 센다(1-1 점검 27번): 규칙(leaveRules.recount·movedLeft)과 저장(repo/leaveRecount, inbox/actions).
 * 로컬 DB 에 닿지 않으면 저장 쪽은 건너뛴다. 시계는 올해 6월 15일에 세운다(midYear).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
class Moved extends Error { constructor(public url: string) { super(`redirect ${url}`); } }
const { acting } = vi.hoisted(() => ({ acting: { m: null as unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/leave" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", async () => {
  const { noteActing } = await import("@/lib/once");
  const me = async () => { const m = { ...(acting.m as object) }; noteActing(m as never); return m; };
  return { requireUser: me, requireAdminTeam: me, resumeSession: async () => "" };
});
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules"), real = await orig<typeof import("@/lib/settings")>(), st = async () => ({ ...DEFAULTS, teams: [...DEFAULTS.teams, "__t내팀"], leaveOn: true });
  const inMenuLock: typeof real.inMenuLock = (menu, fn, first) => real.inMenuLock(menu, (c) => fn(c, true), first);
  return { ...real, inMenuLock, getSettings: st, readSettingsNow: st };
});

import { askOff, removeEvent, saveEvent } from "@/app/(app)/inbox/actions";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, one, pool, rows } from "@/lib/db";
import { DAY, movedLeft, planKey, recount, sickSplit, workDays, type Basis, type Counted, type LeaveInput, type LeaveKind, type Lot } from "@/lib/leaveRules";
import { newOnceToken } from "@/lib/onceToken";
import { calVer, getEvent, listCalendar } from "@/lib/repo/calendar";
import { adjustLeave, approveLeave, balance, balanceNextYear, basisFor, bookVer, cancelLeave, getLeave, hireEffect, leaveBook, leaveVer, planLeave, rejectLeave, requestLeave, startLeave } from "@/lib/repo/leave";
import { getPaper } from "@/lib/repo/leavePromo";
import { RECOUNT_STALE } from "@/lib/repo/leaveRecount";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

describe("규칙", () => {
  // 2027-06-14(월) ~ 18(금)은 모두 일하는 날이다
  const D = ["2027-06-14", "2027-06-15", "2027-06-16", "2027-06-17", "2027-06-18"], none = new Set<string>();
  const lot = (d: number): Lot => ({ id: 1, legal: true, from: "2027-01-01", to: "2027-12-31", q: d * DAY });
  const r = (id: number, kind: LeaveKind, days: string[], o: Partial<Counted> = {}): Counted => ({ id, ask: id, span: [days[0], days[days.length - 1]], sick: false, split: false, kind, start_date: days[0], end_date: days[days.length - 1], start_time: null, gone: [], days: days.map((date) => ({ date, q: kind === "연차" || kind === "병가" || kind === "재택" ? 4 : kind === "반반차" ? 1 : 2 })), ...o });
  const go = (list: Counted[], was: string[], now: string[], left = 15) => recount(list, new Set(was), new Set(now), { lots: [lot(left)], cuts: [], ready: true, blind: [] }, new Map()).map((x) => [x.id, x.days.map((d) => `${d.date.slice(8)}:${d.q}`).join(" ")]);
  it("새 휴일은 구분을 가리지 않고 빠지고, 지운 휴일은 신청할 때의 몫으로 돌아온다", () => {
    const list = [r(1, "연차", D), r(2, "오전 반차", [D[1]]), r(3, "반반차", [D[1]], { start_time: "16:00" })].slice(0, 1);
    expect(go(list, [], [D[1]])).toEqual([[1, "14:4 16:4 17:4 18:4"]]);
    expect(go([r(2, "오전 반차", [D[1]]), r(3, "반반차", [D[1]], { start_time: "16:00" }), r(4, "재택", [D[2]])], [], [D[1], D[2]])).toEqual([[2, ""], [3, ""], [4, ""]]);
    const empty = (id: number, kind: LeaveKind, start_time: string | null = null) => ({ ...r(id, kind, [D[1]], { start_time }), days: [] });
    expect(go([empty(2, "오전 반차"), empty(3, "반반차", "16:00")], [D[1]], [])).toEqual([[2, "15:2"], [3, "15:1"]]);
    expect(go([{ ...r(1, "연차", D), days: r(1, "연차", [D[0], D[4]]).days }], [D[1], D[2], D[3]], [D[3]])).toEqual([[1, "14:4 15:4 16:4 18:4"]]);
  });
  it("바뀌지 않은 날과 주말은 그대로이고, 그사이 그날로 낸 다른 신청과 겹치면 넣지 않는다", () => {
    expect(go([r(1, "연차", D)], [D[0]], [D[0]])).toEqual([]);
    expect(go([r(1, "연차", D)], [], ["2027-06-19"])).toEqual([]);
    const hole = { ...r(1, "연차", D), days: r(1, "연차", [D[0], D[2], D[3], D[4]]).days };
    expect(go([hole, r(2, "재택", [D[1]])], [D[1]], [])).toEqual([]);
  });
  it("병가: 남은 연차로 채운 건과 무급인 건을 한 기간으로 보고, 돌아온 날도 남은 연차부터 채운다", () => {
    const days = D.map((date) => ({ date, q: 4 })), s = sickSplit([lot(2)], [], days);
    const pair: Partial<Counted> = { ask: 1, span: [D[0], D[4]], sick: true };
    const two = [r(1, "연차", s.leave.map((d) => d.date), pair), r(2, "병가", s.sick.map((d) => d.date), pair)];
    expect(two.map((x) => x.days.length)).toEqual([2, 3]);
    // 연차 2일(14·15)과 병가 3일(16~18) 가운데 15일이 휴일이 되면 연차만 하루 준다
    expect(go(two, [], [D[1]], 2)).toEqual([[1, "14:4"]]);
    const less = [{ ...two[0], end_date: D[0], days: two[0].days.slice(0, 1) }, two[1]];
    expect(go(less, [D[1]], [], 2)).toEqual([[1, "14:4 15:4"]]);
    // 남은 연차가 없으면 돌아온 날은 무급인 건에 든다(두 건의 사이에 낀 날도 기간이다)
    expect(go(less, [D[1]], [], 1)).toEqual([[2, "15:4 16:4 17:4 18:4"]]);
  });
  it("모두 연차로 채운 병가도 돌아온 날의 모자란 몫은 병가(무급) 건이 새로 생긴다(id 0)", () => {
    const all = [r(1, "연차", [D[0], D[2]], { ask: 1, span: [D[0], D[4]], sick: true })];
    expect(go(all, [D[1]], [], 2)).toEqual([[0, "15:4"]]);
    expect(go(all, [D[1]], [], 3)).toEqual([[1, "14:4 15:4 16:4"]]);
    // 이틀이 함께 돌아오면 첫날에 새로 생긴 건에 다음 날도 든다
    expect(go([r(1, "연차", [D[0], D[3]], { ask: 1, span: [D[0], D[4]], sick: true })], [D[1], D[2]], [], 2)).toEqual([[0, "15:4 16:4"]]);
  });
  it("신청서의 「신청 뒤 남은 연차」도 같은 만큼 옮기고, 내년 연차로 쓴 날은 내년 것에서 옮긴다", () => {
    const u = (...d: string[]) => d.map((date) => ({ date, q: 4 })), blank = { given_q: null, left_q: null, next_given_q: null, next_q: null, next_use_q: null };
    const basis = (left: number, next: number, uses: string[] = []): Basis => ({ lots: [{ ...lot(1), q: left }, { id: -2028, legal: true, from: "2028-01-01", to: "2028-12-31", q: next }], cuts: [], uses: u(...uses) });
    expect(movedLeft({ created_at: "2027-06-01 10:00", left_q: 40 }, basis(60, 60), u(...D), u(...D.slice(1)))).toEqual({ ...blank, left_q: 44 });
    // 먼저 신청한 것이 있어도 등록했다가 지우면 처음 값으로 돌아온다
    const b = basis(8, 64, ["2028-01-06"]), one = { created_at: "2027-12-01 10:00", left_q: 4, next_q: 52, next_use_q: 8 }, full = u("2027-12-30", "2028-01-04", "2028-01-05"), cut = u("2027-12-30", "2028-01-05");
    const off = movedLeft(one, b, full, cut);
    expect(off).toEqual({ ...blank, left_q: 4, next_q: 56, next_use_q: 4 });
    expect(movedLeft({ ...one, ...off }, b, cut, full)).toEqual({ ...blank, left_q: 4, next_q: 52, next_use_q: 8 });
    // 그때의 연차로 모자라는 날은 그 뒤에 받은 연차에서 나간 것이라 부여에 더한다: 부여 = 신청 전 사용 + 이번 신청 + 남은 연차가 어긋나지 않는다
    const few = basis(4, 4), s1 = { created_at: "2027-12-01 10:00", given_q: 4, left_q: 0, next_given_q: 4, next_q: 0, next_use_q: 4 }, w1 = u("2027-12-30", "2028-01-04"), w2 = u("2027-12-29", "2027-12-30", "2028-01-04", "2028-01-05");
    const more = movedLeft(s1, few, w1, w2);
    expect(more).toEqual({ given_q: 8, left_q: 0, next_given_q: 8, next_q: 0, next_use_q: 8 });
    expect({ created_at: s1.created_at, ...movedLeft({ ...s1, ...more }, few, w2, w1) }).toEqual(s1);
    // 지난해 연차에서 나간 날은 올해 남은 연차를 바꾸지 않는다
    const old: Basis = { lots: [{ id: 2, legal: true, from: "2026-01-01", to: "2026-12-31", q: 20 }, lot(15)], cuts: [], uses: [] };
    expect(movedLeft({ created_at: "2027-01-05 10:00", left_q: 60 }, old, u("2026-12-30", "2026-12-31"), u("2026-12-30")).left_q).toBe(60);
  });
  it("아무 휴일도 바뀌지 않으면 바뀌는 신청이 없다", () => { expect(recount([r(1, "연차", D)], none, none, { lots: [lot(15)], cuts: [], ready: true, blind: [] }, new Map())).toEqual([]); });
});

describe("저장", () => {
  midYear();
  const T = "__t휴팀", P = "__t_lrc_";
  const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: `${P}${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
  const a = who("a", T), b = who("b", T), lead = who("lead", T, T), adm = who("adm", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo"), all = [a, b, lead, adm, ceo];
  const today = kstTodayIso(), y = Number(today.slice(0, 4)), hire = `${y - 4}-03-02`, none = async () => undefined;
  /** 월~금이 모두 일하는 날인 주 */
  const week = (from: string) => { for (let d = from; ; d = addDaysIso(d, 1)) { const w = workDays(d, addDaysIso(d, 4)); if (w.length === 5 && new Date(`${d}T00:00:00Z`).getUTCDay() === 1) return w; } };
  const W = week(addDaysIso(today, 7)), N = week(`${y + 1}-01-04`);
  const input = (kind: LeaveKind, s: string, e = s, start_time: string | null = null): LeaveInput => ({ kind, start_date: s, end_date: e, start_time, reason: "" });
  const ask = async (m: Member, v: LeaveInput) => requestLeave(m, v, planKey(await planLeave(m, v)), none);
  const yes = async (id: number) => { for (const m of [lead, ceo]) await approveLeave(m, id, leaveVer((await getLeave(id))!), none); };
  const start = async (m: Member, d: number) => startLeave(adm, m.neo_id, { hire_date: hire, start_date: `${y}-01-01`, lefts: d ? [{ to: `${y}-12-31`, q: d * DAY }] : [] }, bookVer(await leaveBook(m.neo_id)), none);
  const q = async (id: number) => (await getLeave(id))!.q, left = async (m: Member) => balance(await leaveBook(m.neo_id)).left / DAY;
  const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
  const off = (s: string, e = s, o: Record<string, string | number> = {}) => ({ kind: "휴일", title: "회사 휴일", start_date: s, end_date: e, ...o });
  const press = async (act: (f: FormData) => Promise<unknown>, o: Record<string, string | number>, m: Member = adm) => {
    acting.m = m;
    const e = await act(form({ _once: newOnceToken(), ...o })).catch((x: unknown) => x);
    if (!(e instanceof Moved)) return String((e as { msg?: string })?.msg ?? JSON.stringify(e));
    const u = new URL(e.url, "http://x");
    return u.searchParams.get("msg") ?? u.searchParams.get("error") ?? "";
  };
  const look = async (o: Record<string, string | number>) => { acting.m = adm; return (await askOff(form(o))) as { ok: boolean; msg: string; text?: string; key?: string }; };
  /** 화면처럼: 확인 창의 지문을 받아 함께 보낸다 */
  const save = async (o: Record<string, string | number>) => press(saveEvent, { ...o, _effect: (await look(o)).key ?? "" });
  const lastOff = async () => (await one<{ id: number }>("SELECT MAX(id) id FROM app_calendar WHERE by_id = ?", [adm.neo_id]))!.id;
  const withVer = async (id: number) => ({ id, _ver: calVer((await getEvent(id, adm))!) });
  const logs = () => rows<{ title: string; detail: string }>("SELECT title, detail FROM app_audit_log WHERE kind = 'leave' AND actor_id = ? ORDER BY id", [adm.neo_id]);

  let up = false;
  const clean = async () => {
    await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
    await exec("DELETE D FROM app_leave_paper_day D JOIN app_leave_paper R ON R.id = D.paper_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
    for (const t of ["app_leave_paper", "app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart(P)]);
    await exec("DELETE FROM app_calendar WHERE by_id LIKE ?", [likeStart(P)]);
    await exec("DELETE FROM app_audit_log WHERE actor_id LIKE ?", [likeStart(P)]);
  };
  beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
  beforeEach(async (ctx) => {
    if (!up) return ctx.skip();
    midYear();
    await clean();
    for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
  });
  afterAll(async () => { if (up) await clean(); await pool().end(); });

  it("등록: 바뀌는 신청을 먼저 보이고, 저장하면 대기·승인만 다시 세고 반려한 것은 그대로다", async () => {
    await start(a, 15); await start(b, 15);
    const [ok] = await ask(a, input("연차", W[0], W[4])), [wait] = await ask(b, input("연차", W[1], W[2]));
    await yes(ok);
    const [no] = await ask(b, input("오전 반차", W[3]));
    await rejectLeave(lead, no, leaveVer((await getLeave(no))!), "일정", none);
    const r = await look(off(W[1], W[3]));
    expect(r.text).toContain("사용 일수가 바뀌는 신청 2건");
    expect(r.text).toContain(": 5일 → 2일");
    expect(r.text).toContain(": 2일 → 0일");
    expect(r.text).toMatch(/저장하시겠습니까\?$/);
    expect(await press(saveEvent, { ...off(W[1], W[3]), _effect: r.key! })).toBe("등록했습니다.");
    expect([await q(ok), await q(wait), await q(no), await left(a), await left(b)]).toEqual([2 * DAY, 0, DAY / 2, 13, 15]);
    expect((await getLeave(ok))!.left_q).toBe(13 * DAY);
    const l = await logs();
    expect(l).toHaveLength(2);
    expect(l.map((x) => x.detail).join()).toMatch(/"days":\["5일","2일"\]/);
    // 쉬는 날이 남지 않은 신청은 캘린더에 그리지 않는다
    expect((await listCalendar(b, W[0], W[4])).filter((x) => x.kind === "연차").map((x) => x.title)).toEqual(["a 연차"]);
  });
  it("확인하지 않았거나 확인하는 사이 신청이 바뀌었으면 저장하지 않는다", async () => {
    await start(a, 15); await start(b, 15);
    const [id] = await ask(a, input("연차", W[0], W[1]));
    expect(await press(saveEvent, off(W[0]))).toContain(RECOUNT_STALE);
    const { key } = await look(off(W[0]));
    await ask(b, input("반반차", W[0], W[0], "16:00"));
    expect(await press(saveEvent, { ...off(W[0]), _effect: key! })).toContain(RECOUNT_STALE);
    expect([await q(id), await lastOff()]).toEqual([2 * DAY, null]);
    expect(await save(off(W[0]))).toBe("등록했습니다.");
    expect([await q(id), await left(b)]).toEqual([DAY, 15]);
  });
  it("날짜를 옮기거나 지우면 돌아온 날은 다시 세고 새 날은 뺀다. 겹치는 다른 휴일이 있으면 그대로 쉰다", async () => {
    await start(a, 15);
    const [id] = await ask(a, input("연차", W[0], W[4]));
    await save(off(W[0], W[1])); const first = await lastOff();
    await save(off(W[1])); const second = await lastOff();
    expect(await q(id)).toBe(3 * DAY);
    expect(await save({ ...off(W[1], W[2]), ...(await withVer(first)) })).toBe("저장했습니다.");
    expect([await q(id), await left(a)]).toEqual([3 * DAY, 12]);
    const gone = async (n: number) => { const r = await look({ id: n }); return [r.text, await press(removeEvent, { ...(await withVer(n)), _effect: r.key! })]; };
    const [text] = await gone(first);
    expect(text).toMatch(/: 3일 → 4일[\s\S]*삭제하시겠습니까\?$/);
    expect([await q(id), await left(a)]).toEqual([4 * DAY, 11]);
    await gone(second);
    expect([await q(id), await left(a), (await getLeave(id))!.left_q]).toEqual([5 * DAY, 10, 10 * DAY]);
  });
  it("휴일을 공지로 바꾸면 삭제한 것과 같고, 이름만 고치면 묻지 않는다", async () => {
    await start(a, 15);
    const [id] = await ask(a, input("연차", W[0], W[1]));
    await save(off(W[0])); const n = await lastOff();
    expect(await look({ ...off(W[0]), title: "창립일", id: n })).toMatchObject({ ok: true, text: "", key: "" });
    expect(await save({ ...off(W[0], W[0], { kind: "공지" }), ...(await withVer(n)) })).toBe("저장했습니다.");
    expect(await q(id)).toBe(2 * DAY);
  });
  it("휴일이 빠져 남은 연차가 모자라면 저장하지 않고 신청을 알려 준다", async () => {
    await start(a, 2);
    await save(off(W[0])); const n = await lastOff();
    const [id] = await ask(a, input("연차", W[0], W[1]));
    await ask(a, input("연차", W[2]));
    const r = await look({ id: n });
    expect(r).toMatchObject({ ok: false });
    expect(r.msg).toMatch(/남은 연차가 부족한 신청.*1일 → 2일/s);
    expect(await press(removeEvent, await withVer(n))).toContain("남은 연차가 부족한 신청");
    expect([await q(id), (await getEvent(n, adm))?.kind]).toEqual([DAY, "휴일"]);
  });
  it("병가를 연차와 나눈 신청: 빠진 날만큼 그 건에서 줄고, 신청서의 합이 맞는다", async () => {
    await start(a, 2);
    const [x, s] = await ask(a, input("병가", W[0], W[4]));
    expect([await q(x), await q(s)]).toEqual([2 * DAY, 3 * DAY]);
    await save(off(W[1], W[2])); const n = await lastOff();
    expect([await q(x), await q(s), await left(a)]).toEqual([DAY, 2 * DAY, 1]);
    await press(removeEvent, { ...(await withVer(n)), _effect: (await look({ id: n })).key! });
    expect([await q(x), await q(s), await left(a)]).toEqual([2 * DAY, 3 * DAY, 0]);
    // 나뉜 건의 기간은 그 건의 날이다: 첫날이 휴일이 되면 다음 날부터이고, 그 기간 안에 빠진 날은 없다
    await save(off(W[0]));
    expect(await leaveSheet((await getLeave(x))!)).toMatchObject({ r: { q: DAY, start_date: W[1], end_date: W[1] }, skipped: "" });
  });
  it("모두 연차로 채운 병가: 휴일을 지워 모자란 날은 병가(무급) 신청이 함께 생기고, 결재와 변경 기록이 이어진다", async () => {
    await start(a, 4);
    await save(off(W[1])); const n = await lastOff();
    const ids = await ask(a, input("병가", W[0], W[4])); await yes(ids[0]);
    expect([ids.length, await q(ids[0]), await left(a)]).toEqual([1, 4 * DAY, 0]);
    const was = (await getLeave(ids[0]))!, seen = await look({ id: n });
    expect(seen.ok).toBe(true);
    expect(seen.text).toMatch(/병가.*0일 → 1일/s);
    await press(removeEvent, { ...(await withVer(n)), _effect: seen.key! });
    const two = await rows<{ id: number; kind: string; status: string; ceo_id: string; start_date: string }>("SELECT id, kind, status, ceo_id, start_date FROM app_leave_request WHERE neo_id = ? ORDER BY id", [a.neo_id]);
    expect(two.map((x) => [x.kind, x.status, x.ceo_id])).toEqual([["연차", "승인", ceo.neo_id], ["병가", "승인", ceo.neo_id]]);
    const made = (await getLeave(two[1].id))!;
    expect([made.q, made.start_date, made.reason, made.created_at, await q(ids[0]), await left(a)]).toEqual([DAY, W[1], was.reason, was.created_at, 4 * DAY, 0]);
    expect((await logs()).filter((l) => l.title.includes("병가") || l.detail.includes("병가")).length).toBeGreaterThan(0);
  });
  it("해를 넘긴 신청: 내년에 쓴 날이 휴일이 되면 내년 연차가 늘고 신청한 때 적은 것도 함께 옮긴다", async () => {
    await start(a, 1);
    const [id] = await ask(a, input("연차", N[0], N[1]));
    const was = (await getLeave(id))!, next = async () => balanceNextYear(await leaveBook(a.neo_id)).left, n0 = await next();
    await save(off(N[0]));
    const now = (await getLeave(id))!;
    expect([now.q, now.left_q, now.next_q! - was.next_q!, was.next_use_q! - now.next_use_q!, await next() - n0]).toEqual([DAY, was.left_q, DAY, DAY, DAY]);
  });
  it("내년 날짜 신청이 여러 건이어도 휴일을 등록했다 삭제하면 모든 신청서가 처음 값으로 돌아온다", async () => {
    await start(a, 1);
    const ids: number[] = [];
    for (const v of [input("연차", N[0]), input("연차", N[1], N[2]), input("연차", N[3])]) ids.push(...(await ask(a, v)));
    const seen = async () => Promise.all(ids.map(async (id) => { const r = (await getLeave(id))!; return [r.q, r.left_q, r.next_q, r.next_use_q]; })), was = await seen();
    await save(off(N[0], N[2])); const n = await lastOff();
    expect(await seen()).not.toEqual(was);
    await press(removeEvent, { ...(await withVer(n)), _effect: (await look({ id: n })).key! });
    expect(await seen()).toEqual(was);
  });
  it("신청한 뒤 추가·공제·다른 신청의 취소가 있어도, 휴일을 등록했다 삭제하면 신청서가 처음 값으로 돌아온다", async () => {
    await start(a, 2);
    const seen = async (id: number) => { const r = (await getLeave(id))!; return [r.q, r.left_q, r.next_q, r.next_use_q]; };
    const [first] = await ask(a, input("연차", W[0])), [id] = await ask(a, input("연차", N[0], N[1])), was = await seen(id);
    // 올해 연차는 내년 날짜에 쓸 수 없다: 내년 신청의 올해 남은 연차는 하루다
    expect(was.slice(0, 2)).toEqual([2 * DAY, DAY]);
    await adjustLeave(adm, a.neo_id, { kind: "추가", from: today, to: `${y + 1}-12-31`, q: 5 * DAY, reason: "포상" }, none);
    await cancelLeave(a, first, leaveVer((await getLeave(first))!), "", none);
    await save(off(N[0])); const n = await lastOff();
    expect(await seen(id)).toEqual([DAY, was[1], was[2]! + DAY, was[3]! - DAY]);
    const gone = async (x: number) => press(removeEvent, { ...(await withVer(x)), _effect: (await look({ id: x })).key! });
    await gone(n);
    expect(await seen(id)).toEqual(was);
    // 바탕을 적기 전의 신청: 신청한 때의 것을 모아 같은 값이 되고, 그 바탕을 적어 둔다
    await exec("UPDATE app_leave_request SET basis = NULL, created_at = DATE_SUB(created_at, INTERVAL 2 MINUTE) WHERE neo_id = ?", [a.neo_id]);
    await exec("UPDATE app_leave_lot SET created_at = DATE_SUB(created_at, INTERVAL 5 MINUTE) WHERE neo_id = ? AND kind = '시작'", [a.neo_id]);
    await save(off(N[0]));
    expect(await seen(id)).toEqual([DAY, was[1], was[2]! + DAY, was[3]! - DAY]);
    await gone(await lastOff());
    expect(await seen(id)).toEqual(was);
    expect((await one<{ basis: string }>("SELECT basis FROM app_leave_request WHERE id = ?", [id]))!.basis).toContain(W[0]);
  });
  it("바탕을 적기 전의 신청: 입사일을 고치기 전에 바탕을 적어, 고친 뒤에도 신청서가 그대로다", async () => {
    await start(a, 2);
    const [id] = await ask(a, input("연차", N[0], N[1])), basis = async () => (await one<{ basis: string | null }>("SELECT basis FROM app_leave_request WHERE id = ?", [id]))!.basis;
    await exec("UPDATE app_leave_request SET basis = NULL WHERE id = ?", [id]);
    await exec("UPDATE app_leave_lot SET created_at = DATE_SUB(created_at, INTERVAL 5 MINUTE) WHERE neo_id = ? AND kind = '시작'", [a.neo_id]);
    const was = await basisFor((await getLeave(id))!), b = await leaveBook(a.neo_id), to = `${y - 2}-02-01`, e = await hireEffect(a.neo_id, b, to);
    await startLeave(adm, a.neo_id, { hire_date: to, start_date: null, lefts: [] }, bookVer(b), none, e.key);
    expect(JSON.parse((await basis())!)).toEqual(was);
  });
  it("결재 화면을 연 뒤 일수가 바뀌었으면 다시 확인하고 승인한다", async () => {
    await start(a, 15);
    const [id] = await ask(a, input("연차", W[0], W[1])), seen = leaveVer((await getLeave(id))!);
    await save(off(W[0]));
    await expect(approveLeave(lead, id, seen, none)).rejects.toThrow("신청 내용이나 결재가 바뀌었습니다");
  });
  it("보낸 사용촉진 문서에 적힌 날이면 그 문서도 알려 주고, 그날은 정하지 않은 것으로 돌아간다", async () => {
    await start(a, 15);
    const paper = (await exec("INSERT INTO app_leave_paper (neo_id, name, team, step, grp, hire_date, expires, doc_year, doc_no, q, sent_at) VALUES (?, 'a', ?, 2, '정기', ?, ?, ?, 99001, 4, NOW())", [a.neo_id, T, hire, `${y}-12-31`, y])).insertId;
    await exec("INSERT INTO app_leave_paper_day (paper_id, day, q) VALUES (?, ?, 4)", [paper, W[0]]);
    const r = await look(off(W[0]));
    expect(r.text).toMatch(/이 날짜로 보낸 사용촉진 문서 1건\na /);
    await press(saveEvent, { ...off(W[0]), _effect: r.key! });
    expect((await getPaper(paper))!.days.map((d) => d.state)).toEqual(["휴일"]);
  });
  it("관리팀이 아니면 바뀌는 신청을 알려 주지 않는다", async () => {
    await start(a, 15); await ask(a, input("연차", W[0]));
    acting.m = b;
    expect(await askOff(form(off(W[0])))).toMatchObject({ text: "", key: "" });
    expect(await adjustLeave(adm, a.neo_id, { kind: "추가", from: today, to: `${y}-12-31`, q: DAY, reason: "확인" }, none)).toBeGreaterThan(0);
  });
});
