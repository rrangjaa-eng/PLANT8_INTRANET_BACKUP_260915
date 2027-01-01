/** 연차 규칙(lib/leaveRules). 기댓값은 설계안(12-30)의 예시 그대로다 */
import { describe, expect, it } from "vitest";
import { DAY, daysText, LEAVE_KINDS, balanceNext, balanceNow, balanceOf, dueLot, nextGrant, planOf, type LeaveFacts, clashes, grantsDue, kindLabel, leaveInput, monthGrants, monthsAfter, promoWhen, quartersOf, sendBy, settle, sickSplit, startFrom, stepsOf, turnOf, usedDays, workDays, yearGrant, NO_START, type Lot } from "@/lib/leaveRules";
import { skippedText } from "@/lib/leaveText";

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

describe("병가는 남은 연차부터", () => {
  const three = use(1, "2027-03-16", "2027-03-17", "2027-03-18");
  const split = (left: number, used = use(0.5), days = three) => {
    const x = sickSplit([lot(1, "2027-01-01", "2027-12-31", left)], used, days);
    return [x.leave.map((d) => d.q / DAY), x.sick.map((d) => d.q / DAY)];
  };
  it("남은 연차로 채우고 모자란 날만 병가다(안내 문서의 표)", () => {
    expect([split(5), split(1), split(0)]).toEqual([[[1, 1, 1], []], [[1], [1, 1]], [[], [1, 1, 1]]]);
  });
  it("하루가 안 되는 연차도 남기지 않고 그날의 나머지만 병가다", () => expect(split(1.25)).toEqual([[1, 0.25], [0.75, 1]]));
  it("이미 신청한 뒷날의 연차를 빼앗지 않고, 기한이 지난 연차는 쓰지 않는다", () => {
    expect(split(1, use(1, "2027-05-03"))).toEqual([[], [1, 1, 1]]);
    expect(sickSplit([lot(1, "2026-01-01", "2026-12-31", 9)], [], three).leave).toEqual([]);
  });
  it("이름에 무급을 함께 적는다", () => expect([kindLabel("병가"), kindLabel("연차")]).toEqual(["병가(무급)", "연차"]));
});

describe("차례·남은 연차·겹침·부여할 때", () => {
  it("팀장이 승인하면 대표 차례, 팀장이 없어지면 대표 차례", () => {
    const r = (kind: "연차" | "재택", lead_at: string | null, status = "대기") => ({ kind, lead_at, status });
    expect([turnOf(r("연차", null), true), turnOf(r("연차", "x"), true), turnOf(r("재택", null), true), turnOf(r("재택", null), false), turnOf(r("연차", null, "승인"), true)]).toEqual(["팀장", "대표", "팀장", "대표", null]);
  });
  it("부여는 늘 사용, 신청 중, 남은 연차의 합이다", () => {
    const lots = [lot(1, "2026-01-01", "2026-12-31", 3), lot(2, "2027-01-01", "2027-12-31", 15)];
    const b = balanceOf(lots, { cut: use(1, "2027-01-04"), ok: [...use(1, "2026-05-06"), ...use(1.75, "2027-01-08")], wait: use(1, "2027-02-26", "2027-03-02") }, "2027-02-20");
    expect(b).toEqual({ granted: 14 * DAY, used: 1.75 * DAY, waiting: 2 * DAY, left: 10.25 * DAY });
  });
  it("하루를 넘게 쉬거나 같은 반차를 두 번 내면 겹친다", () => {
    const d = (kind: "연차" | "오전 반차" | "오후 반차" | "반반차" | "재택", q: number, start_time: string | null = null) => ({ day: "2027-03-02", kind, q, start_time });
    expect([clashes([d("오전 반차", 2)], d("오후 반차", 2)), clashes([d("오전 반차", 2)], d("재택", 4)), clashes([d("반반차", 1, "09:00")], d("반반차", 1, "16:00"))]).toEqual([false, false, false]);
    expect([clashes([d("오전 반차", 2)], d("오전 반차", 2)), clashes([d("오전 반차", 2)], d("연차", 4)), clashes([d("연차", 4)], d("재택", 4)), clashes([d("재택", 4)], d("연차", 4)), clashes([d("반반차", 1, "09:00")], d("반반차", 1, "09:00"))]).toEqual([true, true, true, true, true]);
  });
  it("남은 일수를 입력한 기준일 뒤에 생긴 것만, 한 번만 부여한다", () => {
    const keys = (start: string | null, today: string, ...have: string[]) => grantsDue("2026-09-01", start, today, new Set(have)).map((x) => x.key);
    expect(keys("2026-12-31", "2027-01-05")).toEqual(["M4", "Y2027"]);
    expect(keys("2027-01-01", "2027-02-01", "M5")).toEqual([]);
    // 기한이 지난 것도 돌려준다(부여 전에 쓴 날이 거기서 나갔을 수 있다). 어디까지 셀지는 repo/leave 가 정한다
    expect(keys("2027-01-01", "2028-01-02")).toEqual(expect.arrayContaining(["M6", "M11", "Y2028"]));
    expect(keys("2027-01-01", "2028-01-02")).not.toContain("Y2027");
  });
});

