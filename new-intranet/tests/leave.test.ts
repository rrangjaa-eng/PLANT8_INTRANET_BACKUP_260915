/**
 * 연차 저장(repo/leave): 신청·승인·반려·취소·부여·조정이 규칙대로 되고, 동시에 눌러도 남은 연차를 넘지 않는지.
 * 로컬 DB 에 닿지 않으면 건너뛴다. 시계는 6월 15일에 세운다(midYear). 내년 연차는 leave-next.test 가 본다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, one, pool, rows } from "@/lib/db";
import { DAY, planKey, workDays, type LeaveInput, type LeaveKind } from "@/lib/leaveRules";
import {
  adjustLeave, approveLeave, balance, bookVer, cancelLeave, dueOf, getLeave, grantLeave, leaveBook, leaveCloseBlock, leaveVer, leftByEnd, myTurn, planLeave, rejectLeave, requestLeave, saveLeaveMemo, startLeave,
} from "@/lib/repo/leave";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

midYear();
const T = "__t연팀", who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: `__t_lv_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const staff = who("a", T), lead = who("lead", T, T), solo = who("solo", "__t연혼자"), adm = who("adm", "관리팀"), ceo = who("ceo", "대표", "ceo");
const all = [staff, lead, solo, adm, ceo];
const today = kstTodayIso(), y = Number(today.slice(0, 4)), days = workDays(addDaysIso(today, 1), addDaysIso(today, 40)), past = workDays(addDaysIso(today, -20), addDaysIso(today, -1));
const none = async () => undefined;
const input = (kind: LeaveKind, a: string, b = a, start_time: string | null = null): LeaveInput => ({ kind, start_date: a, end_date: b, start_time, reason: "" });
const ask = async (m: Member, v: LeaveInput) => requestLeave(m, v, planKey(await planLeave(m, v)), none);
const left = async (m: Member) => balance(await leaveBook(m.neo_id)).left / DAY;
const ver = async (id: number) => leaveVer((await getLeave(id))!);
/** 올해 1월 1일 기준으로 남은 일수를 입력한다. from 을 작년으로 주면 올해 정기 부여가 아직 남아 있는 직원이 된다 */
const start = async (m: Member, d: number, from = `${y}-01-01`) => startLeave(adm, m.neo_id, { hire_date: `${y - 4}-03-02`, start_date: from, lefts: d ? [{ to: `${y + 1}-12-31`, q: d * DAY }] : [] }, bookVer(await leaveBook(m.neo_id)), none);

let up = false;
async function clean() {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart("__t_lv_")]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_lv_")]);
}
const open = (v: string) => exec("INSERT INTO app_setting (k, v, updated_at) VALUES ('leaveOn', ?, NOW()) AS n ON DUPLICATE KEY UPDATE v = n.v", [v]);

