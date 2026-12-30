/** 시작·종료 시간 칸을 읽는 규칙 한 곳: 프로젝트의 행사 시간과 캘린더 일정이 함께 쓴다 */
import { FormError, str } from "./form";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function timeOf(fd: FormData, k: string, label: string): string {
  const v = str(fd, k, 8).slice(0, 5);
  if (v && !TIME.test(v)) throw new FormError(`${label}을 다시 입력해 주세요.`);
  return v;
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
