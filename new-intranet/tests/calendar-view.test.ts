/**
 * 캘린더 보기(12-30 사용자 요청): 월별·주별·일별, 노트북 창에서 스크롤 없이 한 달,
 * 칸을 늘리지 않고 들어가는 만큼 보인 뒤 나머지는 줄임표.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CAL_LANES, calBack, calMove, calQuery, calSeen, calShow, clockHours, hiddenOn, onClock, placeDay, placeWeek, weekOf, weeksOf, withNeed } from "@/lib/calendarRules";
import { yearOfDate } from "@/lib/dates";
import { holidaysOf } from "@/lib/holidays";

const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf8");
const T = "2026-12-30";

describe("주소와 보기", () => {
  it("보기와 그날: 잘못된 주소는 오늘", () => {
    expect(calShow({}, T)).toEqual({ view: "month", day: T });
    expect(calShow({ ym: "2027-01" }, T)).toEqual({ view: "month", day: "2027-01-01" });
    expect(calShow({ view: "week", d: "2027-01-05" }, T)).toEqual({ view: "week", day: "2027-01-05" });
    for (const d of ["2027-02-30", "9999-01-01", "<b>", undefined]) expect(calShow({ view: "day", d }, T)).toEqual({ view: "day", day: T });
    expect(calShow({ view: "year", ym: "x" }, T)).toEqual({ view: "month", day: T });
  });
  it("앞뒤로 넘기기는 달·해를 넘고, 주소로 되돌아온다", () => {
    expect([calMove("month", T, 1), calMove("week", T, 1), calMove("day", "2026-12-31", 1), calMove("month", "2027-01-31", -1)]).toEqual(["2027-01-01", "2027-01-06", "2027-01-01", "2026-12-01"]);
    expect([calQuery("month", T), calQuery("week", T), calQuery("이상한 값", T)]).toEqual(["&ym=2026-12", "&view=week&d=2026-12-30", "&ym=2026-12"]);
    expect(weekOf(T)).toEqual(["2026-12-27", "2026-12-28", "2026-12-29", T, "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("다루는 해의 양 끝: 섞여 나오는 바깥 해 날짜에서 오류가 나지 않는다", () => {
    for (const d of ["1990-01-01", "2100-12-31"]) for (const x of [...weekOf(d), ...weeksOf(d.slice(0, 7)).flat()]) expect(() => holidaysOf(yearOfDate(x) ?? 0)).not.toThrow();
    expect(holidaysOf(2101).size).toBe(0);
  });
  it("저장한 것이 없으면 보던 그대로, 보던 날을 모르면 처음 화면", () => {
    expect([calSeen("week", T), calSeen("", T), calSeen("week", ""), calSeen("week", "x")]).toEqual(["&view=week&d=2026-12-30", "&ym=2026-12", "", ""]);
  });
  it("저장·삭제 뒤: 보던 곳에 걸친 일정이면 보던 그대로, 아니면 시작하는 날로", () => {
    expect(calBack("day", "2026-12-11", "2026-12-10", "2026-12-12")).toBe("2026-12-11");
    expect(calBack("day", "2026-12-11", "2026-12-20", "2026-12-20")).toBe("2026-12-20");
    expect(calBack("week", "2027-01-01", "2026-12-28", "2026-12-28")).toBe("2027-01-01");
    expect(calBack("month", "2027-01-01", "2026-12-30", "2027-01-02")).toBe("2027-01-01");
    expect(calBack("month", "2027-01-01", "2027-02-03", "2027-02-03")).toBe("2027-02-03");
    expect(calBack("", "", "2027-02-03", "2027-02-03")).toBe("2027-02-03");
  });
});

describe("들어가는 만큼 보이고 나머지는 줄임표", () => {
  const w = weekOf("2026-12-15"), one = (d: string, n: number) => Array.from({ length: n }, () => ({ start: d, end: d }));
  const lists = [one("2026-12-15", 1), one("2026-12-15", 2), one("2026-12-15", 5), one("2026-12-15", 30),
    [{ start: "2026-12-14", end: "2026-12-18" }, { start: "2026-12-15", end: "2026-12-16" }, ...one("2026-12-16", 3), ...one("2026-12-18", 2), { start: "2026-12-13", end: "2026-12-14" }]];
  it("보이는 것과 가려진 것을 더하면 늘 그날 전부이고, 줄임표 자리는 겹치지 않는다", () => {
    for (const list of lists) for (let n = 2; n <= CAL_LANES; n++) {
      const placed = withNeed(placeWeek(w, list));
      w.forEach((_, i) => {
        const on = placed.filter((p) => p.from <= i && i <= p.to), shown = on.filter((p) => p.need <= n), hid = hiddenOn(placed, i, n);
        expect(shown.length + hid).toBe(on.length);
        expect(shown.every((p) => p.row < (hid ? n - 1 : n))).toBe(true);
      });
    }
  });
  it("딱 맞으면 줄임표 없이 모두, 넘치면 한 줄만 줄임표에 내준다", () => {
    const five = withNeed(placeWeek(w, lists[2]));
    expect([2, 3, 4, 5].map((n) => hiddenOn(five, 2, n))).toEqual([4, 3, 2, 0]);
  });
  it("여러 날 일정은 위 줄에 둔다: 하루가 붐벼도 한가한 날에서까지 가려지지 않는다", () => {
    const busy = withNeed(placeWeek(w, [...Array.from({ length: 3 }, () => ({ start: "2026-12-13", end: "2026-12-14" })), { start: "2026-12-14", end: "2026-12-18" }, ...one("2026-12-14", 2)]));
    expect([2, 3, 4, 5].map((i) => hiddenOn(busy, i, 3))).toEqual([0, 0, 0, 0]);
    expect(hiddenOn(busy, 1, 3)).toBe(4);
  });
  it("칸 높이 단계(CSS)가 줄 높이와 맞고, 빠진 단계가 없다", () => {
    const [, dayH, evH] = css.match(/--day-h: (\d+)px; --ev-h: (\d+)px; container: cal-week/)!.map(Number);
    const at = (n: number) => dayH + n * evH + 1;
    for (let n = 3; n <= CAL_LANES; n++) {
      expect(css).toContain(`(height >= ${at(n)}px) { .cal-week .cal-ev.need-${n} { display: flex; } }`);
      expect(css).toContain(`${n < CAL_LANES ? `(${at(n)}px <= height < ${at(n + 1)}px)` : `(height >= ${at(n)}px)`} { .more-${n} { display: block; } }`);
    }
    expect(css).toContain(`(height < ${at(3)}px) { .more-2 { display: block; } }`);
    expect(css).not.toContain(`.more-${CAL_LANES + 1} `);
    expect(Number(css.match(/\.cal-mon \{[^}]*grid-auto-rows: minmax\((\d+)px, 1fr\)/)![1])).toBeGreaterThanOrEqual(at(2)); // 가장 좁아도 두 줄(일정 하나와 줄임표)
  });
  it("막대의 글자 줄이 막대 줄 안에 들어간다: PC 화면과 인쇄가 같은 규칙을 쓴다(인쇄에서 글자 아래가 잘렸다)", () => {
    const bar = css.match(/@media print, screen and \(min-width: 761px\) \{ \.cal-week \.cal-ev, \.cal-all \.cal-ev \{ margin-block: 0 (\d+)px; padding-block: 0; line-height: var\(--l(\d+)\); \} \}/)!.slice(1).map(Number);
    const need = bar[0] + bar[1] + 2; // 아래 여백 + 글자 줄 + 위아래 테두리
    const screen = Number(css.match(/--ev-h: (\d+)px; container: cal-week/)![1]);
    const print = Number(css.match(/@media print \{ \.cal-week \{ --day-h: \d+px; --ev-h: (\d+)px;/)![1]);
    expect(Math.min(screen, print)).toBeGreaterThanOrEqual(need);
  });
});

describe("시간표", () => {
  const e = (time: string) => ({ time });
  it("하루짜리이고 시간이 있는 것만 시간표에", () => {
    expect([{ start: T, end: T, time: "10:00" }, { start: T, end: T, time: "" }, { start: T, end: "2026-12-31", time: "10:00-12:00" }].map(onClock)).toEqual([true, false, false]);
  });
  it("겹치면 나란히, 맞닿으면 제 폭 그대로", () => {
    const got = placeDay([e("13:00-14:00"), e("09:00-12:00"), e("10:00-11:00"), e("11:00-12:00"), e("12:00-13:00")]);
    expect(got.map((x) => [x.e.time, x.col, x.cols])).toEqual([["09:00-12:00", 0, 2], ["10:00-11:00", 1, 2], ["11:00-12:00", 1, 2], ["12:00-13:00", 0, 1], ["13:00-14:00", 0, 1]]);
  });
  it("종료 시간이 없거나 짧으면 한 시간, 자정을 넘지 않는다", () => {
    expect(placeDay([e("10:00"), e("15:00-15:10"), e("23:50")]).map((x) => [x.from, x.to])).toEqual([[600, 660], [900, 960], [1380, 1440]]);
  });
  it("8~21시, 그 밖의 일정이 있으면 넓힌다", () => {
    expect(clockHours([])).toEqual([8, 21]);
    expect(clockHours(placeDay([e("06:30-07:30"), e("22:00-23:10")]))).toEqual([6, 24]);
  });
});
