/** 사용촉진 규칙(lib/leavePromo): 묶음 나누기, 보내는 기간, 정한 날 셈 */
import { describe, expect, it } from "vitest";
import { DAY } from "@/lib/leaveRules";
import { askHref, askSpans, dayStates, daysLeft, docNo, docPrefix, dueSet, firstWindow, mergePlan, openOf, PLAN_DAY_NAME, paperText, pickDays, promoSets, replyBy, secondWindow, spansOf, undecided, type PromoLot } from "@/lib/leavePromo";

const lot = (id: number, key: string | null, from: string, to: string, d: number, legal = true): PromoLot => ({ id, key, from, to, q: d * DAY, legal });
const on = (date: string, q = DAY) => ({ date, q });
const ok = (day: string, q = DAY) => ({ day, kind: "연차" as const, q, start_time: null, status: "승인" });

describe("촉진할 묶음", () => {
  it("정기분과 첫해 매월분을 나누고, 회사가 추가한 연차는 세지 않는다", () => {
    const m = Array.from({ length: 11 }, (_, i) => lot(i + 1, `M${i + 1}`, "2027-01-01", "2027-08-31", 1));
    const s = promoSets("2026-09-01", null, [...m, lot(20, "Y2027", "2027-01-01", "2027-12-31", 5), lot(21, null, "2027-01-01", "2027-12-31", 3, false)], [on("2027-03-02"), on("2027-03-03")]);
    expect(s.map((x) => [x.grp, x.expires, x.granted / DAY, x.left / DAY])).toEqual([["첫해 2일", "2027-08-31", 2, 2], ["첫해 9일", "2027-08-31", 9, 7], ["정기", "2027-12-31", 5, 5]]);
  });
  it("시작할 때 남은 첫해분은 늦게 생긴 몫부터 「첫해 2일」로 본다", () => {
    const s = (start: string, d: number) => promoSets("2026-09-01", start, [lot(1, "S2027-08-31", start, "2027-08-31", d)], []).map((x) => [x.grp, x.left / DAY]);
    expect(s("2027-08-01", 4)).toEqual([["첫해 2일", 2], ["첫해 9일", 2]]);
    expect(s("2027-08-01", 1)).toEqual([["첫해 2일", 1]]);
    expect(s("2027-07-01", 4)).toEqual([["첫해 2일", 1], ["첫해 9일", 3]]);
    expect(s("2027-06-01", 4)).toEqual([["첫해 9일", 4]]);
  });
});

describe("보내는 기간", () => {
  it("1차는 쉬는 날을 피한 날까지 보이고, 2차는 회신 기한 다음 날부터다", () => {
    expect(firstWindow("정기", "2027-12-31")).toEqual({ from: "2027-07-01", to: "2027-07-10", by: "2027-07-09" });
    expect(daysLeft(firstWindow("정기", "2027-12-31"), "2027-07-02")).toBe(7);
    expect(replyBy("2027-07-02")).toBe("2027-07-12");
    expect(replyBy("2027-07-01")).toBe("2027-07-12"); // 11일이 일요일
    expect(secondWindow("정기", "2027-12-31", "2027-07-02")).toEqual({ from: "2027-07-13", to: "2027-10-31", by: "2027-10-29" });
  });
});

