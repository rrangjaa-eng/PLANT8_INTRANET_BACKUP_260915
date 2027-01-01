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
/**
 * 종료일을 누가 정했는가. mine: 이 화면이 밤을 넘겨 채웠다(비어 있는 것도 여기 든다), saved: 저장된 날짜인데 밤을 넘긴 다음 날이다, typed: 사람이 정했다.
 * 지금 날짜가 밤을 넘긴 다음 날과 같은지로 짐작하지 않고 이것을 적어 둔다: 짐작하면 직접 입력한 종료일이 시작일을 바꾸는 사이 우연히 다음 날과 같아진 순간 따라 움직였다(2027-01-01 재확인)
 */
export type EndBy = "mine" | "saved" | "typed";
/** 열었을 때(아무것도 고치기 전) 종료일을 누가 정한 것으로 볼지. 여기서 한 번만 정한다. night: 고치기 전 값의 overnightEnd */
export const endBy = (end: string, night: string): EndBy => (!end ? "mine" : end === night ? "saved" : "typed");
/**
 * 시작일·시간이 바뀐 뒤 종료일 칸에 둘 값. now: 바뀐 뒤의 overnightEnd, moved: 시작일이 올바른 다른 날짜로 바뀌었는가. 프로젝트와 일정 창이 한 부품(ProjectPairs.EventDates)에서 쓴다.
 *   - typed 는 움직이지 않는다.
 *   - mine 은 늘 now 다: 더는 밤을 넘기지 않으면 비운다.
 *   - saved 는 밤을 넘기면 now 로 따라가고, 넘기지 않아도 지우지 않는다(저장된 날짜다). 그 채로 시작일을 옮기면 그때부터 사람이 정한 날짜로 둔다.
 */
export function followEnd(end: string, by: EndBy, now: string, moved = false): { end: string; by: EndBy } {
  if (by === "typed") return { end, by };
  if (by === "mine") return { end: now, by };
  return now ? { end: now, by } : { end, by: moved ? "typed" : by };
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
