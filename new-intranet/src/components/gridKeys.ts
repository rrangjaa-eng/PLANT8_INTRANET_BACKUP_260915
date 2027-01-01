/**
 * 견적 항목을 입력하는 표(tbody 의 data-grid)에서 위·아래 항목으로 옮기기. 견적서와 실행가 화면이 함께 쓴다.
 * 칸은 td 의 data-l(「단가」)로, 줄은 화면에 보이는 차례로 찾는다.
 */
export const cellOf = (e: EventTarget | null) => (e instanceof Element ? e.closest<HTMLTableCellElement>("tbody[data-grid] td[data-l]") : null);
/** 화면에 보이는 항목 줄 */
export const rowsOf = (td: Element) => [...td.closest("tbody")!.rows].filter((tr) => !tr.hidden && !!tr.querySelector("td[data-l]"));
/** 그 줄의 같은 칸에 있는 적는 칸 */
const fieldAt = (tr: Element, l: string) =>
  tr.closest("[inert]") ? null : [...tr.querySelectorAll<HTMLInputElement>(`td[data-l="${l}"] input:not([type=hidden], [type=checkbox])`)].find((x) => !x.disabled && !x.readOnly) ?? null;

/**
 * ↑·↓: 같은 칸의 위·아래 항목으로 간다(숫자·업체명·비고 칸). 실행가는 세로로 채우는데 다음 줄까지 Tab 을 16번 눌러야 했다.
 * 업체 목록이 떠 있는 동안은 목록의 것이고, 분류 칸은 늘 목록을 편다. Alt+↑·↓ 는 항목의 순서를 바꾼다(줄의 ▲▼ 는 Tab 차례에서 뺐다).
 * 펼침 목록(DropList)은 닫힌 칸에서 ↓ 를 받으면 목록을 편다: 그보다 먼저 받아야 한다(InputGuard 가 단다).
 */
export function gridKey(e: KeyboardEvent) {
  const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
  if (!d || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof HTMLInputElement)) return;
  const el = e.target, td = cellOf(el), l = td?.dataset.l ?? "";
  if (!td || l === "대분류" || l === "소분류" || el.type === "checkbox" || el.getAttribute("aria-expanded") === "true") return;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.altKey) {
    const btn = td.parentElement!.querySelectorAll<HTMLButtonElement>(".line-move > button")[d < 0 ? 0 : 1];
    if (!btn) return;
    stop();
    return btn.click();
  }
  stop();
  const rows = rowsOf(td);
  for (let i = rows.indexOf(td.parentElement as HTMLTableRowElement) + d; rows[i]; i += d) {
    const to = fieldAt(rows[i], l);
    if (!to) continue;
    to.focus();
    return to.select();
  }
}
