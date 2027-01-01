/**
 * 여러 직원의 연차를 한 번에: 「N명 부여」(1-1 점검 30번)와 「시작 입력」 표(31번). 저장(leave/actions giveMany·saveStarts)과 화면.
 * 로컬 DB 에 닿지 않으면 건너뛴다. 시계는 올해 6월 15일에 세운다(midYear).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
class Moved extends Error { constructor(public url: string) { super(`redirect ${url}`); } }
const { acting } = vi.hoisted(() => ({ acting: { m: null as unknown, on: true } }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/leave" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, useRouter: () => ({}), usePathname: () => "/leave/members", useSearchParams: () => new URLSearchParams(), unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", async () => {
  const { noteActing } = await import("@/lib/once");
  const me = async () => { const m = { ...(acting.m as object) }; noteActing(m as never); return m; };
  return { requireUser: me, requireAdminTeam: me, requireMgmt: me, currentUser: me, resumeSession: async () => "" };
});
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules"), real = await orig<typeof import("@/lib/settings")>(), st = async () => ({ ...DEFAULTS, teams: [...DEFAULTS.teams, "__t내팀"], leaveOn: acting.on });
  const inMenuLock: typeof real.inMenuLock = (menu, fn, first) => real.inMenuLock(menu, (c) => fn(c, acting.on), first);
  return { ...real, inMenuLock, getSettings: st, readSettingsNow: st };
});

import { giveMany, saveStarts } from "@/app/(app)/leave/actions";
import LeaveMembersPage from "@/app/(app)/leave/members/page";
import LeaveMemberPage from "@/app/(app)/leave/members/[no]/page";
import { kstTodayIso } from "@/lib/dates";
import { exec, pool, rows } from "@/lib/db";
import { DAY, daysText, firstEnd, firstYear, planKey, workDays, yearGrant } from "@/lib/leaveRules";
import { balance, bookVer, dueOf, leaveBook, needsStart, notGiven, planLeave, requestLeave, startCounting, startLeave, type LeaveBook, type LotRow } from "@/lib/repo/leave";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

midYear();
const P = "__t_lb_", T = "__t묶팀", none = async () => undefined;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: P + id, neo_name: `묶음${id}`, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const a = who("가", T), b = who("나", T), n = who("신입", T), adm = who("관리", "관리팀", "admin"), ceo = who("대표", "대표", "ceo"), all = [a, b, n, adm, ceo];
const today = kstTodayIso(), y = Number(today.slice(0, 4)), hire = `${y - 4}-03-02`, fresh = `${y}-02-10`, END = `${y}-12-31`, each = yearGrant(hire, y)!.q;
const book = (m: Member) => leaveBook(m.neo_id);
type Cells = Record<string, string | number | string[]>;
const press = async (act: (f: FormData) => Promise<unknown>, o: Cells, me: Member = adm) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, String(x));
  acting.m = me;
  const e = await act(f).catch((x: unknown) => x);
  if (!(e instanceof Moved)) return String(e);
  const u = new URL(e.url, "http://x");
  return u.searchParams.get("msg") ?? u.searchParams.get("error") ?? "";
};
const show = async (me: Member, q: Record<string, string> = {}) => { acting.m = me; return renderToStaticMarkup(await LeaveMembersPage({ searchParams: Promise.resolve({ team: T, ...q }) })); };
/** 화면이 그린 숨은 칸의 값 */
const hidden = (html: string, name: string) => [...html.matchAll(new RegExp(`name="${name}" value="([^"]*)"`, "g"))].map((m) => m[1]);
const logs = () => rows<{ title: string; detail: string }>("SELECT title, detail FROM app_audit_log WHERE kind = 'leave' AND actor_id = ? ORDER BY id", [adm.neo_id]);

let up = false;
async function clean() {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart(P)]);
  await exec("DELETE FROM app_audit_log WHERE actor_id LIKE ?", [likeStart(P)]);
}
beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  midYear();
  acting.on = true;
  await clean();
  for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
});
afterAll(async () => { if (up) await clean(); await pool().end(); });

