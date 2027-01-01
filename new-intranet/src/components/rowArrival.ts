/**
 * 주소 끝의 #자리로 가리킨 항목 줄로 옮겨 가기(HashRow). 줄이 아직 없거나 숨어 있으면(새 내용을 받는 중, 검색 조건에 맞지 않는 줄) 기억해 두었다가 줄이 생기면 옮긴다.
 * 주소를 다시 읽지 않고 기억한다: 화면을 새로 받으면 Next 가 주소를 #자리 없는 것으로 되돌린다.
 */
function rowAt(hash: string): HTMLElement | null {
  const row = document.getElementById(decodeURIComponent(hash.slice(1)));
  return row?.tagName === "TR" && !row.hidden ? row : null;
}

let waiting = "";

/** hash 의 줄로 옮긴다. 없으면 기다린다 */
export function goRow(hash: string) {
  waiting = hash;
  arrive(false);
}
/** 같은 화면의 자리(#)로 옮긴다. 항목 줄이면 goRow, 아니면 그 자리를 화면 위로 올리고 자판 차례도 거기서 잇는다. 없는 자리면 false */
export function jumpTo(hash: string): boolean {
  const el = document.getElementById(decodeURIComponent(hash.slice(1)));
  if (!el) return false;
  if (el.tagName === "TR") { goRow(hash); return true; }
  el.scrollIntoView();
  const had = el.hasAttribute("tabindex");
  if (!had) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  if (!had) el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
  return true;
}
/** 화면의 줄이 바뀌었다: 기다리던 줄이 생겼으면 옮긴다. 그사이 다른 칸에 적고 있으면 커서와 화면은 두고 줄만 칠한다 */
export const rowsChanged = () => arrive(true);
export const forgetRow = () => { waiting = ""; };

function arrive(late: boolean) {
  if (!late) document.querySelectorAll("tr.arrived").forEach((x) => x.classList.remove("arrived"));
  const row = waiting ? rowAt(waiting) : null;
  if (!row) return;
  waiting = "";
  row.classList.add("arrived");
  if (late && document.activeElement?.matches("input, select, textarea")) return;
  row.scrollIntoView({ block: "center" });
  row.querySelector<HTMLElement>("select.cell, input.cell")?.focus({ preventScroll: true });
}
