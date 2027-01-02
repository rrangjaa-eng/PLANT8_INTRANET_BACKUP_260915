/** 결재·일정의 메인 카드(2027-01-01 새 디자인): 무엇을 먼저 보이는지, 다가오는 일정을 어떻게 고르는지 */
import { afterAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { mainOf, nameAnd, plansOf, PLAN_MAX, type Due, type Pile } from "@/lib/homeBand";
import { gainCls } from "@/lib/rules";
import { exec, pool } from "@/lib/db";
import { listPayments, upcomingDues } from "@/lib/repo/payments";
import type { CalItem } from "@/lib/repo/calendar";
import type { Member } from "@/lib/roles";

afterAll(async () => { await pool().end(); });
const pile = (...dues: (string | null)[]): Pile => ({ total: dues.length, sum: dues.length * 1000, list: dues.map((due_date, i) => ({ com_name: `업체${i + 1}`, due_date })) });
const none = pile();

describe("메인 카드에 보일 것", () => {
  it("결재할 것, 반려된 내 것, 승인요청 전, 결재 중 차례로 처음 있는 것을 보이고 그 목록으로 간다", () => {
    const all = { pays: pile("2027-01-05"), returned: pile(null), drafts: pile(null, null), inFlight: pile(null) };
    expect(mainOf(all)).toMatchObject({ n: 1, sum: 1000, go: { to: "inbox-pay" } });
    expect(mainOf({ ...all, pays: none })).toMatchObject({ n: 1, sub: "업체1", go: { to: "inbox-back" } });
    expect(mainOf({ ...all, pays: none, returned: none })).toMatchObject({ n: 2, sub: "업체1 외 1건", go: { to: "inbox-draft" } });
    expect(mainOf({ ...all, pays: none, returned: none, drafts: none })).toMatchObject({ go: { to: "inbox-mine" } });
    expect(mainOf({ pays: none, returned: none, drafts: none, inFlight: none })).toMatchObject({ n: 0, sum: 0, go: null });
  });
  it("지급예정일 범위는 목록이 다 왔을 때만 적는다: 일부만 보고 적으면 틀린 날짜가 된다", () => {
    const x = { returned: none, drafts: none, inFlight: none };
    expect(mainOf({ ...x, pays: pile("2027-01-20", "2027-01-05") }).sub).toBe("지급예정일 1.5 – 1.20");
    expect(mainOf({ ...x, pays: pile("2027-01-20", null, "2027-01-05") }).sub).toBe("");
    expect(mainOf({ ...x, pays: pile("2027-01-05", "2027-01-05") }).sub).toBe("지급예정일 1.5");
    expect(mainOf({ ...x, pays: { ...pile("2027-01-05"), total: 2 } }).sub).toBe("");
  });
  it("업체명이 없어도 빈칸으로 두지 않는다", () => expect([nameAnd(null, 1), nameAnd(" ", 3)]).toEqual(["업체명 없음", "업체명 없음 외 2건"]));
});

describe("다가오는 일정", () => {
  const cal = (o: Partial<CalItem>): CalItem => ({ key: o.title ?? "k", kind: "행사", title: "행사", start: "2027-01-10", end: "2027-01-10", time: "", team: "", dim: false, open: 1, ...o });
  const due = (d: string): Due => ({ due_date: d, n: 1, s: 5000, name: "업체" });
  const won = (v: number) => String(v);
  const T = "2027-01-04";
  it("다른 팀 것, 연차·공지, 이미 끝난 것은 빼고, 진행 중인 것은 오늘로 놓는다", () => {
    const got = plansOf(T, [], [cal({ title: "다른 팀", dim: true }), cal({ title: "연차", kind: "연차" }), cal({ title: "끝남", start: "2027-01-01", end: "2027-01-03" }), cal({ title: "진행", start: "2027-01-02", end: "2027-01-06", time: "09:00~18:00" })], won);
    expect(got).toMatchObject([{ day: "01.04", wd: "월", text: "진행 (1.6까지)", at: "" }]);
  });
  it("지급과 행사를 가리지 않고 날짜가 빠른 네 개만 보이고, 같은 날은 지급이 먼저다(사용자 결정 01-02)", () => {
    const many = Array.from({ length: 6 }, (_, i) => cal({ key: `e${i}`, title: `행사${i}`, start: `2027-01-0${i + 4}`, end: `2027-01-0${i + 4}` }));
    const days = (...d: string[]) => plansOf(T, d.map(due), many, won).map((x) => `${x.kind}${x.day}`);
    expect(days("2027-01-20", "2027-01-25")).toEqual(["행사01.04", "행사01.05", "행사01.06", "행사01.07"]);
    expect(days("2027-01-05", "2027-01-20")).toEqual(["행사01.04", "지급01.05", "행사01.05", "행사01.06"]);
    expect(plansOf(T, [], many, won)).toHaveLength(PLAN_MAX);
  });
});

it("매출이익의 글자색: 이익·손실만 나누고 견적이 없거나 0이면 보통 글자색이다", () => {
  expect([gainCls(10, 5), gainCls(5, 10), gainCls(0, 10), gainCls(5, 5)]).toEqual(["gain", "gain loss", undefined, undefined]);
});

describe.skipIf(!(await dbUp()))("다가오는 지급은 볼 수 있는 것만 센다 (DB)", () => {
  const m = (o: Partial<Member>): Member => ({ neo_no: 1, neo_id: "hb_a", neo_name: "가", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
  const D = "2091-03-04", nums = [990901, 990902, 990903, 990904];
  const wipe = async () => { await exec(`DELETE FROM fone_project WHERE pro_num = ?`, [nums[0]]); await exec(`DELETE FROM app_payment_due WHERE pay_num IN (?,?,?,?)`, nums); await exec(`DELETE FROM QUOTATION_PAYMENT WHERE num IN (?,?,?,?)`, nums); };
  it("직원은 자기 것만, 관리팀은 모두, 대표 승인 전과 반려된 것은 아무도 세지 않는다. 목록의 「오늘 지급」과 같다", async () => {
    await wipe();
    try {
      await exec(`INSERT INTO fone_project (pro_num, project_name, subteam) VALUES (?, '메인 카드 시험', '기획1팀')`, [nums[0]]); // 프로젝트 없는 건은 아무 목록에도 나오지 않는다
      for (const [num, id, st, ceo, money] of [[nums[0], "hb_a", "Y", "Y", "1,000"], [nums[1], "hb_b", "Y", "Y", "2,000"], [nums[2], "hb_a", "R", "N", "4,000"], [nums[3], "hb_a", "Y", "N", "8,000"]] as const) {
        await exec(`INSERT INTO QUOTATION_PAYMENT (num, pro_num, quo_num, pay_wirteid, PAY_STATUS, REQ_CEO, pay_money, com_name) VALUES (?,?,'',?,?,?,?,?)`, [num, nums[0], id, st, ceo, money, `업체${num}`]);
        await exec(`INSERT INTO app_payment_due (pay_num, due_date, updated_at) VALUES (?,?,NOW())`, [num, D]);
      }
      const mgmt = m({ neo_id: "hb_m", neo_team: "경영관리", neo_subteam: "관리팀" });
      expect(await upcomingDues(m({}), D, D, 4)).toEqual([{ due_date: D, n: 1, s: 1000, name: `업체${nums[0]}` }]);
      expect(await upcomingDues(mgmt, D, D, 4)).toMatchObject([{ n: 2, s: 3000 }]);
      const seen = await listPayments({ gyear: "all", confirm: "D", due_from: D, due_to: D }, mgmt, 0, 100);
      expect([seen.total, seen.sum]).toEqual([2, 3000]);
    } finally { await wipe(); }
  });
});