describe("연차 저장", () => {
  let was: { v: string } | null = null;
  beforeAll(async () => { up = await dbUp(); if (up) { await applySchema(pool()); was = (await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'leaveOn'")) ?? null; } });
  beforeEach(async (ctx) => {
    if (!up) return ctx.skip();
    await clean();
    await open("Y");
    for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
  });
  afterAll(async () => {
    if (up) { await clean(); if (was) await open(was.v); else await exec("DELETE FROM app_setting WHERE k = 'leaveOn'"); }
    await pool().end();
  });

  it("신청하면 바로 줄고, 팀장과 대표가 차례로 승인하며, 반려하면 돌아온다", async () => {
    await start(staff, 5);
    const [id] = await ask(staff, input("연차", days[0], days[1]));
    expect(await left(staff)).toBe(3);
    const r = (await getLeave(id))!;
    expect([await myTurn(lead, r), await myTurn(ceo, r), await myTurn(staff, r), await myTurn(adm, r)]).toEqual(["팀장", null, null, null]);
    await expect(approveLeave(ceo, id, await ver(id), none)).rejects.toThrow("지금 결재할 수 있는");
    const old = await ver(id);
    expect(await approveLeave(lead, id, old, none)).toBe(false);
    await expect(approveLeave(lead, id, old, none)).rejects.toThrow();
    await expect(rejectLeave(ceo, id, await ver(id), " ", none)).rejects.toThrow("반려 사유");
    await rejectLeave(ceo, id, await ver(id), "행사일", none);
    expect([(await getLeave(id))!.status, await left(staff)]).toEqual(["반려", 5]);
    const [again] = await ask(staff, input("연차", days[0]));
    await approveLeave(lead, again, await ver(again), none);
    expect(await approveLeave(ceo, again, await ver(again), none)).toBe(true);
  });

  it("재택은 팀장 승인으로 끝나고, 팀장 본인과 팀장 없는 팀은 대표가 바로 승인한다", async () => {
    const [home] = await ask(staff, input("재택", days[0]));
    expect(await approveLeave(lead, home, await ver(home), none)).toBe(true);
    for (const m of [lead, solo]) {
      const [id] = await ask(m, input("재택", days[0]));
      expect([await myTurn(lead, (await getLeave(id))!), await approveLeave(ceo, id, await ver(id), none)]).toEqual([null, true]);
    }
    await expect(ask(ceo, input("재택", days[0]))).rejects.toThrow("대표");
  });

  it("병가는 남은 연차부터 채우고 모자란 날만 병가로, 한 번에 신청한다", async () => {
    await start(staff, 1.5);
    const v = input("병가", days[0], days[2]), p = await planLeave(staff, v);
    expect([p.parts.map((x) => [x.kind, x.q / DAY]), p.left]).toEqual([[["연차", 1.5], ["병가", 1.5]], 0]);
    const ids = await ask(staff, v);
    expect((await rows<{ kind: string; d: string; e: string }>("SELECT kind, DATE_FORMAT(start_date, '%Y-%m-%d') d, DATE_FORMAT(end_date, '%Y-%m-%d') e FROM app_leave_request WHERE id IN (?) ORDER BY id", [ids])).map((x) => [x.kind, x.d, x.e]))
      .toEqual([["연차", days[0], days[1]], ["병가", days[1], days[2]]]);
    expect((await planLeave(staff, input("병가", days[4]))).parts.map((x) => x.kind)).toEqual(["병가"]);
    await start(solo, 9);
    expect((await planLeave(solo, v)).parts.map((x) => [x.kind, x.q / DAY])).toEqual([["연차", 3]]);
  });

  it("지난 날짜는 사유 없이 신청되고 사후 신청으로 남는다", async () => {
    await start(staff, 3);
    const [id] = await ask(staff, input("연차", past[past.length - 1]));
    expect((await getLeave(id))!.late).toBe(1);
  });

  it("동시에 신청해도 남은 연차를 넘지 않고, 화면에서 본 나뉨과 다르면 저장하지 않는다", async () => {
    await start(staff, 1);
    const go = await Promise.allSettled([days[0], days[1], days[2]].map((d) => ask(staff, input("연차", d))));
    expect([go.filter((x) => x.status === "fulfilled").length, await left(staff)]).toEqual([1, 0]);
    const v = input("병가", days[4]), seen = planKey(await planLeave(staff, v));
    await adjustLeave(adm, staff.neo_id, { kind: "추가", from: days[4], to: days[4], q: DAY, reason: "보상" }, none);
    await expect(requestLeave(staff, v, seen, none)).rejects.toThrow("다시 확인");
  });

  it("막는 것: 부족, 겹침, 미등록, 닫힌 메뉴, 휴일뿐인 기간", async () => {
    await expect(ask(staff, input("연차", days[0]))).rejects.toThrow("입사일");
    await expect(ask(staff, input("병가", days[0]))).rejects.toThrow("입사일");
    await start(staff, 1);
    await expect(ask(staff, input("연차", days[0], days[1]))).rejects.toThrow("1일 부족");
    await ask(staff, input("오전 반차", days[0]));
    await expect(ask(staff, input("오전 반차", days[0]))).rejects.toThrow("이미 신청한");
    await ask(staff, input("오후 반차", days[0]));
    let d = days[0]; while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDaysIso(d, 1);
    await expect(ask(staff, input("재택", d))).rejects.toThrow("모두 휴일");
    await open("N");
    await expect(ask(staff, input("재택", days[3]))).rejects.toThrow("닫혀");
    expect(await leaveCloseBlock(pool())).toMatch(/^승인 대기 중인 신청이 \d+건/);
  });

  it("취소: 본인은 시작 전날까지, 시작한 뒤에는 관리팀이 사유를 입력하고", async () => {
    await start(staff, 5);
    const done = async (d: string) => { const [id] = await ask(staff, input("연차", d)); await approveLeave(lead, id, await ver(id), none); await approveLeave(ceo, id, await ver(id), none); return id; };
    const next = await done(days[0]), gone = await done(past[past.length - 1]);
    await expect(cancelLeave(lead, next, await ver(next), "x", none)).rejects.toThrow("권한");
    await cancelLeave(staff, next, await ver(next), "", none);
    await expect(cancelLeave(staff, gone, await ver(gone), "", none)).rejects.toThrow("관리팀");
    await expect(cancelLeave(adm, gone, await ver(gone), "", none)).rejects.toThrow("사유");
    await cancelLeave(adm, gone, await ver(gone), "출근함", none);
    expect(await left(staff)).toBe(5);
  });

  it("두 관리팀이 같은 직원의 입사일을 동시에 입력하면 뒤의 것은 저장하지 않는다", async (t) => {
    if (!up) return t.skip();
    const seen = bookVer(await leaveBook(solo.neo_id)), put = (d: string) => startLeave(adm, solo.neo_id, { hire_date: d, start_date: null, lefts: [] }, seen, none);
    const done = await Promise.allSettled([put(`${y - 2}-01-02`), put(`${y - 3}-01-02`)]);
    expect(done.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("부여한 뒤에는 시작할 때 남은 연차를 입력할 수 없다(두 번 세지 않게). 남은 연차는 사용 기한마다 나눠 센다", async () => {
    const hire_date = addDaysIso(today, -100), put = async (v: { start_date: string | null; lefts: { to: string; q: number }[] }) => startLeave(adm, solo.neo_id, { hire_date, ...v }, bookVer(await leaveBook(solo.neo_id)), none);
    await put({ start_date: null, lefts: [] });
    await grantLeave(adm, solo.neo_id, dueOf(await leaveBook(solo.neo_id)).map((g) => g.key), none);
    await expect(put({ start_date: today, lefts: [{ to: `${y}-12-31`, q: DAY }] })).rejects.toThrow("이미 부여한 연차가 있습니다");
    const ends = [addDaysIso(today, 60), addDaysIso(today, 90)], v = { hire_date: `${y - 4}-03-02`, start_date: today, lefts: ends.map((to) => ({ to, q: 2 * DAY })) };
    await startLeave(adm, staff.neo_id, v, bookVer(await leaveBook(staff.neo_id)), none);
    await ask(staff, input("연차", days[0], days[2]));
    expect(leftByEnd(await leaveBook(staff.neo_id))).toEqual([{ to: ends[1], q: DAY }]);
  });

  it("관리팀: 시작 일수는 한 번만, 부여는 두 번 눌러도 한 번, 추가·공제는 사유 필수, 메모는 따로", async () => {
    vi.setSystemTime(new Date(`${y - 1}-12-31T10:00:00+09:00`)); // 기준일은 입력하는 해의 날짜다
    await start(staff, 2, `${y - 1}-01-01`);
    midYear();
    await expect(start(staff, 2)).rejects.toThrow("이미 입력");
    await expect(start(ceo, 0).then(() => startLeave(staff, solo.neo_id, { hire_date: today, start_date: null, lefts: [] }, "", none))).rejects.toThrow("관리팀만");
    const keys = dueOf(await leaveBook(staff.neo_id)).map((g) => g.key);
    expect(keys).toEqual([`Y${y}`]);
    const n = await Promise.all([grantLeave(adm, staff.neo_id, keys, none), grantLeave(adm, staff.neo_id, keys, none)]);
    expect(n.sort()).toEqual([0, 1]);
    const v = { from: today, to: today, q: DAY };
    await expect(adjustLeave(adm, staff.neo_id, { ...v, kind: "추가", reason: " " }, none)).rejects.toThrow("사유");
    await expect(adjustLeave(adm, staff.neo_id, { ...v, q: 400, kind: "공제", reason: "x" }, none)).rejects.toThrow("많이 공제");
    const before = await left(staff), id = await adjustLeave(adm, staff.neo_id, { ...v, kind: "공제", reason: "무단 결근" }, none);
    expect(await left(staff)).toBe(before - 1);
    await saveLeaveMemo(adm, "lot", id, verOf({ memo: "" }, ["memo"]), "확인함", none);
    await expect(saveLeaveMemo(adm, "lot", id, verOf({ memo: "" }, ["memo"]), "덮어씀", none)).rejects.toThrow();
  });
});
