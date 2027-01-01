/**
 * 연차에서 아는 것과 모르는 것을 한 곳에서 답하는가(1차 재확인 ①~⑨): 시작 입력·공제·병가 나누기·신청서·휴일 다시 세기가 저마다 정하던 것.
 * 로컬 DB 에 닿지 않으면 건너뛴다
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const inMenuLock: typeof real.inMenuLock = (m, fn, first) => real.inMenuLock(m, (c) => fn(c, true), first);
  return { ...real, inMenuLock };
});
import { exec, pool } from "@/lib/db";
import { DAY, planKey, type LeaveInput, type LeaveKind } from "@/lib/leaveRules";
import { adjustLeave, approveLeave, balance, bookVer, cancelBlock, cancelLeave, futureLeaves, getLeave, hireEffect, leaveBook, leaveCloseBlock, leaveVer, listLeaves, needsStart, planLeave, rejectLeave, requestLeave, startLeave } from "@/lib/repo/leave";
import { holidayEffect, saveRecount } from "@/lib/repo/leaveRecount";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

const P = "__t_lk_", none = async () => undefined;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: P + id, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const me = who("a", "__t앎팀"), lead = who("lead", "__t앎팀", "__t앎팀"), adm = who("adm", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
const at = (d: string) => vi.setSystemTime(new Date(`${d}T10:00:00+09:00`));
let up = false;
const clean = async () => {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart(P)]);
  await exec("DELETE FROM app_calendar WHERE title = ?", [P]);
};
beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2027-06-15");
  await clean();
  for (const m of [me, lead, adm, ceo]) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
});
afterAll(async () => { vi.useRealTimers(); if (up) await clean(); await pool().end(); });

const book = () => leaveBook(me.neo_id), OLD = "2022-03-02";
const start = async (hire_date: string, day: string | null = null, ...lefts: [string, number][]) => { const b = await book(), e = await hireEffect(me.neo_id, b, hire_date); await startLeave(adm, me.neo_id, { hire_date, start_date: day, lefts: lefts.map(([to, d]) => ({ to, q: d * DAY })) }, bookVer(b), none, e.key); };
const ask = async (kind: LeaveKind, a: string, b = a) => { const v: LeaveInput = { kind, start_date: a, end_date: b, start_time: null, reason: "" }; return requestLeave(me, v, planKey(await planLeave(me, v)), none); };
const adjust = (kind: "추가" | "공제", from: string, to: string, d: number) => adjustLeave(adm, me.neo_id, { kind, from, to, q: d * DAY, reason: "시험" }, none);
/** 휴일을 등록하고 번호를 돌려준다. 번호를 주면 그 휴일을 지운다 */
const holiday = async (day: string, del = 0) => {
  const range = { start_date: day, end_date: day }, id = del || (await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, team, memo, by_id, by_name, created_at, updated_at) VALUES ('휴일', ?, ?, ?, '', '', 'x', '', NOW(), NOW())", [P, day, day])).insertId;
  const e = await holidayEffect(del ? range : null, del ? null : range, id, pool());
  if (del) await exec("DELETE FROM app_calendar WHERE id = ?", [id]);
  await saveRecount(e, pool(), none);
  return id;
};
const list = async () => (await listLeaves({ neo_id: me.neo_id })).sort((a, b) => a.id - b.id).filter((r) => r.status !== "취소").map((r) => [r.kind, r.start_date, r.end_date, r.q / DAY, r.late]);
const left = async () => balance(await book()).left / DAY;

describe("기준일의 공제(①)", () => {
  it("잘못 추가한 것을 그날 공제로 바로잡은 뒤에도 입력한 일수가 그대로 남은 연차다", async () => {
    await start(OLD); await adjust("추가", "2027-06-15", "2027-12-31", 3); await adjust("공제", "2027-06-15", "", 3);
    await start(OLD, "2027-06-15", ["2027-12-31", 10]);
    expect([await left(), needsStart(await book())]).toEqual([10, false]);
  });
  it("0일로도 입력할 수 있다", async () => {
    await start(OLD); await adjust("추가", "2027-06-15", "2027-12-31", 3); await adjust("공제", "2027-06-15", "", 3);
    await start(OLD, "2027-06-15", ["2027-12-31", 0]);
    expect([await left(), needsStart(await book())]).toEqual([0, false]);
  });
});

