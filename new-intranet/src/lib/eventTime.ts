/** 시작·종료 시간 칸을 읽는 규칙 한 곳: 프로젝트의 행사 시간과 캘린더 일정이 함께 쓴다 */
import { addDaysIso, parseYmd } from "./dates";
import { FormError, str } from "./form";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function timeOf(fd: FormData, k: string, label: string): string {
  const v = str(fd, k, 8).slice(0, 5);
  if (v && !TIME.test(v)) throw new FormError(`${label}을 다시 입력해 주세요.`);
  return v;
}
/** 종료일을 비웠는데 종료 시간이 시작 시간보다 이르면 밤을 넘긴 것이다: 끝나는 날은 시작일의 다음 날(1-1 점검 37번). 아니면 "". 화면(EndNextDay)과 저장이 같이 쓴다 */
export const overnightEnd = (start: string, from: string, to: string): string => (parseYmd(start) && from && to && to < from ? addDaysIso(start, 1) : "");
/**
 * 시작일·시간이 바뀐 뒤 종료일 칸에 둘 값. was·now: 바뀌기 전과 뒤의 overnightEnd. 칸이 비었거나 was 그대로면 밤을 넘겨 채운 값이라 now 로 따라가고, 다르면 직접 입력한 종료일이라 그대로 둔다.
 * 「내가 채웠는가」를 따로 기억하지 않는다: 저장된 일정을 다시 열거나 되채우면 그 기억이 없어, 시작일만 옮겨도 종료일이 옛날 날짜로 남았다(1차 검토)
 */
export const followEnd = (end: string, was: string, now: string): string => (!end || end === was ? now : end);
/** oneDay: 하루짜리인가. 여러 날이면 종료 시간은 마지막 날의 시각이라 시작 시간보다 빨라도 된다. what: 안내에 붙일 이름(「행사 」) */
export function readTimes(fd: FormData, oneDay: boolean, what = ""): { start_time: string; end_time: string } {
  const start_time = timeOf(fd, "start_time", `${what}시작 시간`), end_time = timeOf(fd, "end_time", `${what}종료 시간`);
  if (end_time && !start_time) throw new FormError(`${what}시작 시간을 입력해 주세요.`);
  if (end_time && oneDay && end_time < start_time) throw new FormError(`${what}종료 시간이 시작 시간보다 빠릅니다.`);
  return { start_time, end_time };
}
/** 「09:00-18:00」. 시작 시간이 없으면 "" */
export const showTimes = (start: string, end: string) => (start ? `${start}${end && `-${end}`}` : "");