describe("일수 칸", () => {
  it("0.25일 단위만 받는다", () => {
    expect(["11.25", "15", "0.5일"].map((v) => quartersOf(v, "일수"))).toEqual([45, 60, 2]);
    for (const v of ["", "1.3", "-1", "열흘", "1e2"]) expect(() => quartersOf(v, "일수")).toThrow("0.25일 단위");
  });
});

describe("신청 창", () => {
  it("감춘 칸은 계산에 쓰지 않는다: 하루 구분의 종료일, 반반차가 아닌 시각", () => {
    const at = (k: Parameters<typeof leaveInput>[0], end: string, time = "16:00") => { const v = leaveInput(k, "2027-02-24", end, time); return [v.end_date, v.start_time]; };
    expect([at("연차", ""), at("연차", "2027-02-26"), at("오전 반차", "2027-02-26"), at("반반차", "2027-02-26"), at("반반차", "", "17:30")])
      .toEqual([["2027-02-24", null], ["2027-02-26", null], ["2027-02-24", null], ["2027-02-24", "16:00"], ["2027-02-24", null]]);
  });
  it("재택은 사용 연차 0일, 휴가는 사용 휴가로 센다", () => {
    expect([usedDays("연차", 8), usedDays("재택", 4), usedDays("병가", 4)]).toEqual([{ leave: 8, rest: null }, { leave: 0, rest: null }, { leave: null, rest: 4 }]);
  });
  it("빠진 날을 적는다", () => {
    expect([skippedText("2027-02-26", "2027-03-02", new Set()), skippedText("2027-02-24", "2027-02-24", new Set())]).toEqual(["주말 2일, 삼일절 제외", ""]);
  });
});

describe("12-31 검토: 공제 순서, 같은 기한의 순서, 반차 시간", () => {
  it("공제는 회사가 추가한 연차부터 빠지고, 모자란 만큼만 법정에서 빠진다. 신청은 법정부터 그대로다", () => {
    const lots = [lot(1, "2027-01-01", "2027-12-31", 15), lot(2, "2027-01-01", "2027-12-31", 2, false)], cut = (days: number) => [{ date: "2027-05-03", q: days * DAY, cut: true as const }];
    const left = (u: Parameters<typeof settle>[1]) => [...settle(lots, u).left.values()].map((q) => q / DAY);
    expect([left(cut(2)), left(cut(3)), left(use(2, "2027-05-03"))]).toEqual([[15, 0], [14, 0], [13, 2]]);
  });
  it("기한과 시작이 같은 줄은 적힌 차례대로 쓴다: 나눈 줄의 번호가 음수여도 뒤의 것이 먼저 나가지 않는다", () => {
    const s = settle([lot(5, "2027-07-01", "2027-08-31", 9), lot(-5, "2027-07-01", "2027-08-31", 2)], use(1, "2027-07-05"));
    expect([...s.left.values()].map((q) => q / DAY)).toEqual([8, 2]);
  });
  it("반차와 반반차의 시간이 겹치면 막고, 이어지기만 하면 받는다", () => {
    const d = (kind: "오전 반차" | "오후 반차" | "반반차", start_time: string | null = null) => ({ day: "2027-03-02", kind, q: kind === "반반차" ? 1 : 2, start_time });
    const both = (a: ReturnType<typeof d>, b: ReturnType<typeof d>) => { const x = clashes([a], b); expect(clashes([b], a)).toBe(x); return x; };
    expect([both(d("오전 반차"), d("반반차", "10:00")), both(d("오전 반차"), d("반반차", "13:30")), both(d("오후 반차"), d("반반차", "16:00")), both(d("반반차", "10:00"), d("반반차", "11:30"))]).toEqual([true, true, true, true]);
    expect([both(d("오전 반차"), d("반반차", "14:00")), both(d("오후 반차"), d("반반차", "12:00")), both(d("반반차", "10:00"), d("반반차", "12:00")), both(d("오전 반차"), d("오후 반차"))]).toEqual([false, false, false, false]);
  });
});