describe("휴일이 바뀐 병가(②③⑥⑦)", () => {
  it("남은 연차를 입력하기 전이면 돌아온 날을 무급으로 정하지 않고 휴일 삭제를 막는다", async () => {
    await start(OLD);
    const h = await holiday("2027-06-17");
    await adjust("추가", "2027-06-15", "2027-12-31", 1); await ask("병가", "2027-06-16", "2027-06-17");
    await expect(holiday("2027-06-17", h)).rejects.toThrow("남은 연차를 입력하기 전인 직원의 병가");
    expect(await list()).toEqual([["연차", "2027-06-16", "2027-06-17", 1, 0]]);
  });
  it("모자란 몫은 무급 건으로 나뉘고, 휴일을 다시 등록하면 그 건이 감춰져 처음과 같다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 3]);
    const h = await holiday("2027-06-17");
    await ask("병가", "2027-06-15", "2027-06-18");
    const was = await list();
    await holiday("2027-06-17", h);
    expect((await list()).map((x) => [x[0], x[3]])).toEqual([["연차", 3], ["병가", 1]]);
    await holiday("2027-06-17");
    expect([await list(), await left()]).toEqual([was, 0]);
  });
  it("연차 쪽을 취소해 무급만 남은 병가도, 돌아온 날은 남은 연차부터 채운다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 1]);
    const h = await holiday("2027-06-23"), [a] = await ask("병가", "2027-06-21", "2027-06-24");
    await cancelLeave(me, a, leaveVer((await getLeave(a))!), "", none);
    await holiday("2027-06-23", h);
    const now = await list();
    expect(now.map((x) => [x[0], x[3]])).toEqual([["병가", 2], ["연차", 1]]);
    expect(await left()).toBe(0);
    // 새로 생긴 연차 건에도 신청서가 있다
    const id = (await listLeaves({ neo_id: me.neo_id })).find((r) => r.kind === "연차" && r.status !== "취소")!.id;
    expect((await leaveSheet((await getLeave(id))!, adm)).left).toMatchObject({ q: DAY, left: 0 });
  });
  it("휴일이 되어 빠졌던 날은 빠질 때의 몫으로 돌아온다: 취소한 반쪽은 되살아나지 않고, 그 뒤 추가한 연차로 무급이 연차가 되지도 않는다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 0.5]);
    const [, b] = await ask("병가", "2027-06-21"), [c] = await ask("병가", "2027-06-22");
    await cancelLeave(me, b, leaveVer((await getLeave(b))!), "", none);
    await adjust("추가", "2027-06-15", "2027-12-31", 3);
    const was = [await list(), await left()];
    for (const day of ["2027-06-21", "2027-06-22"]) { const h = await holiday(day); await holiday(day, h); }
    expect([await list(), await left()]).toEqual(was);
    expect((await getLeave(c))!.kind).toBe("병가");
  });
  const drop = async (id: number) => cancelLeave(me, id, leaveVer((await getLeave(id))!), "", none);
  const of = async (kind: LeaveKind) => (await listLeaves({ neo_id: me.neo_id })).find((r) => r.kind === kind && r.status !== "취소");
  const turn = async (day: string) => { const h = await holiday(day); await holiday(day, h); };
  it("연차이던 날이 무급으로 돌아온 뒤에도, 같은 휴일을 다시 등록했다 삭제하면 그대로 돌아온다", async () => {
    for (const first of [1, 0.5]) {
      await clean(); await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, 'a', '', ?, '', 1), (?, 'adm', '', '관리팀', 'admin', 1)", [me.neo_id, me.neo_subteam, adm.neo_id]);
      await start(OLD, "2027-06-15", ["2027-12-31", first]);
      await ask("병가", "2027-06-21", "2027-06-22");
      const h = await holiday("2027-06-21"); await ask(first === 1 ? "연차" : "오전 반차", "2027-06-23"); await holiday("2027-06-21", h);
      const was = [await list(), await left()];
      expect((await of("병가"))!.q).toBe(2 * DAY);
      await turn("2027-06-21"); await turn("2027-06-21");
      expect([await list(), await left()]).toEqual(was);
    }
  });
  it("나뉜 건이 0일이 되어 감춰졌다 다시 나와도 무급이던 몫은 무급이고, 따로 적은 메모와 결재도 그대로다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 3]);
    const h = await holiday("2027-06-17"); await ask("병가", "2027-06-15", "2027-06-18"); await holiday("2027-06-17", h);
    await adjust("추가", "2027-06-15", "2027-12-31", 1);
    await turn("2027-06-17");
    expect([(await of("병가"))!.q, await left()]).toEqual([DAY, 1]);
    const id = (await of("병가"))!.id;
    await exec("UPDATE app_leave_request SET memo = '진단서 받음' WHERE id = ?", [id]);
    await turn("2027-06-17");
    expect([(await getLeave(id))?.memo, (await getLeave(id))?.q, await left()]).toEqual(["진단서 받음", DAY, 1]);
    await exec("UPDATE app_leave_request SET memo = '' WHERE id = ?", [id]);
    await approveLeave(lead, id, leaveVer((await getLeave(id))!), none);
    await turn("2027-06-17");
    expect((await getLeave(id))?.lead_at).toBeTruthy();
  });
  it("취소한 나뉜 건은 그 휴일을 다시 등록했다 삭제해도 되살아나지 않는다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 3]);
    const h = await holiday("2027-06-17"); await ask("병가", "2027-06-16", "2027-06-21"); await holiday("2027-06-17", h);
    await drop((await of("병가"))!.id);
    const was = [await list(), await left()];
    await turn("2027-06-17");
    expect([await list(), await left()]).toEqual(was);
  });
  it("무급 병가에서 새로 생긴 연차 건의 신청서: 함께 신청했다 취소한 짝을 먼저 신청한 것으로 세지 않고, 신청 뒤 받은 연차의 기한도 적는다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 1]);
    const h = await holiday("2027-06-23"), [a, b] = await ask("병가", "2027-06-21", "2027-06-24");
    vi.setSystemTime(new Date("2027-06-15T11:00:00+09:00"));
    await drop(a); await exec("UPDATE app_leave_request SET basis = NULL WHERE id = ?", [b]);
    await holiday("2027-06-23", h);
    const s = await leaveSheet((await getLeave((await of("연차"))!.id))!, adm);
    expect([s.left, s.until]).toEqual([{ granted: DAY, before: 0, q: DAY, left: 0 }, ["2027-12-31"]]);
  });
  it("신청한 뒤 추가한 연차로 채운 날도 그 연차의 사용 기한이 나온다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 0]);
    const h = await holiday("2027-06-23"); await ask("병가", "2027-06-21", "2027-06-24");
    await adjust("추가", "2027-06-15", "2027-09-30", 1);
    await holiday("2027-06-23", h);
    const sheet = async () => (await leaveSheet((await getLeave((await of("연차"))!.id))!, adm)).until;
    expect(await sheet()).toEqual(["2027-09-30"]);
    await turn("2027-06-23");
    expect(await sheet()).toEqual(["2027-09-30"]);
  });
  it("새로 나뉜 건의 「사후」는 그 건의 시작일로 정한다", async () => {
    await start(OLD, "2027-06-15", ["2027-12-31", 1]);
    const h = await holiday("2027-06-17");
    await ask("병가", "2027-06-14", "2027-06-17");
    await holiday("2027-06-17", h);
    for (const x of await list()) expect([x[1], !!x[4]]).toEqual([x[1], (x[1] as string) < "2027-06-15"]);
  });
});

