/**
 * 내년 연차 미리 신청과 12-31 검토에서 고친 것(repo/leave, leave/actions): 신청서의 올해·내년, 팀을 옮긴 직원, 팀장이 보는 만큼, 본인 연차 조정, 퇴사 직원, 변경 기록의 이름.
 * 로컬 DB 에 닿지 않으면 건너뛴다. 시계는 올해 6월 15일에 세운다(midYear).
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

import { loadInbox } from "@/app/(app)/inbox/load";
import { addAdjust, approveLeaveAction, askHire, askLeave, cancelLeaveAction, giveLeave, rejectLeaveAction, saveMemo, saveStart } from "@/app/(app)/leave/actions";
import { saveMember } from "@/app/(app)/members/actions";
import { verOf } from "@/lib/action";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, pool, rows } from "@/lib/db";
import { DAY, planKey, workDays, yearGrant, type LeaveInput, type LeaveKind } from "@/lib/leaveRules";
import { leaveSigns } from "@/lib/leaveSheet";
import { newOnceToken } from "@/lib/onceToken";
import { listCalendar } from "@/lib/repo/calendar";
import {
  adjustLeave, approveLeave, balance, balanceNextYear, bookVer, cancelLeave, dueOf, futureLeaves, getLeave, GRANT_STALE, grantLeave, HIRE_STALE, hireEffect, LEAVE_GONE, leaveBook, leaveVer, listLeaves, listsLeave, myTurn, needsStart, OWN_LEAVE, planLeave,
  rejectLeave, requestLeave, seesLeave, startLeave,
  lotsOf,
} from "@/lib/repo/leave";
import { promoBoard, promoCount, readPaper, saveCompanyDays, sendPapers } from "@/lib/repo/leavePromo";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import { getMemberByNo, MEMBER_VER } from "@/lib/repo/members";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

midYear();
const T = "__t내팀", T2 = "__t새팀";
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: `__t_ln_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const staff = who("a", T), mate = who("b", T), lead = who("lead", T, T), lead2 = who("lead2", T2, T2), adm = who("adm", "관리팀", "admin"), adm2 = who("adm2", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
const all = [staff, mate, lead, lead2, adm, adm2, ceo];
const today = kstTodayIso(), y = Number(today.slice(0, 4)), hire = `${y - 4}-03-02`, days = workDays(addDaysIso(today, 1), addDaysIso(today, 40)), ahead = workDays(`${y + 1}-01-02`, `${y + 1}-03-31`);
const all_next = yearGrant(hire, y + 1)!.q, none = async () => undefined;
const input = (kind: LeaveKind, a: string, b = a): LeaveInput => ({ kind, start_date: a, end_date: b, start_time: null, reason: "" });
const ask = async (m: Member, v: LeaveInput) => requestLeave(m, v, planKey(await planLeave(m, v)), none);
const ver = async (id: number) => leaveVer((await getLeave(id))!), req = async (id: number) => (await getLeave(id))!;
const start = async (m: Member, d: number, hire_date = hire) => startLeave(adm, m.neo_id, { hire_date, start_date: `${y}-01-01`, lefts: [{ to: `${y}-12-31`, q: d * DAY }] }, bookVer(await leaveBook(m.neo_id)), none);
const yes = async (id: number) => { await approveLeave(lead, id, await ver(id), none); await approveLeave(ceo, id, await ver(id), none); };
/** 화면의 동작을 부르고 안내 글을 돌려준다 */
const as = async (m: Member, act: (f: FormData) => Promise<unknown>, o: Record<string, string | number>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, String(v));
  acting.m = m;
  const e = await act(f).catch((x: unknown) => x);
  if (!(e instanceof Moved)) return JSON.stringify(e);
  const u = new URL(e.url, "http://x");
  return u.searchParams.get("msg") ?? u.searchParams.get("error") ?? "";
};
const logs = () => rows<{ action: string; title: string; detail: string }>("SELECT action, title, detail FROM app_audit_log WHERE kind = 'leave' AND actor_id LIKE ? ORDER BY id", [likeStart("__t_ln_")]);

let up = false;
async function clean() {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart("__t_ln_")]);
  for (const t of ["app_leave_paper", "app_leave_request", "app_leave_lot", "app_leave_member", "fone_member", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_ln_")]);
  await exec("DELETE FROM app_audit_log WHERE actor_id LIKE ?", [likeStart("__t_ln_")]);
}
beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  midYear();
  await clean();
  for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
});
afterAll(async () => { if (up) await clean(); await pool().end(); });