describe("내년 연차 미리 신청(12-31 사용자 결정)", () => {
  const today = "2027-03-02", hired = "2022-05-02", now = lot(1, "2027-01-01", "2027-12-31", 5);
  const facts = (have: string[] = [], more: Lot[] = []) => { const n = nextGrant(hired, "2027-01-01", today, new Set(have)); return { hired: true, ready: true, lots: [now, ...more, ...(n ? [n] : [])], cuts: [], taken: [], off: [], blind: [] } as LeaveFacts; };
  const plan = (f: LeaveFacts, kind: "연차" | "병가", a: string, b = a) => planOf(f, { kind, start_date: a, end_date: b, start_time: null }, today);
  it("부여할 일수는 1월 1일 부여와 같고, 이미 부여했으면 겹쳐 세지 않는다. 첫해 매월분은 세지 않는다", () => {
    expect(nextGrant(hired, "2027-01-01", today, new Set())).toEqual({ id: -2028, from: "2028-01-01", to: "2028-12-31", q: yearGrant(hired, 2028)!.q, legal: true });
    expect(nextGrant(hired, null, today, new Set(["Y2028"]))).toBeNull();
    // 부여 전 줄의 번호는 정기분·매월분이 섞여도 겹치지 않는다
    const due = grantsDue("2026-09-01", null, "2027-07-31", new Set()).map(dueLot), next = nextGrant("2026-09-01", null, "2027-07-31", new Set())!;
    expect(new Set([...due, next].map((l) => l.id)).size).toBe(12);
    expect(nextGrant("2027-02-01", null, today, new Set())!.q).toBe(yearGrant("2027-02-01", 2028)!.q);
  });
  it("내년 날짜는 내년 것만 줄고 올해 남은 연차는 그대로다. 부여할 일수를 넘으면 받지 않는다", () => {
    const f = facts(), all = yearGrant(hired, 2028)!.q;
    expect(plan(f, "연차", "2028-01-04", "2028-01-05")).toMatchObject({ left: null, next: all - 2 * DAY, sheet: { left_q: 5 * DAY, next_use_q: 2 * DAY } });
    expect(plan(f, "연차", "2027-03-03")).toMatchObject({ left: 4 * DAY, next: null, sheet: { left_q: 4 * DAY, next_q: all, next_use_q: 0 } });
    expect(plan(f, "연차", "2027-12-31", "2028-01-03")).toMatchObject({ left: 4 * DAY, next: all - DAY, sheet: { next_use_q: DAY } });
    expect(plan(f, "연차", "2028-01-03", "2028-03-31")).toMatch(/^내년 남은 연차가 .+ 부족합니다/);
    expect(balanceNext(f, today)).toEqual({ granted: all, used: 0, waiting: 0, left: all });
  });
  it("병가도 내년 연차부터 채운다", () => {
    const p = plan(facts(), "병가", "2028-01-04");
    expect(typeof p !== "string" && p.parts.map((x) => x.kind)).toEqual(["연차"]);
  });
  it("실제로 부여하면 미리 쓴 만큼 그해 것에서 빠져 있다", () => {
    const taken = [{ day: "2028-01-04", kind: "연차" as const, q: DAY, start_time: null, status: "승인" }], q = yearGrant(hired, 2028)!.q;
    const before = balanceNext({ ...facts(), taken }, today), given = { lots: [lot(9, "2028-01-01", "2028-12-31", q / DAY)], cuts: [], taken };
    expect(balanceNow(given, "2028-01-02")).toEqual(before);
  });
});

describe("시작할 때 남은 연차를 쓸 수 있는 첫날(32번)", () => {
  it("기준일이 있는 해의 1월 1일부터, 그해 입사했으면 입사일부터다", () => {
    expect([startFrom("2020-03-02", "2026-12-31"), startFrom("2026-05-11", "2026-12-31"), startFrom("2026-05-11", "2027-01-04"), startFrom("2026-01-01", "2026-12-31"), startFrom("2026-12-31", "2026-12-31")])
      .toEqual(["2026-01-01", "2026-05-11", "2027-01-01", "2026-01-01", "2026-12-31"]);
  });
  it("첫해 매월분은 해가 바뀌어도 입사일부터다: 지난해 말에 쓴 첫해 연차가 나갈 곳이 있다", () => {
    expect([startFrom("2026-05-11", "2027-01-04", "2027-05-10"), startFrom("2026-05-11", "2027-01-04", "2027-12-31")]).toEqual(["2026-05-11", "2027-01-01"]);
    // 관리팀이 기한을 직접 고쳐 입사 1년이 되는 날과 달라도 같다. 입사 1년이 지났으면 올해분이다
    expect([startFrom("2026-05-11", "2027-01-04", "2027-05-31"), startFrom("2024-05-11", "2027-01-04", "2027-05-31")]).toEqual(["2026-05-11", "2027-01-01"]);
  });
});

describe("남은 연차를 입력하기 전인 직원의 신청(29번)", () => {
  const ask = (ready: boolean, kind: "연차" | "병가" | "재택", lots: Lot[] = []) => planOf({ hired: true, ready, lots, cuts: [], taken: [], off: [], blind: [] }, { kind, start_date: "2027-05-06", end_date: "2027-05-07", start_time: null }, "2027-05-01");
  it("모자라는지 모르므로 부족·무급으로 답하지 않고 까닭을 적는다", () => {
    expect([ask(false, "연차"), ask(false, "병가")]).toEqual([NO_START, NO_START]);
    expect(ask(true, "연차")).toBe("남은 연차가 2일 부족합니다.");
  });
  it("연차와 상관없는 신청과, 아는 연차로 채워지는 신청은 그대로 받는다", () => {
    expect([ask(false, "재택"), ask(false, "연차", [lot(1, "2027-01-01", "2027-12-31", 2)]), ask(false, "병가", [lot(1, "2027-01-01", "2027-12-31", 2)])].map((x) => typeof x)).toEqual(["object", "object", "object"]);
  });
});
