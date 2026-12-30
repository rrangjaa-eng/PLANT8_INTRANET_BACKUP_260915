/** 연차 규칙(lib/leaveRules). 기댓값은 설계안(12-30)의 예시 그대로다 */
import { describe, expect, it } from "vitest";
import { DAY, daysText, LEAVE_KINDS, monthGrants, monthsAfter, promoWhen, sendBy, settle, stepsOf, workDays, yearGrant, type Lot } from "@/lib/leaveRules";

const g = (hired: string, y: number) => { const x = yearGrant(hired, y); return x && x.q / DAY; };
const lot = (id: number, from: string, to: string, days: number, legal = true): Lot => ({ id, from, to, q: days * DAY, legal });
const use = (days: number, ...dates: string[]) => dates.map((date) => ({ date, q: days * DAY }));

describe("부여", () => {
  it("1월 1일까지 채운 근속 연수로 정하고 25일을 넘지 않는다", () => {
    expect([g("2024-03-04", 2027), g("2024-01-01", 2027), g("2022-01-01", 2027), g("2022-01-02", 2027), g("1995-01-01", 2027)]).toEqual([15, 16, 17, 16, 25]);
  });
  it("입사한 다음 해에는 일한 날만큼, 0.25일로 올린다", () => {
    expect([g("2026-07-01", 2027), g("2027-05-10", 2028), g("2026-09-01", 2027), g("2026-01-01", 2027), g("2026-12-31", 2027)]).toEqual([7.75, 9.75, 5.25, 15, 0.25]);
    expect([g("2027-01-01", 2027), g("2027-05-10", 2027)]).toEqual([null, null]);
  });
  it("첫해 매월분은 11일이고 입사 1년이 되는 날 전까지다", () => {
    const m = monthGrants("2027-05-10");
    expect([m.length, m[0].from, m[6].from, m[7].from, m[10].from]).toEqual([11, "2027-06-10", "2027-12-10", "2028-01-10", "2028-04-10"]);
    expect(new Set(m.map((x) => x.to))).toEqual(new Set(["2028-05-09"]));
  });
  it("같은 날이 없는 달은 말일에 한 달을 채운다", () => {
    expect([monthsAfter("2027-01-31", 1), monthsAfter("2027-01-31", 2), monthsAfter("2027-10-31", 1), monthsAfter("2028-02-29", 12), monthsAfter("2027-01-15", -1), monthsAfter("2027-12-10", 1)])
      .toEqual(["2027-03-01", "2027-03-31", "2027-12-01", "2029-03-01", "2026-12-15", "2028-01-10"]);
  });
});

describe("쉬는 날 세기와 승인 차례", () => {
  it("주말·공휴일·회사 휴일을 뺀다", () => {
    expect(workDays("2027-02-26", "2027-03-02")).toEqual(["2027-02-26", "2027-03-02"]);
    expect(workDays("2027-02-26", "2027-03-02", new Set(["2027-03-02"]))).toEqual(["2027-02-26"]);
    expect(workDays("2027-02-27", "2027-03-01")).toEqual([]);
  });
  it("연차·반차·휴가는 팀장과 대표, 반반차·재택은 팀장, 팀장이 없으면 대표", () => {
    const both = (Object.keys(LEAVE_KINDS) as (keyof typeof LEAVE_KINDS)[]).filter((k) => stepsOf(k, true).length === 2);
    expect(both).toEqual(["연차", "오전 반차", "오후 반차", "병가", "경조휴가", "기타휴가"]);
    expect([stepsOf("반반차", true), stepsOf("재택", true), stepsOf("반반차", false), stepsOf("연차", false)]).toEqual([["팀장"], ["팀장"], ["대표"], ["대표"]]);
  });
});

describe("남은 연차", () => {
  const year = lot(1, "2027-01-01", "2027-12-31", 10), prize = lot(2, "2027-03-01", "2027-06-30", 2, false);
  const left = (uses: ReturnType<typeof use>) => [...settle([year, prize], uses).left.values()].map(daysText);
  it("쉬는 날 기준으로 기한이 먼저 끝나는 것부터 나간다", () => {
    expect(left(use(1, "2027-05-03", "2027-05-04", "2027-05-06"))).toEqual(["9일", "0일"]);
    expect(left(use(1, "2027-02-02", "2027-02-03", "2027-02-04"))).toEqual(["7일", "2일"]);
    expect(left(use(1, "2027-07-05", "2027-07-06", "2027-07-07"))).toEqual(["7일", "2일"]);
  });
  it("기한이 같으면 법정 연차 먼저", () => {
    const s = settle([lot(1, "2027-01-01", "2027-12-31", 1, false), lot(2, "2027-01-01", "2027-12-31", 1)], use(1, "2027-04-01"));
    expect([...s.left]).toEqual([[1, 4], [2, 0]]);
  });
  it("설계안의 통장: 15일에서 1.75일을 쓰고 2일을 신청하면 11.25일", () => {
    const s = settle([lot(1, "2027-01-01", "2027-12-31", 15)], [...use(1, "2027-01-08", "2027-02-26", "2027-03-02"), ...use(0.5, "2027-01-22"), ...use(0.25, "2027-02-05")]);
    expect([daysText(s.left.get(1)!), s.short]).toEqual(["11.25일", []]);
  });
  it("모자라거나 기간 밖이면 그날을 알려 준다. 나중 날짜의 신청 몫도 앞 날짜가 빼앗지 못한다", () => {
    expect(settle([prize], use(1, "2027-02-26", "2027-03-02")).short).toEqual(use(1, "2027-02-26"));
    const one = [lot(1, "2027-01-01", "2027-12-31", 1)];
    expect(settle(one, use(1, "2027-11-01", "2027-04-01")).short).toEqual(use(1, "2027-11-01"));
    expect(settle(one, [...use(0.5, "2027-04-01"), ...use(1, "2027-04-02")]).short).toEqual(use(0.5, "2027-04-02"));
  });
});

describe("사용촉진 시기", () => {
  it("기한에서 거꾸로 센다", () => {
    expect(promoWhen("정기", "2027-12-31")).toEqual({ first: ["2027-07-01", "2027-07-10"], second: "2027-10-31" });
    expect(promoWhen("첫해 9일", "2027-08-31")).toEqual({ first: ["2027-06-01", "2027-06-10"], second: "2027-07-31" });
    expect(promoWhen("첫해 2일", "2027-08-31")).toEqual({ first: ["2027-08-01", "2027-08-05"], second: "2027-08-21" });
  });
  it("마지막 날이 쉬는 날이면 앞 근무일까지", () => {
    expect([sendBy("2027-07-10"), sendBy("2027-10-31")]).toEqual(["2027-07-09", "2027-10-29"]);
  });
});
