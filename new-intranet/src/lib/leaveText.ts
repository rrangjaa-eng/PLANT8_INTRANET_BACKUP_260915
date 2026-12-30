/** 연차 화면·신청서·캘린더가 같이 쓰는 날짜 글자. DB 를 읽지 않아 화면 부품에서도 쓴다 */
export const dotDate = (iso: string) => iso.replaceAll("-", ".");
/** 「2027.02.26 ~ 03.02」. 하루면 날짜 하나, 해가 바뀌면 뒤에도 연도 */
export const periodText = (a: string, b: string) => (a === b ? dotDate(a) : `${dotDate(a)} ~ ${dotDate(a.slice(0, 4) === b.slice(0, 4) ? b.slice(5) : b)}`);
/** 반반차 시간 「16:00~18:00」 */
export const spanText = (start: string) => { const h = Number(start.slice(0, 2)) + 2; return `${start}~${String(h).padStart(2, "0")}${start.slice(2)}`; };