describe("정한 날", () => {
  const r = { min: "2027-07-06", max: "2027-12-31", off: ["2027-08-03"], busy: ["2027-08-10"], limit: 6 * DAY, all: false };
  it("쉬는 날을 빼고 세고, 0.5일이 남으면 마지막 날에 반만 쓴다", () => {
    expect(pickDays([{ from: "2027-08-02", to: "2027-08-04" }], r)).toEqual([on("2027-08-02"), on("2027-08-04")]);
    expect(pickDays([{ from: "2027-08-04", to: "2027-08-05" }], { ...r, limit: 6 })).toEqual([on("2027-08-04"), on("2027-08-05", 2)]);
  });
  it.each([
    [[{ from: "2027-08-05", to: "2027-08-04" }], "종료일은"], [[{ from: "2027-08-07", to: "2027-08-08" }], "모두 휴일"], [[{ from: "2027-08-10", to: "2027-08-10" }], "이미 신청"],
    [[{ from: "2027-07-01", to: "2027-07-07" }], "사이의 날짜"], [[{ from: "2027-09-01", to: "2027-09-01" }, { from: "2027-09-01", to: "2027-09-02" }], "두 번"], [[{ from: "2027-11-01", to: "2027-11-12" }], "6일까지"], [[], "선택해"],
    [[{ from: "2027-08-02", to: "어제" }], "시작일과 종료일"],
  ])("받지 않는 날짜 %#", (s, why) => expect(pickDays(s, r)).toContain(why));
  it("2차는 남김없이 정해야 한다", () => expect(pickDays([{ from: "2027-08-02", to: "2027-08-02" }], { ...r, all: true })).toBe("6일을 모두 정해 주세요."));

  it("지난 계획일에 승인된 연차가 없으면 미사용이고, 정한 것으로 센다", () => {
    const s = dayStates([on("2027-08-02"), on("2027-08-04"), on("2027-11-01")], [ok("2027-08-02"), { ...ok("2027-08-04"), status: "대기" }], "2027-09-01");
    expect(s.map((d) => d.state)).toEqual(["사용", "미사용", "예정"]);
    expect([openOf(s), undecided(3 * DAY, s), undecided(1, s)]).toEqual([2 * DAY, DAY, 0]);
    // 못 쉰 하루를 새 날짜로 옮기면 그 줄은 없어지고, 옮기지 않으면 남는다
    expect(mergePlan(s, [on("2027-11-01"), on("2027-11-02")], 2 * DAY).map((d) => d.date)).toEqual(["2027-08-02", "2027-11-01", "2027-11-02"]);
    expect(mergePlan(s, [on("2027-11-01")], 2 * DAY).map((d) => d.date)).toEqual(["2027-08-02", "2027-08-04", "2027-11-01"]);
  });
  it("사이에 쉬는 날만 있으면 한 줄이다", () =>
    expect(spansOf([on("2027-08-06"), on("2027-08-09"), on("2027-08-11")])).toMatchObject([{ from: "2027-08-06", to: "2027-08-09", q: 8 }, { from: "2027-08-11", to: "2027-08-11", q: 4 }]));
});

it("「이 날짜로 신청」: 정한 날 가운데 신청하지 않은 것만, 쉬는 날을 건너 이어서 낸다. 하루가 안 되면 반차·반반차로 따로 낸다(1-1 점검 33번)", () => {
  const d = (date: string, q = 4, state: "사용" | "예정" | "미사용" | "휴일" = "예정") => ({ date, q, used: state === "사용" ? q : 0, state });
  expect(askSpans([d("2027-08-06"), d("2027-08-09"), d("2027-08-10", 2)], new Set())).toEqual([{ from: "2027-08-06", to: "2027-08-09", q: 8, kind: "연차" }, { from: "2027-08-10", to: "2027-08-10", q: 2, kind: "오전 반차" }]);
  expect(askSpans([d("2027-08-02"), d("2027-08-03"), d("2027-08-04"), d("2027-08-05", 1)], new Set(["2027-08-03"])).map((s) => [s.from, s.to, s.kind])).toEqual([["2027-08-02", "2027-08-02", "연차"], ["2027-08-04", "2027-08-04", "연차"], ["2027-08-05", "2027-08-05", "반반차"]]);
  expect(askSpans([d("2027-08-02", 4, "사용"), d("2027-08-03", 4, "휴일")], new Set())).toEqual([]);
  // 지난 날도 낸다: 쉬고 신청하지 않은 날은 사후 신청이다
  expect(askHref(askSpans([d("2027-07-30", 4, "미사용")], new Set())[0])).toBe("/leave?new=1&start=2027-07-30&end=2027-07-30&kind=%EC%97%B0%EC%B0%A8");
});
it("첫해분은 제61조 제2항, 문서번호는 네 자리", () => {
  expect(paperText({ step: 1, grp: "정기", first_date: null }).law).toContain("제61조 제1항 제1호");
  expect(paperText({ step: 2, grp: "첫해 9일", first_date: "2027-06-01" })).toMatchObject({ lead: expect.stringContaining("2027년 6월 1일에"), law: expect.stringContaining("제2항 제2호") });
  expect(docNo({ doc_year: 2027, doc_no: 12 })).toBe("촉진 27-0012");
});

it("부여할 연차의 묶음과 2차의 날 이름", () => {
  expect(["M9", "M10", "Y2028"].map((key) => dueSet({ key, to: "2028-12-31" }).grp)).toEqual(["첫해 9일", "첫해 2일", "정기"]);
  expect(PLAN_DAY_NAME).toEqual({ 1: "연차사용계획서", 2: "회사 지정일" });
  expect(docNo({ doc_year: 2027, doc_no: 3 }).startsWith(docPrefix(2027))).toBe(true);
});