describe("시작 입력과 쓴 일수를 모르는 연차(1차 재검토)", () => {
  const at = (d: string) => vi.setSystemTime(new Date(`${d}T10:00:00+09:00`)), book = () => leaveBook(staff.neo_id);
  it("남은 연차를 0일로 입력해도 기준일 전에 낸 신청만큼 더해 적고, 사유에 남긴다", async () => {
    const f = { neo_no: staff.neo_no, hire_date: `${y}-01-10` };
    await as(adm, saveStart, { ...f, _ver: bookVer(await book()) });
    // 첫해 직원이 입력 전에 내년 연차로 낸 신청은 그대로이고, 기준일 전 공제는 입력한 0일에 더해진다
    await exec("INSERT INTO app_leave_lot (neo_id, kind, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '공제', ?, ?, 2, '시험', '', '', NOW())", [staff.neo_id, `${y}-06-01`, `${y}-06-01`]);
    expect(await as(adm, saveStart, { ...f, start_date: today, left_days: "0", left_to: `${y}-12-31`, _ver: bookVer(await book()) })).toBe("저장했습니다.");
    expect((await book()).lots.filter((l) => l.kind === "시작").map((l) => [l.to_date, l.q, l.reason])).toEqual([[`${y}-12-31`, 2, "기준일 전에 신청하거나 공제한 0.5일 포함"]]);
    expect([balance(await book()).left, needsStart(await book())]).toEqual([0, false]);
  });
  it("기준일은 올해 날짜만 받는다: 지난해면 올해 1월 1일의 부여가 입력한 일수에 또 더해진다", async () => {
    await as(adm, saveStart, { neo_no: staff.neo_no, hire_date: hire, _ver: bookVer(await book()) });
    expect(await as(adm, saveStart, { neo_no: staff.neo_no, hire_date: hire, start_date: `${y - 1}-12-31`, left_days: "3", left_to: `${y}-12-31`, _ver: bookVer(await book()) })).toContain("올해 날짜");
  });
  it("12월에 입사일만 입력한 직원이 1월에 지난해 날짜로 신청하면 「부족」이 아니라 입력되지 않았다고 알리고, 병가는 무급인 까닭을 보인다", async () => {
    at(`${y - 1}-12-15`);
    await startLeave(adm, staff.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await book()), none);
    at(`${y}-01-10`);
    const d = workDays(`${y - 1}-12-20`, `${y - 1}-12-30`)[0];
    await expect(planLeave(staff, input("연차", d))).rejects.toThrow("남은 연차가 입력되지 않았습니다");
    expect(await planLeave(staff, input("병가", d))).toMatchObject({ blind: true, parts: [{ kind: "병가" }] });
    // 관리팀이 그 기간의 연차를 추가하면 연차로 신청할 수 있다. 새해 연차는 모르는 것이 없다
    await adjustLeave(adm, staff.neo_id, { kind: "추가", from: `${y - 1}-12-01`, to: `${y - 1}-12-31`, q: DAY, reason: "지난해 남은 연차" }, none);
    expect((await planLeave(staff, input("병가", d))).parts.map((x) => x.kind)).toEqual(["연차"]);
    // 이미 세고 있는 연차는 시작 입력으로 바꿀 수 없다(부여를 누르기 전이어도)
    await expect(startLeave(adm, staff.neo_id, { hire_date: hire, start_date: `${y}-01-10`, lefts: [] }, bookVer(await book()), none)).rejects.toThrow("추가나 공제로");
  });
  const save = async (o: Record<string, string>) => as(adm, saveStart, { neo_no: staff.neo_no, hire_date: hire, left_to: `${y}-12-31`, ...o, _ver: bookVer(await book()) });
  it("새 입사자는 「입력 전」이 아니라 0일이고, 입사일과 기준일을 함께 입력할 수 있다", async () => {
    await startLeave(adm, staff.neo_id, { hire_date: addDaysIso(today, -10), start_date: null, lefts: [] }, bookVer(await book()), none);
    expect([needsStart(await book()), balance(await book()).left]).toEqual([false, 0]);
    await expect(planLeave(staff, input("연차", days[0]))).rejects.toThrow("부족합니다");
    await startLeave(adm, mate.neo_id, { hire_date: addDaysIso(today, -10), start_date: today, lefts: [] }, bookVer(await leaveBook(mate.neo_id)), none);
    expect(needsStart(await leaveBook(mate.neo_id))).toBe(false);
  });
  it("남은 일수를 입력한 직원도 지난해 연차는 모르는 것이라, 지난해 날짜는 「부족」이 아니고 공제도 그 기간의 연차를 먼저 추가하라고 알린다", async () => {
    at(`${y}-01-10`);
    expect(await save({ start_date: `${y}-01-04`, left_days: "10" })).toBe("저장했습니다.");
    const d = workDays(`${y - 1}-12-20`, `${y - 1}-12-30`)[0];
    await expect(planLeave(staff, input("연차", d))).rejects.toThrow("남은 연차가 입력되지 않았습니다");
    await expect(adjustLeave(adm, staff.neo_id, { kind: "공제", from: d, to: d, q: DAY, reason: "시험" }, none)).rejects.toThrow("그 기간의 연차를 먼저 추가해 주세요");
    // 지난해 연차에서 나간 신청: 올해 표는 없고 사용 기한은 지난해 끝이다
    await adjustLeave(adm, staff.neo_id, { kind: "추가", from: `${y - 1}-12-01`, to: `${y - 1}-12-31`, q: DAY, reason: "지난해 남은 연차" }, none);
    const [id] = await ask(staff, input("연차", d));
    expect(await leaveSheet(await req(id), staff)).toMatchObject({ until: [`${y - 1}-12-31`], left: null });
    expect(balance(await book()).left).toBe(10 * DAY);
  });
  it("먼저 추가한 연차도 입력한 남은 일수에 들어 있다: 두 번 세지 않고, 그보다 적은 일수는 받지 않는다", async () => {
    await startLeave(adm, staff.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await book()), none);
    await adjustLeave(adm, staff.neo_id, { kind: "추가", from: `${y}-01-01`, to: `${y}-12-31`, q: 2 * DAY, reason: "포상" }, none);
    expect(await save({ start_date: today, left_days: "1" })).toContain("추가한 연차가 2일 남아 있습니다");
    expect(await save({ start_date: today, left_days: "7" })).toBe("저장했습니다.");
    expect([balance(await book()).left, (await book()).lots.find((l) => l.kind === "시작")]).toMatchObject([7 * DAY, { q: 5 * DAY, reason: "추가한 연차 2일 제외" }]);
  });
  it("기준일에 아직 입사 전이면 남은 일수는 0일만 받는다", async () => {
    const o = { hire_date: today, start_date: addDaysIso(today, -5) };
    expect(await save({ ...o, left_days: "3" })).toContain("입사 전인 직원");
    expect(await save({ ...o, left_days: "0" })).toBe("저장했습니다.");
  });
});

