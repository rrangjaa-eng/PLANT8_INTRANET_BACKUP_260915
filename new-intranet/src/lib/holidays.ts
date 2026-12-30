/**
 * 대한민국 공휴일과 대체공휴일(관공서의 공휴일에 관한 규정). 해마다 표를 적어 넣지 않고 계산한다.
 * 음력(설날·부처님오신날·추석)은 자바스크립트에 든 한국 음력(dangi)으로 찾는다.
 * 선거일·임시공휴일은 그때마다 정해지므로 여기 없다: 관리팀이 캘린더에 「휴일」로 추가한다.
 */
import { addDaysIso, yearInRange } from "./dates";

type Rule = {
  name: string;
  /** 공휴일인 첫 해(없으면 늘) */
  from?: number;
  /** 대체공휴일이 생기는 첫 해(없으면 대체 없음: 신정·현충일) */
  subFrom?: number;
  /** 토요일과 겹쳐도 대체공휴일이 생기는가. 설날·추석 연휴는 일요일만 */
  sat?: boolean;
};
const FIXED: (Rule & { md: string })[] = [
  { md: "01-01", name: "신정" },
  { md: "03-01", name: "삼일절", subFrom: 2022, sat: true },
  { md: "05-01", name: "노동절", from: 2026, subFrom: 2026, sat: true },
  { md: "05-05", name: "어린이날", subFrom: 2014, sat: true },
  { md: "06-06", name: "현충일" },
  { md: "07-17", name: "제헌절", from: 2026, subFrom: 2026, sat: true },
  { md: "08-15", name: "광복절", subFrom: 2021, sat: true },
  { md: "10-03", name: "개천절", subFrom: 2021, sat: true },
  { md: "10-09", name: "한글날", from: 2013, subFrom: 2021, sat: true },
  { md: "12-25", name: "성탄절", subFrom: 2023, sat: true },
];
const SEOL: Rule = { name: "설날", subFrom: 2014 };
const CHUSEOK: Rule = { name: "추석", subFrom: 2014 };
const VESAK: Rule = { name: "부처님오신날", subFrom: 2023, sat: true };

const DANGI = new Intl.DateTimeFormat("en-u-ca-dangi", { timeZone: "UTC", month: "numeric", day: "numeric" });
/** 그 해의 음력 「월/일」 → 양력. 윤달(「4bis」)은 숫자가 아니라 걸리지 않는다 */
function lunarDays(year: number): Map<string, string> {
  const out = new Map<string, string>();
  for (let d = `${year}-01-15`; d <= `${year}-10-20`; d = addDaysIso(d, 1)) {
    const p = DANGI.formatToParts(new Date(`${d}T00:00:00Z`));
    const at = (t: string) => p.find((x) => x.type === t)?.value ?? "";
    const k = `${at("month")}/${at("day")}`;
    if (!out.has(k)) out.set(k, d);
  }
  return out;
}
/** 요일: 0 일요일 ~ 6 토요일 */
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

const made = new Map<number, Map<string, string>>();
/** 그 해의 공휴일: "2027-02-07" → "설날". 겹친 날은 이름을 모두 적는다. 다루지 않는 해(달력 끝 주에 섞이는 1989·2101년 날짜)는 비어 있다 */
export function holidaysOf(year: number): Map<string, string> {
  if (!yearInRange(year)) return new Map();
  const had = made.get(year);
  if (had) return had;
  const days = new Map<string, Rule[]>();
  const put = (iso: string | undefined, r: Rule) => {
    if (iso && year >= (r.from ?? 0)) days.set(iso, [...(days.get(iso) ?? []), r]);
  };
  for (const f of FIXED) put(`${year}-${f.md}`, f);
  const lunar = lunarDays(year);
  for (const [md, r] of [["1/1", SEOL], ["8/15", CHUSEOK]] as const) {
    const d = lunar.get(md);
    if (!d) continue;
    put(addDaysIso(d, -1), { ...r, name: `${r.name} 연휴` });
    put(d, r);
    put(addDaysIso(d, 1), { ...r, name: `${r.name} 연휴` });
  }
  put(lunar.get("4/8"), VESAK);

  const out = new Map([...days].map(([d, rs]) => [d, rs.map((r) => r.name).join("·")]));
  for (const d of [...days.keys()].sort()) {
    const rs = days.get(d)!, w = weekday(d);
    // 대체공휴일이 있는 공휴일이 일요일(연휴가 아니면 토요일도)이거나 다른 공휴일과 겹치면 하루
    if (!rs.some((r) => year >= (r.subFrom ?? Infinity) && (w === 0 || (w === 6 && r.sat) || rs.length > 1))) continue;
    let s = addDaysIso(d, 1);
    while (out.has(s) || weekday(s) === 0 || weekday(s) === 6) s = addDaysIso(s, 1);
    out.set(s, "대체공휴일");
  }
  made.set(year, out);
  return out;
}