describe("직원별 연차의 내년 몫", () => {
  it("내년 연차를 신청한 직원은 목록과 직원 화면에서 본인 화면과 같은 내년 남은 연차·신청 중이 보인다. 신청하지 않은 직원에게는 없다", async () => {
    for (const m of [a, b]) await startLeave(adm, m.neo_id, { hire_date: hire, start_date: today, lefts: [{ to: END, q: 5 * DAY }] }, bookVer(await book(m)), none);
    const [d] = workDays(`${y + 1}-03-02`, `${y + 1}-03-31`), v = { kind: "연차" as const, start_date: d, end_date: d, start_time: null, reason: "" };
    await requestLeave(a, v, planKey(await planLeave(a, v)), none);
    const next = daysText(yearGrant(hire, y + 1)!.q - DAY), html = await show(adm), line = (m: Member) => html.split("<tr").find((x) => x.includes(m.neo_name!))!;
    expect([line(a).match(/내년 [^<]*/g), line(b).match(/내년 [^<]*/g)]).toEqual([["내년 1일", `내년 ${next}`], null]);
    const one = async (m: Member) => renderToStaticMarkup(await LeaveMemberPage({ params: Promise.resolve({ no: String(m.neo_no) }), searchParams: Promise.resolve({}) }));
    expect(await one(a)).toContain(`<span>내년 남은 연차</span><b>${next}</b></span><span class="stat"><span>내년 신청 중</span><b>1일</b>`);
    expect(await one(b)).not.toContain("내년 남은 연차");
  });
});