describe("부여를 누르는 때와 상관없이 같은 일수", () => {
  const at = (d: string) => vi.setSystemTime(new Date(`${d}T10:00:00+09:00`)), book = () => leaveBook(staff.neo_id);
  const give = async (...keys: string[]) => grantLeave(adm, staff.neo_id, keys, none);
  /** 첫해 직원: 기준일 뒤 6월 1일(M10)·7월 1일(M11)에 매월분이 생기고 7월 31일에 끝난다. 정기분은 4일 남음 */
  const first = async () => {
    at(`${y}-05-15`);
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 1}-08-01`, start_date: `${y}-05-15`, lefts: [{ to: `${y}-12-31`, q: 4 * DAY }] }, bookVer(await book()), none);
    at(`${y}-06-15`);
    const [id] = await ask(staff, input("연차", workDays(`${y}-06-16`, `${y}-06-30`)[0]));
    await yes(id);
  };
  it("부여 전에 쓴 매월분은 기한이 지나도 정기분으로 옮겨 가지 않고, 쓴 줄만 관리팀이 부여할 수 있다", async () => {
    await first();
    at(`${y}-08-01`);
    const want = { granted: 4 * DAY, used: 0, waiting: 0, left: 4 * DAY }, next = balanceNextYear(await book());
    expect(balance(await book())).toEqual(want);
    expect(dueOf(await book()).map((g) => g.key)).toEqual(["M10"]);
    expect(await give("M10")).toBe(1);
    expect([balance(await book()), balanceNextYear(await book()), dueOf(await book())]).toEqual([want, next, []]);
  });
  it("남은 일수 입력 없이 부여만 한 직원에게, 처음 부여하기 전에 끝난 연차가 생기지 않는다", async () => {
    at(`${y}-08-20`);
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 3}-08-01`, start_date: null, lefts: [] }, bookVer(await book()), none);
    await give(`Y${y}`);
    await expect(ask(staff, input("연차", workDays(`${y - 1}-11-01`, `${y - 1}-11-30`)[0]))).rejects.toThrow("남은 연차가 입력되지 않았습니다");
    expect(dueOf(await book())).toEqual([]);
  });
  it("입사일만 입력한 직원이 미리 신청해 쓴 뒤 처음 부여해도, 부여한 날이 매월분 기한 앞이든 뒤든 같다", async () => {
    const got = [];
    for (const day of [`${y}-07-31`, `${y}-08-01`]) {
      await clean();
      for (const m of all) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager]);
      at(`${y - 1}-12-20`);
      await startLeave(adm, staff.neo_id, { hire_date: `${y - 1}-08-01`, start_date: null, lefts: [] }, bookVer(await book()), none);
      const [id] = await ask(staff, input("연차", workDays(`${y}-01-04`, `${y}-01-31`)[0]));
      await yes(id);
      at(day);
      await give(`Y${y}`);
      at(`${y}-08-02`);
      got.push(balance(await book()));
    }
    expect(got[1]).toEqual(got[0]);
  });
  it("입사일만 입력한 직원이 매월분 기한 뒤 처음 부여받고 그 기한 안의 지난 날짜를 신청해도, 신청 전과 뒤에 같은 줄로 센다", async () => {
    at(`${y - 1}-12-20`);
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 1}-08-01`, start_date: null, lefts: [] }, bookVer(await book()), none);
    at(`${y}-08-02`);
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 1}-08-01`, start_date: null, lefts: [] }, bookVer(await book()), none);
    await give(`Y${y}`);
    const was = balance(await book()), lines = lotsOf(await book(), `${y}-08-02`).length;
    await ask(staff, input("연차", workDays(`${y}-07-01`, `${y}-07-31`)[0]));
    // 지난 날은 7월 31일에 끝난 매월분에서 쓴 것이라 올해 남은 연차는 그대로다
    expect(balance(await book()).left).toBe(was.left);
    expect(lotsOf(await book(), `${y}-08-02`)).toHaveLength(lines);
  });
  it("부여 전인 연차가 있으면 그 직원의 촉진 문서는 1차·2차 모두 보낼 수 없고, 정기분 일수는 부여한 뒤와 같다", async () => {
    await first();
    at(`${y}-07-05`);
    const row = async (step: "first" | "second") => (await promoBoard())[step].rows.find((r) => r.neo_id === staff.neo_id && r.grp === "정기")!;
    const pick = (r: Awaited<ReturnType<typeof row>>) => ({ neo_no: r.neo_no, grp: r.grp, expires: r.expires, seen: r.seen });
    const before = await row("first"), n = await promoCount();
    expect(before).toMatchObject({ due: true, ready: false, granted: 4 * DAY, left: 4 * DAY });
    await expect(sendPapers(adm, 1, [pick(before)], none)).rejects.toThrow();
    await give("M10", "M11");
    expect(await row("first")).toMatchObject({ due: false, ready: true, granted: 4 * DAY, left: 4 * DAY });
    expect(await promoCount()).toBeGreaterThan(n);
    const { sent } = await sendPapers(adm, 1, [pick(await row("first"))], none);
    await readPaper(staff, sent[0].id, none);
    at(`${y}-07-22`);
    expect(await row("second")).toMatchObject({ due: false, q: 4 * DAY });
    const tabs = await promoCount();
    await exec("DELETE FROM app_leave_lot WHERE neo_id = ? AND grant_key = 'M11'", [staff.neo_id]);
    const held = await row("second");
    expect(held).toMatchObject({ due: true, ready: false, q: 4 * DAY });
    expect(await promoCount()).toBe(tabs); // 부여가 남아 막힌 2차도 탭 숫자에 남는다: 발송 기한은 그대로 지나간다
    await expect(saveCompanyDays(adm, pick(held), [], none)).rejects.toThrow("그사이");
  });
  it("신청서의 부여와 사용은 신청한 때 그대로다: 그 뒤 입사일을 바로잡아도 「신청 전 사용」이 생기지 않는다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", ahead[0])), want = { granted: all_next, before: 0, q: DAY, left: all_next - DAY };
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 9}-03-02`, start_date: null, lefts: [] }, bookVer(await leaveBook(staff.neo_id)), none);
    expect(balanceNextYear(await book()).granted).toBeGreaterThan(all_next);
    expect((await leaveSheet(await req(id), staff)).next).toEqual(want);
  });
});

describe("내년 연차 미리 신청", () => {
  it("올해 남은 연차는 그대로이고, 신청서는 올해와 내년을 나눠 적으며, 1월 1일에 부여하면 미리 쓴 만큼 빠져 있다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", ahead[0], ahead[1])), last = workDays(`${y}-12-28`, `${y}-12-31`).at(-1)!;
    const book = () => leaveBook(staff.neo_id);
    expect([balance(await book()).left, balanceNextYear(await book()).left]).toEqual([5 * DAY, all_next - 2 * DAY]);
    const only = await leaveSheet(await req(id), staff);
    expect([only.left, only.next, only.leftAfter, only.nextAfter, only.until]).toEqual([null, { granted: all_next, before: 0, q: 2 * DAY, left: all_next - 2 * DAY }, null, all_next - 2 * DAY, [`${y + 1}-12-31`]]);
    // 해를 넘기는 신청(먼저 신청한 날과 겹치지 않게 먼저 것을 취소한다)
    await cancelLeave(staff, id, await ver(id), "", none);
    const [both] = await ask(staff, input("연차", last, ahead[0])), s = await leaveSheet(await req(both), staff);
    expect([s.left, s.next, s.until]).toEqual([{ granted: 5 * DAY, before: 0, q: DAY, left: 4 * DAY }, { granted: all_next, before: 0, q: DAY, left: all_next - DAY }, [`${y}-12-31`, `${y + 1}-12-31`]]);
    await yes(both);
    vi.setSystemTime(new Date(`${y + 1}-01-02T03:00:00Z`));
    expect(await grantLeave(adm, staff.neo_id, dueOf(await book()).map((g) => g.key), none)).toBe(1);
    expect(balance(await book())).toEqual({ granted: all_next, used: DAY, waiting: 0, left: all_next - DAY });
    expect(await leaveSheet(await req(both), staff)).toMatchObject({ left: s.left, next: s.next });
  });
  it("1월 1일부터 관리팀이 부여를 누르기 전에도 그해 연차를 신청할 수 있고, 부여해도 두 번 세지 않는다. 입사일만 입력한 직원은 세지 않는다", async () => {
    await start(staff, 5);
    vi.setSystemTime(new Date(`${y + 1}-01-02T03:00:00Z`));
    const day = workDays(`${y + 1}-01-05`, `${y + 1}-01-20`)[0], book = () => leaveBook(staff.neo_id);
    const [id] = await ask(staff, input("연차", day)), want = { granted: all_next, used: 0, waiting: DAY, left: all_next - DAY };
    expect(balance(await book())).toEqual(want);
    expect((await leaveSheet(await req(id), staff)).until).toEqual([`${y + 1}-12-31`]);
    await grantLeave(adm, staff.neo_id, dueOf(await book()).map((g) => g.key), none);
    expect(balance(await book())).toEqual(want);
    await startLeave(adm, mate.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await leaveBook(mate.neo_id)), none);
    expect(balance(await leaveBook(mate.neo_id)).left).toBe(0);
  });
  it("첫해 매월분도 때가 되면 관리팀이 부여를 누르기 전부터 센다: 연차를 신청할 수 있고 병가가 무급이 되지 않는다. 부여해도 두 번 세지 않는다", async () => {
    await startLeave(adm, staff.neo_id, { hire_date: `${y}-02-01`, start_date: `${y}-04-15`, lefts: [{ to: `${y + 1}-01-31`, q: DAY }] }, bookVer(await leaveBook(staff.neo_id)), none);
    const book = () => leaveBook(staff.neo_id), keys = dueOf(await book()).map((g) => g.key);
    // 6월 15일: 5월 1일·6월 1일분이 때가 됐다. 7월 1일분은 아직 세지 않는다
    expect([keys, balance(await book()).left]).toEqual([["M3", "M4"], 3 * DAY]);
    const sick = await planLeave(staff, input("병가", days[0], days[1]));
    expect(sick.parts.map((x) => [x.kind, x.q])).toEqual([["연차", 2 * DAY]]);
    await ask(staff, input("연차", days[0], days[2]));
    await expect(ask(staff, input("연차", days[4]))).rejects.toThrow("부족합니다");
    const want = { granted: 3 * DAY, used: 0, waiting: 3 * DAY, left: 0 };
    expect(balance(await book())).toEqual(want);
    await grantLeave(adm, staff.neo_id, keys, none);
    expect(balance(await book())).toEqual(want);
  });
  it("내후년 날짜는 받지 않는다(12-31 사용자 결정)", async () => {
    await start(staff, 5);
    const at = workDays(`${y + 2}-01-02`, `${y + 2}-01-31`)[0];
    for (const v of [input("연차", at), input("병가", at), input("재택", at), input("연차", workDays(`${y + 1}-12-28`, `${y + 1}-12-31`)[0], at)]) await expect(ask(staff, v)).rejects.toThrow("작년부터 내년까지의 날짜만");
  });
  it("동시에 신청해도 내년에 부여할 일수를 넘지 않고, 입사일을 바꿔 모자라게 하면 막는다", async () => {
    await startLeave(adm, staff.neo_id, { hire_date: `${y}-01-02`, start_date: null, lefts: [] }, bookVer(await leaveBook(staff.neo_id)), none);
    const n = Math.floor(yearGrant(`${y}-01-02`, y + 1)!.q / DAY);
    await ask(staff, input("연차", ahead[0], ahead[n - 2]));
    const go = await Promise.allSettled([ahead[n], ahead[n + 1], ahead[n + 2]].map((d) => ask(staff, input("연차", d))));
    expect(go.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    await expect(startLeave(adm, staff.neo_id, { hire_date: `${y}-05-01`, start_date: null, lefts: [] }, bookVer(await leaveBook(staff.neo_id)), none)).rejects.toThrow("이미 신청한 연차");
  });
  it("결재 대기에는 내년 날짜가 있는 신청에만 내년 남은 연차가 있다", async () => {
    await start(staff, 5);
    await ask(staff, input("연차", days[0]));
    await ask(staff, input("연차", ahead[0]));
    expect((await loadInbox(lead)).leaves.map((x) => [x.left, x.nextLeft])).toEqual([[4 * DAY, null], [4 * DAY, all_next - DAY]]);
  });
});

describe("팀을 옮긴 직원과 이름을 바꾼 직원", () => {
  it("결재 차례·열람·캘린더·같은 날 일정·목록이 모두 지금 팀이다. 신청서에는 신청한 때의 이름과 팀이 남는다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", days[0]));
    await ask(mate, input("재택", days[0]));
    await exec("UPDATE fone_member SET neo_subteam = ?, neo_name = '새이름' WHERE neo_id = ?", [T2, staff.neo_id]);
    const r = await req(id), cal = async (m: Member) => (await listCalendar(m, days[0], days[0])).filter((i) => i.key === `leave-${id}`).map((i) => [i.title, i.team, i.open !== null]);
    expect([r.team, r.name, r.asked_team, r.asked_name, leaveSigns({ ...r }, "팀장")[0].name]).toEqual([T2, "새이름", T, "a", "a"]);
    expect([await myTurn(lead, r), await myTurn(lead2, r), seesLeave(lead, r), seesLeave(lead2, r)]).toEqual([null, "팀장", false, true]);
    expect([await cal(lead), await cal(mate), await cal(lead2), await cal(adm)]).toEqual([[], [], [["새이름 연차", "", true]], [["새이름 연차", T2, true]]]);
    expect([(await listLeaves({ team: T2 })).map((x) => x.id), (await listLeaves({ team: T })).some((x) => x.id === id)]).toEqual([[id], false]);
    const mine = (await loadInbox(lead2)).leaves;
    expect([mine.map((x) => x.r.id), mine[0].near]).toEqual([[id], []]);
  });
  it("팀장이 둘이어도 팀장 본인의 신청은 바로 대표 차례다", async () => {
    const [id] = await ask(adm, input("재택", days[0])), r = await req(id);
    expect([await myTurn(adm2, r), await myTurn(ceo, r)]).toEqual([null, "대표"]);
  });
});

describe("권한", () => {
  it("팀장에게는 신청 뒤 남은 연차만 보낸다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", days[0], days[1])), r = await req(id);
    const [mine, his, unknown] = [await leaveSheet(r, staff), await leaveSheet(r, lead), await leaveSheet(r)];
    expect(mine).toMatchObject({ full: true, hire, left: { granted: 5 * DAY }, leftAfter: 3 * DAY });
    for (const s of [his, unknown]) expect(s).toMatchObject({ full: false, hire: null, until: [], left: null, next: null, leftAfter: 3 * DAY, r: { memo: "", left_q: null } });
    expect((await leaveSheet(r, adm)).full && (await leaveSheet(r, ceo)).full).toBe(true);
  });
  it("볼 수 없는 신청 번호로 저장하면 없는 신청과 같은 답이다", async () => {
    const [id] = await ask(staff, input("재택", days[0]));
    for (const m of [mate, lead2]) for (const go of [() => approveLeave(m, id, "x", none), () => rejectLeave(m, id, "x", "사유", none), () => cancelLeave(m, id, "x", "사유", none)]) await expect(go()).rejects.toThrow(LEAVE_GONE);
  });
  it("관리팀 직원은 본인 연차를 혼자 조정하지 못한다. 맡길 관리팀 직원이 없으면 막지 않는다", async () => {
    const own = () => adjustLeave(adm, adm.neo_id, { kind: "추가", from: today, to: `${y}-12-31`, q: DAY, reason: "보상" }, none);
    await expect(startLeave(adm, adm.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await leaveBook(adm.neo_id)), none)).rejects.toThrow(OWN_LEAVE);
    await startLeave(adm2, adm.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await leaveBook(adm.neo_id)), none);
    await expect(own()).rejects.toThrow(OWN_LEAVE);
    const other = (await rows<{ n: string }>("SELECT neo_id n FROM fone_member WHERE neo_subteam IN ('관리팀', '경영관리') AND neo_auth <> 0 AND neo_id NOT LIKE ?", [likeStart("__t_ln_")])).length;
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = ?", [adm2.neo_id]);
    if (!other) expect(await own()).toBeGreaterThan(0);
  });
  it("퇴사해 로그인을 막은 직원도 연차 기록이 있으면 목록에 남고, 앞날 신청은 취소되지 않은 채 알려 준다", async () => {
    await start(staff, 5);
    const [a] = await ask(staff, input("연차", days[3])), [b] = await ask(staff, input("재택", days[1]));
    await cancelLeave(staff, (await ask(staff, input("재택", days[5])))[0], await ver((await listLeaves({ neo_id: staff.neo_id }))[0].id), "", none);
    const cur = (await getMemberByNo(staff.neo_no))!;
    expect(await as(adm, saveMember, { neo_no: staff.neo_no, neo_name: "a", neo_id: staff.neo_id, neo_subteam: T, neo_auth: 0, _ver: verOf(cur, MEMBER_VER) })).toContain("남은 연차·휴가 신청 2건은 「연차 > 전체 신청」에서 취소해 주세요");
    expect((await futureLeaves(staff.neo_id)).map((r) => [r.id, r.status])).toEqual([[b, "대기"], [a, "대기"]]);
    const gone = { ...staff, neo_auth: 0 };
    expect([listsLeave(gone, await leaveBook(staff.neo_id)), listsLeave({ ...mate, neo_auth: 0 }, await leaveBook(mate.neo_id)), listsLeave(mate, await leaveBook(mate.neo_id)), listsLeave(ceo, await leaveBook(ceo.neo_id))]).toEqual([true, false, true, false]);
  });
});

describe("부여와 시작 입력", () => {
  it("이미 부여했으면 그대로 알리고, 그사이 입사일이 바뀌었으면 다시 확인하게 한다", async () => {
    await startLeave(adm, staff.neo_id, { hire_date: hire, start_date: null, lefts: [] }, bookVer(await leaveBook(staff.neo_id)), none);
    const book = await leaveBook(staff.neo_id), keys = dueOf(book).map((g) => g.key), seen = bookVer(book);
    await expect(grantLeave(adm, staff.neo_id, ["Y1999"], none)).rejects.toThrow(GRANT_STALE);
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 9}-03-02`, start_date: null, lefts: [] }, seen, none);
    await expect(grantLeave(adm, staff.neo_id, keys, none, seen)).rejects.toThrow(GRANT_STALE);
    const f = { neo_no: staff.neo_no, key: keys[0] };
    expect([await as(adm, giveLeave, f), await as(adm, giveLeave, f)]).toEqual(["부여했습니다.", "이미 부여했습니다."]);
  });
  it("기준일은 오늘까지만 받고, 첫해 매월분을 입력한 뒤 입사일을 바꾸면 그 기한도 함께 옮긴다(28번)", async () => {
    const f = { neo_no: staff.neo_no, hire_date: hire, left_days: "3", left_to: `${y}-12-31` };
    expect(await as(adm, saveStart, { ...f, start_date: addDaysIso(today, 1), _ver: bookVer(await leaveBook(staff.neo_id)) })).toContain("기준일은 오늘까지");
    const hired = `${y}-02-01`;
    await startLeave(adm, mate.neo_id, { hire_date: hired, start_date: today, lefts: [{ to: `${y + 1}-01-31`, q: DAY }] }, bookVer(await leaveBook(mate.neo_id)), none);
    const to = async (h: string) => startLeave(adm, mate.neo_id, { hire_date: h, start_date: null, lefts: [] }, bookVer(await leaveBook(mate.neo_id)), none, (await hireEffect(mate.neo_id, await leaveBook(mate.neo_id), h)).key);
    await to(`${y}-03-01`);
    expect((await leaveBook(mate.neo_id)).lots.map((l) => [l.kind, l.to_date, l.q])).toEqual([["시작", addDaysIso(`${y + 1}-03-01`, -1), DAY]]);
    // 새 입사일로는 첫해가 기준일 전에 끝났으면 옮길 수 없다
    await expect(to(`${y - 3}-03-01`)).rejects.toThrow("첫해 매월분을 새 입사일로 옮길 수 없습니다");
  });

  describe("부여한 뒤 입사일을 고치면(1-1 점검 28번)", () => {
    const book = () => leaveBook(staff.neo_id);
    const set = async (h: string, effect = "") => startLeave(adm, staff.neo_id, { hire_date: h, start_date: null, lefts: [] }, bookVer(await book()), none, effect);
    const look = async (h: string) => hireEffect(staff.neo_id, await book(), h);
    const given = async () => (await book()).lots.filter((l) => l.kind === "부여").map((l) => [l.grant_key, l.q / DAY, l.from_date, l.to_date]);
    const open = async (h = hire) => { await set(h); await grantLeave(adm, staff.neo_id, dueOf(await book()).map((g) => g.key), none); };
    it("확인하지 않은 저장은 막고, 확인하면 부여한 줄의 일수를 다시 세고 변경 기록에 앞뒤를 남긴다", async () => {
      await open();
      const h = `${y - 9}-03-02`, q0 = yearGrant(hire, y)!.q / DAY, q1 = yearGrant(h, y)!.q / DAY, [lot] = (await book()).lots;
      expect(q1).toBeGreaterThan(q0);
      await expect(set(h)).rejects.toThrow(HIRE_STALE);
      const e = await look(h);
      expect(e.text).toContain(`: ${q0}일 → ${q1}일`);
      expect(e.text).toContain(`남은 연차: ${q0}일 → ${q1}일`);
      expect(await as(adm, saveStart, { neo_no: staff.neo_no, hire_date: h, _ver: bookVer(await book()), _effect: e.key })).toBe("저장했습니다.");
      expect(await given()).toEqual([[`Y${y}`, q1, `${y}-01-01`, `${y}-12-31`]]);
      expect((await book()).lots[0].id).toBe(lot.id);
      expect((await logs()).at(-1)!.detail).toMatch(new RegExp(`"grants":\\["정기 부여 ${q0}일[^"]*","정기 부여 ${q1}일`));
      expect(dueOf(await book())).toEqual([]);
    });
    it("세기 시작하기 전부터 다니던 직원으로 바뀌면 「입력 전」이 되고, 남은 일수를 입력하면 이미 쓴 날이 두 번 빠지지 않는다", async () => {
      await set(`${y}-02-01`);
      await exec("UPDATE app_leave_member SET first_on = ? WHERE neo_id = ?", [`${y}-02-05`, staff.neo_id]);
      await grantLeave(adm, staff.neo_id, dueOf(await book()).map((g) => g.key), none);
      expect(await given()).toHaveLength(4);
      const past = workDays(addDaysIso(today, -10), addDaysIso(today, -1))[0];
      await ask(staff, input("연차", past)); await ask(staff, input("연차", days[0]));
      const e = await look(hire);
      expect(e.text).toContain("남은 연차: 2일 → 입력 전");
      await set(hire, e.key);
      expect([needsStart(await book()), await given()]).toEqual([true, []]);
      const fill = async (left: number) => startLeave(adm, staff.neo_id, { hire_date: hire, start_date: today, lefts: [{ to: `${y}-12-31`, q: left }] }, bookVer(await book()), none);
      await expect(fill(DAY / 2)).rejects.toThrow("입력한 남은 일수보다 많습니다");
      await fill(7 * DAY);
      // 기준일 전에 쓴 하루는 입력한 7일에서 이미 빠져 있고, 기준일 뒤에 쉴 하루만 빠진다
      const s = balance(await book());
      expect([needsStart(await book()), s.granted / DAY, s.waiting / DAY, s.left / DAY]).toEqual([false, 8, 2, 6]);
    });
    it("첫해 매월분을 일부 부여한 「입력 전」 직원도 남은 일수를 입력한다: 기준일까지의 부여는 입력한 일수가 대신한다", async () => {
      await set(`${y}-01-04`);
      await exec("UPDATE app_leave_member SET first_on = ? WHERE neo_id = ?", [`${y}-04-20`, staff.neo_id]);
      await grantLeave(adm, staff.neo_id, dueOf(await book()).map((g) => g.key).filter((k) => k === "M4"), none);
      expect(needsStart(await book())).toBe(true);
      await startLeave(adm, staff.neo_id, { hire_date: `${y}-01-04`, start_date: today, lefts: [{ to: `${y + 1}-01-03`, q: 3 * DAY }] }, bookVer(await book()), none);
      expect([await given(), balance(await book()).left / DAY, dueOf(await book())]).toEqual([[], 3, []]);
    });
    it("확인하는 사이 부여나 신청이 바뀌었으면 저장하지 않는다", async () => {
      await open();
      const h = `${y - 9}-03-02`, { key } = await look(h);
      await ask(staff, input("연차", days[0]));
      await expect(set(h, key)).rejects.toThrow(HIRE_STALE);
      const now = await look(h);
      expect(now.text).toContain("이미 사용 0일, 신청 중 1일");
      await set(h, now.key);
      expect((await book()).hire_date).toBe(h);
    });
    it("첫해 직원: 생기지 않는 부여는 취소하고, 남는 매월분은 새 날짜로 옮기고, 새로 생긴 것은 부여할 연차로 센다", async () => {
      await open(`${y}-01-10`);
      expect((await given()).map((g) => g[0])).toEqual(["M1", "M2", "M3", "M4", "M5"]);
      const e = await look(`${y}-03-05`);
      expect(e.text).toContain("부여 취소");
      await set(`${y}-03-05`, e.key);
      expect(await given()).toEqual([1, 2, 3].map((n) => [`M${n}`, 1, `${y}-0${3 + n}-05`, `${y + 1}-03-04`]));
      // 지난해 입사로 고치면 매월분 기한이 다시 바뀌고, 정기 부여(첫해 비례)가 부여할 것으로 나온다
      const back = await look(`${y - 1}-12-10`);
      expect(back.text).toContain("새로 부여할 연차\n");
      await set(`${y - 1}-12-10`, back.key);
      expect(dueOf(await book()).map((g) => g.key).sort()).toEqual(["M4", "M5", "M6", `Y${y}`].sort());
    });
    it("신청한 연차가 모자라지면 저장하지 않고, 이미 보낸 사용촉진 문서를 알려 준다", async () => {
      await open();
      await exec("INSERT INTO app_leave_paper (neo_id, step, grp, hire_date, expires, doc_year, doc_no, q, sent_at) VALUES (?, 1, '정기', ?, ?, ?, 99002, 4, ?)", [staff.neo_id, hire, `${y}-12-31`, y, `${y}-06-10 10:00:00`]);
      expect((await look(`${y - 9}-03-02`)).text).toContain(`이미 보낸 사용촉진 문서 1건\n1차 정기 ${y}.06.10`);
      const [id] = await ask(staff, input("연차", days[0], days[6]));
      await yes(id);
      await expect(look(`${y}-06-01`)).rejects.toThrow("신청을 먼저 취소해 주세요");
    });
    it("확인 창의 글은 저장하지 않는 서버 동작이 알려 준다", async () => {
      await open();
      acting.m = adm;
      const f = new FormData(); f.set("neo_no", String(staff.neo_no)); f.set("hire_date", `${y - 9}-03-02`);
      expect(await askHire(f)).toMatchObject({ ok: true, text: expect.stringContaining("저장하시겠습니까?") });
    });
  });
});

