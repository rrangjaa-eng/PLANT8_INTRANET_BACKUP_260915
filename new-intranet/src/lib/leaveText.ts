/** 연차 화면·신청서·캘린더가 같이 쓰는 날짜 글자. DB 를 읽지 않아 화면 부품에서도 쓴다 */
import { addDaysIso, yearOfDate } from "./dates";
import { holidaysOf, weekday } from "./holidays";

export const dotDate = (iso: string) => iso.replaceAll("-", ".");
/** 「2027.02.26 ~ 03.02」. 하루면 날짜 하나, 해가 바뀌면 뒤에도 연도 */
export const periodText = (a: string, b: string) => (a === b ? dotDate(a) : `${dotDate(a)} ~ ${dotDate(a.slice(0, 4) === b.slice(0, 4) ? b.slice(5) : b)}`);
/** 반반차 시간 「16:00~18:00」 */
export const spanText = (start: string) => { const h = Number(start.slice(0, 2)) + 2; return `${start}~${String(h).padStart(2, "0")}${start.slice(2)}`; };
/** 기간에서 빠진 날 「주말 2일, 삼일절 제외」. off: 관리팀이 추가한 휴일. 빠진 날이 없으면 빈 글 */
export function skippedText(a: string, b: string, off: ReadonlySet<string>): string {
  let weekend = 0, more = 0;
  const names = new Set<string>();
  for (let d = a; d <= b; d = addDaysIso(d, 1)) {
    const name = holidaysOf(yearOfDate(d)!).get(d);
    if (weekday(d) % 6 === 0) weekend++;
    else if (name) names.add(name);
    else if (off.has(d)) more++;
  }
  const list = [...(weekend ? [`주말 ${weekend}일`] : []), ...names, ...(more ? [`휴일 ${more}일`] : [])];
  return list.length ? `${list.join(", ")} 제외` : "";
}