describe("신청 원본과 날마다의 몫(1차 재확인 두 번째)", () => {
  const S0 = "2027-06-15", Y = "2027-12-31";
  const drop = async (id: number, m = me) => cancelLeave(m, id, leaveVer((await getLeave(id))!), "", none);
  const of = async (kind: LeaveKind) => (await listLeaves({ neo_id: me.neo_id })).find((r) => r.kind === kind && r.status !== "취소")!;
  const sheet = async () => leaveSheet((await getLeave((await of("연차")).id))!, adm);
  const range = async (a: string, b: string) => { const id = (await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, team, memo, by_id, by_name, created_at, updated_at) VALUES ('휴일', ?, ?, ?, '', '', 'x', '', NOW(), NOW())", [P, a, b])).insertId; await saveRecount(await holidayEffect(null, { start_date: a, end_date: b }, id, pool()), pool(), none); return id; };
  it("같은 초에 신청하고 취소한 다른 직원의 날을 내 날로 보지 않는다", async () => {
    const two = who("b", "__t앎팀"), v: LeaveInput = { kind: "병가", start_date: "2027-06-23", end_date: "2027-06-23", start_time: null, reason: "" };
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, 'b', '', ?, '', 1)", [two.neo_id, two.neo_subteam]);
    await start(OLD, S0, [Y, 1]); await startLeave(adm, two.neo_id, { hire_date: OLD, start_date: S0, lefts: [{ to: Y, q: 4 }] }, bookVer(await leaveBook(two.neo_id)), none, "");
    const [x] = await requestLeave(two, v, planKey(await planLeave(two, v)), none); await drop(x, two);
    const h = await holiday("2027-06-23"); await ask("병가", "2027-06-21", "2027-06-24");
    const w = { ...v, start_date: "2027-06-22", end_date: "2027-06-24" }; await requestLeave(two, w, planKey(await planLeave(two, w)), none);
    await holiday("2027-06-23", h);
    expect((await list()).map((r) => [r[0], r[3]])).toEqual([["연차", 1], ["병가", 3]]);
  });
  it("신청 뒤 받은 연차의 기한은 지금 모자랄 때만, 어느 날이 들었든 나온다", async () => {
    for (const day of ["2027-06-22", "2027-06-23"]) {
      await clean(); await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, 'a', '', ?, '', 1), (?, 'adm', '', '관리팀', 'admin', 1)", [me.neo_id, me.neo_subteam, adm.neo_id]);
      await start(OLD, S0, [Y, 1]); const h = await holiday(day); await ask("연차", "2027-06-22", "2027-06-23");
      await adjust("추가", S0, "2027-09-30", 1); await holiday(day, h);
      expect((await sheet()).until).toEqual(["2027-09-30", Y]);
      await holiday("2027-06-22");
      expect((await sheet()).until).toEqual([Y]);
    }
  });
  it("병가와 연차가 함께 돌아오면 날짜 차례와 관계없이 연차가 먼저 들고 병가의 모자란 몫이 무급이 된다", async () => {
    for (const [s, l] of [["21", "22"], ["22", "21"]]) {
      await clean(); await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, 'a', '', ?, '', 1), (?, 'adm', '', '관리팀', 'admin', 1)", [me.neo_id, me.neo_subteam, adm.neo_id]);
      await start(OLD, S0, [Y, 2]); await ask("병가", `2027-06-${s}`); await ask("연차", `2027-06-${l}`);
      const id = await range("2027-06-21", "2027-06-22"); await ask("연차", "2027-06-24");
      const e = await holidayEffect({ start_date: "2027-06-21", end_date: "2027-06-22" }, null, id, pool()); await exec("DELETE FROM app_calendar WHERE id = ?", [id]); await saveRecount(e, pool(), none);
      expect([(await of("병가")).start_date, (await of("병가")).q, await left()]).toEqual([`2027-06-${s}`, DAY, 0]);
    }
  });
  it("짝에 메모가 있어도 0일이 된 나뉜 건은 감춰지고, 보이는 짝의 승인을 함께 받는다", async () => {
    await start(OLD, S0, [Y, 3]); const h = await holiday("2027-06-17"), [l] = await ask("병가", S0, "2027-06-18"); await holiday("2027-06-17", h);
    await exec("UPDATE app_leave_request SET memo = '진단서' WHERE id = ?", [l]);
    const k = await holiday("2027-06-17");
    expect((await list()).map((x) => x[0])).toEqual(["연차"]);
    for (const m of [lead, ceo]) await approveLeave(m, l, leaveVer((await getLeave(l))!), none);
    await holiday("2027-06-17", k);
    const s = await of("병가");
    expect([s.status, s.lead_name, s.ceo_name, s.q]).toEqual(["승인", "lead", "ceo", DAY]);
  });
  it("입력 전에 낸 병가에서 새로 생긴 연차 건도 신청서에 올해 남은 연차를 적지 않는다", async () => {
    await start(OLD); await adjust("추가", S0, Y, 2);
    const a = await holiday("2027-06-17"), b = await holiday("2027-06-18"), [l] = await ask("병가", "2027-06-16", "2027-06-21");
    await start(OLD, S0, [Y, 2]); await holiday("2027-06-17", a); await drop(l); await holiday("2027-06-18", b);
    expect((await sheet()).left).toBe(null);
  });
  it("휴일을 지웠다 다시 등록하면 기간도 처음으로 돌아온다: 사후 신청이 되거나 본인 취소가 막히지 않고, 지난 신청이 앞으로 쉴 것으로 나오지 않는다", async () => {
    at("2027-06-14"); await start(OLD, "2027-06-14", [Y, 2]);
    const h = await holiday("2027-06-16"), t = await holiday("2027-06-23"); await ask("병가", "2027-06-16", "2027-06-23");
    const was = await list();
    expect(was.map((x) => [x[0], x[1], x[2], x[4]])).toEqual([["연차", "2027-06-17", "2027-06-18", 0], ["병가", "2027-06-21", "2027-06-22", 0]]);
    await adjust("추가", "2027-06-14", Y, 1);
    await holiday("2027-06-16", h); await holiday("2027-06-23", t); expect(await list()).not.toEqual(was);
    await holiday("2027-06-16"); await holiday("2027-06-23"); expect(await list()).toEqual(was);
    const l = (await of("연차")).id; for (const m of [lead, ceo]) await approveLeave(m, l, leaveVer((await getLeave(l))!), none);
    at("2027-06-16"); expect(cancelBlock(me, (await getLeave(l))!, "")).toBe(null);
    at("2027-06-21"); expect((await futureLeaves(me.neo_id)).map((r) => r.kind)).toEqual(["병가"]);
  });
  it("따로 승인한 나뉜 건은 0일이 돼도 감추지 않는다: 짝을 반려해도 승인된 채 남아 휴일을 지우면 돌아온다", async () => {
    await start(OLD, S0, [Y, 2]); const h = await holiday("2027-06-18"), [l] = await ask("병가", "2027-06-16", "2027-06-18"); await holiday("2027-06-18", h);
    const s = (await of("병가")).id; for (const m of [lead, ceo]) await approveLeave(m, s, leaveVer((await getLeave(s))!), none);
    const k = await holiday("2027-06-18"); expect((await list()).map((x) => x[0])).toEqual(["연차", "병가"]);
    await rejectLeave(lead, l, leaveVer((await getLeave(l))!), "일정", none); await holiday("2027-06-18", k);
    expect([(await getLeave(s))!.status, (await getLeave(s))!.q]).toEqual(["승인", DAY]);
  });
  it("0일로 보이던 나뉜 건을 따로 반려하면 사유와 함께 목록에 남고, 짝의 기간은 그때 바로 제 날이 된다", async () => {
    at("2027-06-14"); await start(OLD, "2027-06-14", [Y, 2]); const h = await holiday("2027-06-16"), [l] = await ask("병가", "2027-06-16", "2027-06-18"); await holiday("2027-06-16", h);
    for (const m of [lead, ceo]) await approveLeave(m, l, leaveVer((await getLeave(l))!), none);
    const k = await holiday("2027-06-16"), s = (await of("병가")).id;
    await rejectLeave(lead, s, leaveVer((await getLeave(s))!), "진단서 없음", none);
    const now = async () => (await listLeaves({ neo_id: me.neo_id })).sort((a, b) => a.id - b.id).map((r) => [r.kind, r.status, r.end_reason, r.start_date, r.end_date]);
    const want = [["연차", "승인", "", "2027-06-17", "2027-06-18"], ["병가", "반려", "진단서 없음", "2027-06-16", "2027-06-16"]];
    expect(await now()).toEqual(want); await holiday("2027-06-16", k); expect(await now()).toEqual(want);
    at("2027-06-16"); expect(cancelBlock(me, (await getLeave(l))!, "")).toBe(null);
  });
  it("감춘 건이 짝과 함께 끝나면 변경 기록도 건마다 적고, 결재를 기다리는 건이 있으면 메뉴를 닫을 수 없다", async () => {
    await start(OLD, S0, [Y, 2]); const h = await holiday("2027-06-18"), [l] = await ask("병가", "2027-06-16", "2027-06-18"); await holiday("2027-06-18", h);
    const s = (await of("병가")).id, k = await holiday("2027-06-18"), log: number[] = [];
    expect((await list()).map((x) => x[0])).toEqual(["연차"]);
    await cancelLeave(me, l, leaveVer((await getLeave(l))!), "", async (_, x) => { log.push(x.after.id); });
    expect([log, (await getLeave(s))!.status]).toEqual([[l, s], "취소"]);
    await holiday("2027-06-18", k); const [x] = await ask("병가", "2027-06-16", "2027-06-18"); const y = (await of("병가")).id;
    for (const m of [lead, ceo]) await approveLeave(m, x, leaveVer((await getLeave(x))!), none);
    await holiday("2027-06-18"); expect((await getLeave(y))!.status).toBe("대기"); expect(await leaveCloseBlock(pool())).toContain("승인 대기");
  });
});