describe("시작할 때 남은 연차보다 앞 날짜(32번)", () => {
  const put = async (hire_date: string, d: number, to = `${y}-12-31`) => startLeave(adm, staff.neo_id, { hire_date, start_date: today, lefts: [{ to, q: d * DAY }] }, bookVer(await leaveBook(staff.neo_id)), none);
  const back = workDays(`${y}-05-06`, addDaysIso(today, -1)).slice(0, 4);
  it("기준일 앞 날짜의 병가도 남은 연차부터 채우고, 연차 사후 신청도 받는다", async () => {
    await put(hire, 2);
    const p = await planLeave(staff, input("병가", back[0], back[3]));
    expect([p.parts.map((x) => [x.kind, x.q / DAY]), p.left]).toEqual([[["연차", 2], ["병가", 2]], 0]);
    await ask(staff, input("연차", back[1]));
    expect(balance(await leaveBook(staff.neo_id)).left).toBe(DAY);
  });
  it("작년 날짜와 그해 입사자의 입사 전 날짜에는 쓰지 못한다", async () => {
    await put(back[1], 3, addDaysIso(`${y + 1}-${back[1].slice(5)}`, -1));
    await expect(ask(staff, input("연차", back[0]))).rejects.toThrow("부족");
    await expect(ask(staff, input("연차", workDays(`${y - 1}-12-20`, `${y - 1}-12-31`)[0]))).rejects.toThrow("부족");
    await ask(staff, input("연차", back[1]));
  });
});

