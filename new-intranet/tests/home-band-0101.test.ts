/** 결재·일정의 메인 카드(2027-01-01 새 디자인): 무엇을 먼저 보이는지, 다가오는 일정을 어떻게 고르는지 */
import { describe, expect, it } from "vitest";
import { mainOf, nameAnd, plansOf, PLAN_MAX, type Pile } from "@/lib/homeBand";
import { gainCls } from "@/lib/rules";
import type { CalItem } from "@/lib/repo/calendar";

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
  const T = "2027-01-04";
  it("다른 팀 것, 연차·공지, 이미 끝난 것은 빼고, 진행 중인 것은 시작일과 「진행 중」으로 보인다", () => {
    const got = plansOf(T, [cal({ title: "다른 팀", dim: true }), cal({ title: "연차", kind: "연차" }), cal({ title: "끝남", start: "2027-01-01", end: "2027-01-03" }), cal({ title: "진행", start: "2027-01-02", end: "2027-01-06", time: "09:00~18:00" })]);
    expect(got).toMatchObject([{ day: "01.02", wd: "토", text: "진행 (1.6까지)", at: "진행 중" }]);
  });
  it("오늘부터 시작하는 행사가 먼저고, 이미 진행 중인 행사는 남는 자리에 끝나는 날 순으로 보인다(사용자 결정 01-02)", () => {
    const long = [9, 7, 8, 6].map((d) => cal({ key: `l${d}`, title: `긴${d}`, start: "2026-12-01", end: `2027-02-0${d}` }));
    const soon = (n: number) => Array.from({ length: n }, (_, i) => cal({ key: `s${i}`, title: `새${i}`, start: `2027-01-0${n + 4 - i}`, end: `2027-01-0${n + 4 - i}`, time: "10:00~12:00" }));
    const names = (l: CalItem[]) => plansOf(T, l).map((x) => x.text.split(" ")[0]);
    // 긴 행사 넷이 자리를 다 차지해 내일 시작하는 행사가 밀려나지 않는다
    expect(names([...long, ...soon(1)])).toEqual(["새0", "긴6", "긴7", "긴8"]);
    expect(names([...long, ...soon(5)])).toEqual(["새4", "새3", "새2", "새1"]);
    expect(names(long)).toHaveLength(PLAN_MAX);
    expect(plansOf(T, [cal({ start: T, end: T, time: "10:00~12:00" })])).toMatchObject([{ day: "01.04", wd: "월", at: "10:00" }]);
  });
});

it("매출이익의 글자색: 이익·손실만 나누고 견적이 없거나 0이면 보통 글자색이다", () => {
  expect([gainCls(10, 5), gainCls(5, 10), gainCls(0, 10), gainCls(5, 5)]).toEqual(["gain", "gain loss", undefined, undefined]);
});