describe("신청서의 내년 연차와 기한(④)", () => {
  it("첫해 연차를 다른 신청이 먼저 쓰기로 해 내년 연차에서 나간 12월 신청에도, 내년 표와 실제로 나간 연차의 기한이 나온다", async () => {
    at("2027-12-10");
    await start("2027-02-15", "2027-12-10", ["2028-02-14", 1]);
    await ask("연차", "2028-01-12");
    const [id] = await ask("연차", "2027-12-20"), s = await leaveSheet((await getLeave(id))!, adm);
    expect([s.until, s.next?.q]).toEqual([["2028-02-14"], DAY]);
  });
});

describe("공제와 입사일(⑤⑧⑨)", () => {
  it("입력을 마친 직원의 지난 기간 공제는 입력이 아니라 추가를 안내하고, 입력 전인 직원에게는 입력을 안내한다", async () => {
    await start(OLD);
    await expect(adjust("공제", "2027-06-15", "", 1)).rejects.toThrow("남은 연차를 먼저 입력해 주세요");
    await start(OLD, "2027-06-15", ["2027-12-31", 2]);
    await expect(adjust("공제", "2026-12-15", "", 1)).rejects.toThrow("그 기간의 연차를 먼저 추가해 주세요");
    await expect(adjust("공제", "2027-06-15", "", 5)).rejects.toThrow("남은 연차보다 3일 많이");
  });
  it("남은 일수를 입력한 직원의 입사일을 기준일 뒤로 바꿀 수 없다. 0일로 입력했으면 바꿀 수 있다", async () => {
    await start(OLD, "2027-06-01", ["2027-12-31", 3]);
    await expect(hireEffect(me.neo_id, await book(), "2027-06-10")).rejects.toThrow("기준일 2027.06.01에 남은 연차를 입력한 직원");
    await exec("DELETE FROM app_leave_lot WHERE neo_id = ?", [me.neo_id]); await exec("DELETE FROM app_leave_member WHERE neo_id = ?", [me.neo_id]);
    await start(OLD, "2027-06-01", ["2027-12-31", 0]);
    await start("2027-06-10");
    expect(await left()).toBe(0);
  });
});
