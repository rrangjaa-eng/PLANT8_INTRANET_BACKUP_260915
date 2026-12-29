/** 실행가 표에서 항목을 끌어 놓는 자리 셈. 화면(components/LineOrder)과 떼어 두어 시험이 바로 부른다 */

/** 놓을 자리. by·beside: 서버(moveLine)에 보내는 「이 항목의 바로 위(-1)·아래(1)」. to: 놓이면 몇 번째인가(1부터) */
export type Drop = { by: -1 | 1; beside: number; to: number };

/**
 * rows: 보이는 차례의 항목 번호와 줄의 위·아래 좌표. from: 끄는 항목의 차례(0부터). y: 포인터의 세로 좌표.
 * 줄의 가운데를 넘어야 그 줄을 지난 것으로 본다. 제자리면 null.
 */
export function dropAt(rows: { num: number; top: number; bottom: number }[], from: number, y: number): Drop | null {
  const k = rows.filter((r) => (r.top + r.bottom) / 2 < y).length;
  if (from < 0 || k === from || k === from + 1) return null;
  return k < from ? { by: -1, beside: rows[k].num, to: k + 1 } : { by: 1, beside: rows[k - 1].num, to: k };
}

/**
 * 끄는 손이 굴림을 부르는 위·아래 끝. 표 틀이 굴러가면 틀의 보이는 범위, 창이 굴러가면 창의 끝이다.
 * 창이 굴러가는데 표의 끝을 쓰면, 짧은 표의 마지막 항목을 잡기만 해도 표가 달아나며 쪽 끝까지 굴러간다
 */
export const scrollEnds = (inner: boolean, view: { lo: number; hi: number }, win: number): [number, number] => (inner ? [view.lo, view.hi] : [0, win]);

/** 화면 위·아래 가장자리(edge px)에 다가간 만큼 한 번에 굴릴 거리. 가장자리 밖이면 가장 빠르다 */
export function edgeScroll(y: number, top: number, bottom: number, edge = 70, max = 18): number {
  const part = (d: number) => Math.ceil(Math.min(1, d / edge) * max);
  if (y < top + edge) return -part(top + edge - y);
  if (y > bottom - edge) return part(y - bottom + edge);
  return 0;
}
