/**
 * 견적 항목을 입력하는 표(tbody 의 data-grid)의 여러 칸 붙여 넣기. 견적서와 실행가 화면이 함께 쓴다.
 * 무엇을 어느 칸에 넣는지는 lib/pasteCells 가 정하고, 여기서는 화면의 줄을 찾아 건넨다.
 */
import { cellOf, rowsOf } from "./gridKeys";
import type { Vals } from "@/lib/lineMerge";
import { ENTRY_COLS, fillRow, QUOTE_ENTRY, readCells, type C1, type C2, type EntryCol } from "@/lib/pasteCells";

type Row = { v: Vals; set: (fn: (o: Vals) => Vals) => void };
const live = new WeakMap<Element, Row>();
/** 줄의 칸(EntryCells)이 지금 값과 바꾸는 함수를 알린다 */
export const gridRow = (tr: Element | null | undefined, row: Row) => { if (tr) live.set(tr, row); };

/**
 * 엑셀 여러 칸 붙여 넣기. 누른 칸부터 오른쪽·아래로 채우고, 모자라는 줄은 more 로 더한다(더한 줄 수를 돌려준다).
 * 칸 하나짜리 글이면 손대지 않고 null(브라우저가 그 칸에 붙인다). 넣지 못한 것이 있으면 그 까닭을, 모두 넣었으면 빈 글을 준다.
 */
export function gridPaste(e: React.ClipboardEvent, c1: C1[], c2: C2[], blank: Vals, more: (rows: Vals[]) => number): string | null {
  const td = cellOf(e.target), from = td?.dataset.l as EntryCol, tr = td?.parentElement;
  if (!td || !tr || !live.has(tr) || e.defaultPrevented) return null;
  const cells = readCells(e.clipboardData.getData("text/plain"));
  const cols: readonly EntryCol[] = tr.querySelector('td[data-l="실행가"]') ? ENTRY_COLS : QUOTE_ENTRY;
  if (!cells || !cols.includes(from)) return null;
  e.preventDefault();
  const rows = rowsOf(td), at = rows.indexOf(tr as HTMLTableRowElement);
  let off = 0, shut = 0;
  const fill = (was: Vals, x: string[]) => {
    const r = fillRow(was, x, cols, from, c1, c2);
    if (r.off) off++;
    return r.v;
  };
  const extra: Vals[] = [];
  cells.forEach((x, i) => {
    const to = rows[at + i], row = to && !to.closest("[inert]") ? live.get(to) : undefined;
    if (!to) extra.push(fill(blank, x));
    else if (!row) shut++;
    else { const v = fill(row.v, x); row.set(() => v); }
  });
  const left = extra.length ? extra.length - more(extra) : 0;
  const wide = cells.some((x) => x.slice(cols.length - cols.indexOf(from)).some(Boolean));
  return [
    shut ? `수정할 수 없는 항목 ${shut}건에는 입력하지 않았습니다.` : "",
    left ? `한 번에 추가할 수 있는 항목을 넘은 ${left}건은 추가하지 않았습니다. 등록한 뒤 나머지를 다시 붙여넣기 해 주세요.` : "",
    off ? `${off}건은 복사한 견적가·매출이익이 계산한 금액과 다릅니다. 단가·수량·일수를 확인해 주세요.` : "",
    wide ? "표의 칸보다 많은 내용은 입력하지 않았습니다." : "",
  ].filter(Boolean).join(" ");
}