describe("N명 부여(30번)", () => {
  /** 지난해 말에 0일로 시작해 올해 정기분이 부여할 것으로 남은 직원. 기준일은 입력하는 해의 날짜라 시계를 그날로 옮겼다 돌아온다 */
  const ready = async (m: Member) => {
    vi.setSystemTime(new Date(`${y - 1}-12-31T10:00:00+09:00`));
    await startLeave(adm, m.neo_id, { hire_date: hire, start_date: `${y - 1}-12-31`, lefts: [] }, bookVer(await book(m)), none);
    midYear();
  };
  it("부여할 직원이 있으면 표 위에 단추가 있고, 창에 이름·일수·사용 기한이 모두 체크된 채 보인다. 대표에게는 없다", async () => {
    await ready(a); await ready(b);
    expect(await show(adm)).toMatch(/give=1"[^>]*>2(<!-- -->)?명 부여</);
    const win = (await show(adm, { give: "1" })).split("<dialog")[1];
    expect(win.match(/name="pick"[^>]*checked=""/g)).toHaveLength(2);
    expect([win.includes("묶음가"), win.includes(daysText(each)), win.includes(`${y}.12.31`), win.includes("2명 부여")]).toEqual([true, true, true, true]);
    expect(await show(ceo, { give: "1" })).not.toMatch(/명 부여|<dialog/);
  });
  it("고른 직원만 한 번에 부여하고, 직원마다 변경 기록이 남고, 다시 보내면 더 부여하지 않는다", async () => {
    await ready(a); await ready(b);
    const seen = hidden(await show(adm, { give: "1" }), "_seen");
    expect(seen).toHaveLength(2);
    expect(await press(giveMany, { pick: [String(a.neo_no)], _seen: seen })).toBe("1명에게 부여했습니다.");
    expect([dueOf(await book(a)).length, dueOf(await book(b)).length]).toEqual([0, 1]);
    const both = { pick: [String(a.neo_no), String(b.neo_no)], _seen: seen };
    expect([await press(giveMany, both), await press(giveMany, both)]).toEqual(["1명에게 부여했습니다.", "이미 부여했습니다."]);
    expect((await logs()).map((l) => l.title)).toEqual(["묶음가 연차", "묶음나 연차"]);
    expect(await show(adm)).not.toContain("명 부여");
  });
  it("확인하는 사이 한 명의 입사일이 바뀌었으면 아무도 부여하지 않는다. 고른 직원이 없으면 알린다", async () => {
    await ready(a); await ready(b);
    const seen = hidden(await show(adm, { give: "1" }), "_seen");
    await startLeave(adm, b.neo_id, { hire_date: `${y - 9}-03-02`, start_date: null, lefts: [] }, bookVer(await book(b)), none);
    expect(await press(giveMany, { pick: [String(a.neo_no), String(b.neo_no)], _seen: seen })).toContain("부여할 연차가 바뀌었습니다");
    expect((await book(a)).lots).toEqual([]);
    expect(await press(giveMany, { _seen: seen })).toContain("선택해 주세요");
  });
});

describe("시작 입력(31번)", () => {
  const cells = async () => ({ start_date: today, _seen: hidden(await show(adm, { start: "1" }), "_seen") });
  it("입력할 직원이 있으면 단추가 있고, 표에는 아직 입력하지 않은 직원만 있다. 첫해 매월분은 첫해 직원만 입력한다", async () => {
    await startLeave(adm, a.neo_id, { hire_date: hire, start_date: today, lefts: [{ to: END, q: DAY }] }, bookVer(await book(a)), none);
    await startLeave(adm, n.neo_id, { hire_date: fresh, start_date: null, lefts: [] }, bookVer(await book(n)), none);
    expect(await show(adm)).toMatch(/start=1"[^>]*>시작 입력</);
    const html = await show(adm, { start: "1" }), off = (s: string) => /<input[^>]*name="first_\d+"[^>]*>/.exec(s)![0].includes("disabled"), line = (m: Member) => html.split("<tr").find((x) => x.includes(m.neo_name!)) ?? "";
    expect([line(a), line(b).includes(`name="hire_${b.neo_no}"`), off(line(b)), off(line(n))]).toEqual(["", true, true, false]);
    expect(await show(ceo, { start: "1" })).not.toContain("첫해 매월분");
  });
  it("12월에 입사일만 입력한 직원은 해가 바뀌어도 「입력 전」으로 돌아가지 않고, 새로 생긴 연차를 세며, 부여 내역에 부여 전으로 보인다", async () => {
    await startLeave(adm, b.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await book(b)), none);
    const since = async (d: string) => { await exec("UPDATE app_leave_member SET first_on = ? WHERE neo_id = ?", [d, b.neo_id]); return book(b); }, jan = `${y}-01-01`;
    const dec = await since(`${y - 1}-12-10`);
    expect([needsStart(dec, `${y - 1}-12-31`), needsStart(dec, jan), balance(dec, jan).left, notGiven(dec, jan).map((g) => [g.from, g.q])]).toEqual([true, false, each, [[jan, each]]]);
    // 올해 세기 시작했으면 그 전에 쓴 일수를 모른다
    const late = await since(`${y}-01-05`);
    expect([needsStart(late), balance(late).left, notGiven(late)]).toEqual([true, 0, []]);
  });
  it("메뉴를 열기 전에 입력한 입사일은 메뉴를 연 날부터 센다: 그사이 해가 바뀌어도 「입력 전」이다", async () => {
    acting.on = false;
    try { await startLeave(adm, b.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await book(b)), none); } finally { acting.on = true; }
    expect([(await book(b)).first_on, needsStart(await book(b), `${y + 1}-01-02`)]).toEqual([null, true]);
    await startCounting(pool());
    expect([(await book(b)).first_on, needsStart(await book(b))]).toEqual([today, true]);
    await exec("UPDATE app_leave_member SET first_on = '2001-02-03' WHERE neo_id = ?", [b.neo_id]);
    await startCounting(pool());
    expect((await book(b)).first_on).toBe("2001-02-03");
  });
  it("부여를 눌러도 남은 연차는 그대로이고 부여할 것이 새로 나오지 않는다(입사일·처음 입력한 날·누르는 날·추가분을 바꿔 가며)", () => {
    const lot = (kind: LotRow["kind"], from: string, to: string, q: number, grant_key: string | null, id: number) => ({ id, neo_id: "", kind, grant_key, from_date: from, to_date: to, q, reason: "", memo: "" }) as unknown as LotRow;
    let n = 0;
    for (const hired of ["2023-03-02", "2026-11-20", "2027-01-20", "2027-06-01"]) for (const first of ["2027-06-05", "2027-12-10", "2028-01-05", null])
      for (const use of [[], ["2028-01-04", "2028-01-05", "2028-01-06"]]) for (const extra of [false, true]) for (const day of ["2027-12-31", "2028-01-01", "2028-01-19", "2028-01-20", "2028-01-21", "2028-06-02", "2028-11-21"]) {
        if (first && first > day) continue;
        const before: LeaveBook = { hire_date: hired, start_date: null, first_on: first, lots: extra ? [lot("추가", "2027-12-10", "2028-12-31", 8, null, 1)] : [], taken: use.filter((d) => d <= day).map((d) => ({ day: d, kind: "연차", q: 4, start_time: null, status: "승인" })) };
        if (needsStart(before, day)) continue;
        const after: LeaveBook = { ...before, lots: [...before.lots, ...dueOf(before, day).map((g, i) => lot("부여", g.from, g.to, g.q, g.key, 100 + i))] };
        expect([balance(after, day).left, needsStart(after, day), dueOf(after, day)], [hired, first, use.length, extra, day].join()).toEqual([balance(before, day).left, false, []]);
        n++;
      }
    expect(n).toBeGreaterThan(40);
  });
  it("저장 한 번으로 입력한 직원만 저장하고, 0일도 입력한 것으로 센다", async () => {
    expect(await press(saveStarts, { ...(await cells()), [`hire_${a.neo_no}`]: hire, [`left_${a.neo_no}`]: "7.25", [`hire_${n.neo_no}`]: fresh, [`left_${n.neo_no}`]: "0", [`first_${n.neo_no}`]: "3" })).toBe("2명의 연차를 저장했습니다.");
    expect([balance(await book(a)).left, balance(await book(n)).left, (await book(b)).hire_date]).toEqual([7.25 * DAY, 3 * DAY, null]);
    expect((await book(n)).lots.map((l) => l.to_date)).toEqual([firstEnd(fresh)]);
    expect([needsStart(await book(a)), needsStart(await book(n))]).toEqual([false, false]);
    expect(await logs()).toHaveLength(2);
  });
  it("한 명이라도 잘못이 있으면 누구인지 알리고 아무도 저장하지 않는다", async () => {
    const c = await cells(), ok = { [`hire_${a.neo_no}`]: hire, [`left_${a.neo_no}`]: "7" };
    expect(await press(saveStarts, { ...c, ...ok, [`left_${b.neo_no}`]: "3" })).toContain("묶음나 입사일");
    expect(await press(saveStarts, { ...c, ...ok, [`hire_${n.neo_no}`]: fresh, [`left_${n.neo_no}`]: "1" })).toContain("묶음신입 첫해 매월분");
    await startLeave(adm, b.neo_id, { hire_date: hire, start_date: today, lefts: [] }, bookVer(await book(b)), none);
    expect(await press(saveStarts, { ...c, ...ok, [`hire_${b.neo_no}`]: hire, [`left_${b.neo_no}`]: "3" })).toMatch(/묶음나|바뀌/);
    expect((await book(a)).hire_date).toBeNull();
    expect(await press(saveStarts, c)).toContain("입력한 직원이 없습니다");
  });
  it("관리팀 직원 본인은 표에 없고, 번호를 바꿔 보내도 저장하지 않는다(다른 관리팀 직원이 있을 때)", async () => {
    const adm2 = await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '묶음관리둘', '', '관리팀', 'admin', 1)", [`${P}adm2`]);
    expect(adm2.insertId).toBeGreaterThan(0);
    const html = await show(adm, { team: "관리팀", start: "1" });
    expect([html.includes("묶음관리둘"), html.includes(`hire_${adm.neo_no}"`)]).toEqual([true, false]);
    expect(await press(saveStarts, { start_date: today, _seen: `${adm.neo_no}|${bookVer(await book(adm))}`, [`hire_${adm.neo_no}`]: hire })).toContain("다른 관리팀 직원이 입력");
  });
  it("첫해 매월분을 따로 입력하는 직원: 입사 1년이 안 됐고 기한이 올해 말이 아닐 때", () => {
    expect([firstYear("2026-08-01", "2027-06-15"), firstYear("2026-06-15", "2027-06-15"), firstYear("2027-01-01", "2027-06-15"), firstYear("2020-01-02", "2027-06-15")]).toEqual(["2027-07-31", null, null, null]);
  });
  it("남은 연차가 비어 있는 동안 「부여」는 보조 단추다", async () => {
    const { GiveButton } = await import("@/app/(app)/leave/members/GiveButton"), g = { m: a, due: [{ key: `Y${y}`, from: today, to: END, q: each, name: "정기 부여" }], ver: "x", back: "/leave/members" };
    expect(renderToStaticMarkup(GiveButton({ ...g, first: true }))).not.toContain("primary");
    expect(renderToStaticMarkup(GiveButton(g))).toContain("btn primary");
  });
});
