/** 시작·종료 시간 칸을 읽는 규칙 한 곳: 프로젝트의 행사 시간과 캘린더 일정이 함께 쓴다 */
import { addDaysIso, parseYmd } from "./dates";
import { FormError, str } from "./form";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function timeOf(fd: FormData, k: string, label: string): string {
  const v = str(fd, k, 8).slice(0, 5);
  if (v && !TIME.test(v)) throw new FormError(`${label}을 다시 입력해 주세요.`);
  return v;
}
/** 종료일을 비웠는데 종료 시간이 시작 시간보다 이르면 밤을 넘긴 것이다: 끝나는 날은 시작일의 다음 날(1-1 점검 37번). 아니면 "". 화면(EventDates)과 저장이 같이 쓴다 */
export const overnightEnd = (start: string, from: string, to: string): string => (parseYmd(start) && from && to && to < from ? addDaysIso(start, 1) : "");
/** 종료일 칸. filled: 이 화면이 밤을 넘겨 채웠으면 그 날짜, was: 마지막으로 센 밤샘의 끝나는 날(overnightEnd) */
export type EndCell = { end: string; filled: string; was: string };
/**
 * 시작일·시간이 바뀐 뒤 종료일 칸에 둘 값. now: 지금의 overnightEnd. 프로젝트와 일정 창이 한 부품(ProjectPairs.EventDates)에서 쓴다. moved: 시작일이 올바른 다른 날짜로 바뀌었는가.
 *   - 비어 있거나 was 그대로면 now 로 따라간다: 저장된 밤샘 일정을 열어 시작일만 옮겨도 종료일이 옛 날짜로 남지 않는다.
 *   - 더는 밤을 넘기지 않으면(now 가 빈 글자) 이 화면이 채운 날짜만 비운다: 1박 2일(14시~다음 날 12시)도 날짜는 was 와 같아, 시간만 고쳐도 저장된 종료일이 지워졌다(1차 재검토).
 *   - was 와 다르면 직접 입력한 종료일이라 그대로 둔다.
 * now 가 빈 글자면 was 를 그대로 둔다: 시작일을 지우고 다시 입력하는 사이에는 셀 수 없을 뿐인데, 그때 was 를 잊어 종료일이 옛 날짜로 남았다(1차 재검토).
 * 시작일이 다른 날짜로 옮겨졌고 밤도 넘기지 않으면 was 를 잊는다: 옛 날짜를 붙들고 있으면 나중에 시간을 넣을 때 그 날짜와 같은 종료일을 바꿨다(2027-01-01 재확인).
 */
export function followEnd({ end, filled, was }: EndCell, now: string, moved = false): EndCell {
  const mine = !end || end === filled, at = now || (moved ? "" : was);
  if (end && end !== was) return { end, filled, was: at };
  if (now) return { end: now, filled: mine ? now : filled, was: at };
  return mine ? { end: "", filled: "", was: at } : { end, filled, was: at };
}
/** oneDay: 하루짜리인가. 여러 날이면 종료 시간은 마지막 날의 시각이라 시작 시간보다 빨라도 된다. what: 안내에 붙일 이름(「행사 」) */
export function readTimes(fd: FormData, oneDay: boolean, what = ""): { start_time: string; end_time: string } {
  const start_time = timeOf(fd, "start_time", `${what}시작 시간`), end_time = timeOf(fd, "end_time", `${what}종료 시간`);
  if (end_time && !start_time) throw new FormError(`${what}시작 시간을 입력해 주세요.`);
  if (end_time && oneDay && end_time < start_time) throw new FormError(`${what}종료 시간이 시작 시간보다 빠릅니다.`);
  return { start_time, end_time };
}
/** 「09:00-18:00」. 시작 시간이 없으면 "" */
export const showTimes = (start: string, end: string) => (start ? `${start}${end && `-${end}`}` : "");
