/**
 * 완료 안내(연두색)를 얼마나 보일지 정하는 한 곳. 화면 위 안내(DoneNote)·실행가 화면 아래 자리(RowToasts)·팝업이 넘긴 안내(Pop)가 함께 쓴다.
 * 재는 일(가려 있거나 읽는 중이면 멈춤)은 components/useNoticeLife 가 한다.
 */

/** 저장은 됐지만 사람이 더 할 일이 있거나(「직접 알려 주세요」, 「고쳐야 합니다」) 하지 못한 것이 있다는 말. 놓치면 안 되므로 스스로 사라지지 않는다 */
const MORE = /주세요|주시고|해야 |야 합니다|못했습니다|못합니다|않았습니다|수 없습니다|실패/;

/** 몇 ms 보일까. 짧은 안내는 6초, 길면 읽을 수 있게 더 오래. 사람이 닫을 때까지 남길 안내는 null */
export function noticeMs(text: string): number | null {
  return MORE.test(text) ? null : Math.max(6000, 3000 + text.length * 120);
}