describe("변경 기록", () => {
  it("승인·반려·취소는 그 이름으로, 누구의 언제 신청인지와 함께 남는다. 메모와 공제도 같다", async () => {
    await start(staff, 5);
    const [a] = await ask(staff, input("재택", days[0])), [b] = await ask(staff, input("재택", days[1])), dot = (d: string) => d.replaceAll("-", ".");
    expect(await as(lead, approveLeaveAction, { id: a, _ver: await ver(a) })).toBe("승인했습니다.");
    expect(await as(lead, approveLeaveAction, { id: a, _ver: await ver(a) })).toBe("이미 승인했습니다.");
    expect(await as(lead, rejectLeaveAction, { id: b, _ver: await ver(b), reason: "행사" })).toBe("반려했습니다.");
    expect(await as(staff, cancelLeaveAction, { id: a, _ver: await ver(a) })).toBe("신청을 취소했습니다.");
    await as(adm, saveMemo, { where: "request", id: a, memo: "확인", _ver: verOf({ memo: "" }, ["memo"]) });
    await as(adm, addAdjust, { neo_no: staff.neo_no, kind: "공제", from_date: today, days: "1", reason: "결근", _once: newOnceToken() });
    const list = await logs(), cut = (await leaveBook(staff.neo_id)).lots.at(-1)!;
    await as(adm, saveMemo, { where: "lot", id: cut.id, memo: "확인", _ver: verOf({ memo: "" }, ["memo"]) });
    expect(list.map((x) => [x.action, x.title])).toEqual([["승인", `a 재택 ${dot(days[0])}`], ["반려", `a 재택 ${dot(days[1])}`], ["취소", `a 재택 ${dot(days[0])}`], ["수정", `a 재택 ${dot(days[0])} 메모`], ["추가", "a 연차"]]);
    expect(list[4].detail).not.toContain("to_date");
    expect((await logs()).at(-1)!.title).toBe(`a 공제 ${dot(today)} 메모`);
  });
  it("병가 사유와 병가의 반려 사유는 「입력함」만 남는다. 남은 연차로 채운 날도 같고, 다른 구분과 신청 화면은 원문 그대로다", async () => {
    await start(staff, 1);
    const send = async (kind: LeaveKind, d1: string, d2: string, reason: string) =>
      as(staff, askLeave, { kind, start_date: d1, end_date: d2, reason, _plan: planKey(await planLeave(staff, input(kind, d1, d2))), _once: newOnceToken() });
    expect(await send("병가", days[0], days[1], "허리 치료")).toBe("신청했습니다.");
    const mine = await rows<{ id: number; kind: string; reason: string }>("SELECT id, kind, reason FROM app_leave_request WHERE neo_id = ? ORDER BY id", [staff.neo_id]);
    expect(mine.map((r) => [r.kind, r.reason])).toEqual([["연차", "허리 치료"], ["병가", "허리 치료"]]);
    for (const r of mine) await as(lead, rejectLeaveAction, { id: r.id, _ver: await ver(r.id), reason: "허리 진단서 필요" });
    expect((await req(mine[0].id)).end_reason).toBe("허리 진단서 필요");
    const sick = await logs();
    expect(sick).toHaveLength(4);
    for (const l of sick) { expect(l.title + l.detail).not.toContain("허리"); expect(l.detail).toContain("입력함"); }
    expect(await send("병가", days[3], days[3], "")).toBe("신청했습니다.");
    expect((await logs()).at(-1)!.detail).not.toContain("입력함");
    expect(await send("재택", days[2], days[2], "집에서 근무")).toBe("신청했습니다.");
    expect((await logs()).at(-1)!.detail).toContain("집에서 근무");
  });
  it("팀장으로 승인한 사람이 대표가 되면 대표 승인도 할 수 있다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", days[0]));
    await approveLeave(lead, id, await ver(id), none);
    await exec("UPDATE fone_member SET neo_subteam = '대표', neo_manager = 'ceo' WHERE neo_id = ?", [lead.neo_id]);
    expect(await as({ ...lead, neo_subteam: "대표", neo_manager: "ceo" }, approveLeaveAction, { id, _ver: await ver(id) })).toBe("승인했습니다.");
    expect((await req(id)).status).toBe("승인");
  });
});
