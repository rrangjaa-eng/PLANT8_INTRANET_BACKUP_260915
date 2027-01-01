import type { BadAt } from "@/lib/form";
import { isBox, isEl, radios, type El } from "./formDom";

/** 칸 이름을 읽고 칸 아래에 말을 붙이는 일. 겹친 칸(FormKeeper)과 틀린 칸이 함께 쓴다 */

/** 이름표에 바로 적은 글과 이름 덩어리(FieldName)의 글. 칸 옆의 안내 글은 이름이 아니다 */
const words = (el: Element) => Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE || (n as Element).className === "f-name").map((n) => n.textContent).join(" ");
/** 사람이 읽는 칸 이름: 칸을 감싼 이름표뿐 아니라 for 로 이은 이름표(직원·설정 양식)와 표 머리글을 가리키는 것까지 본다(5차 검토 64) */
export const labelOf = (el: El) => {
  const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ");
  const tags = Array.from(el.labels ?? []).map((l) => (words(l).trim() ? words(l) : l.contains(el) ? "" : l.textContent)).join(" ");
  return [by, el.getAttribute("aria-label"), tags, el.title, el.getAttribute("placeholder")].map((t) => (t ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "이름 없는 칸";
};
/**
 * 칸이 가로로 늘어놓은 묶음(flex) 안에 있으면 그 묶음. 칸 바로 뒤에 말을 붙이면 아래가 아니라 옆 칸 사이에 낀다.
 * 줄을 바꾸는 묶음 안에 또 묶음이 있으면(PO 번호마다의 칸과 「번호 추가」) 바깥 것이다
 */
function rowOf(el: Element): Element | null {
  let hit: Element | null = null;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.display === "contents") continue;
    if (!s.display.endsWith("flex") || !s.flexDirection.startsWith("row") || (hit && s.flexWrap === "nowrap")) break;
    hit = p;
  }
  return hit;
}
let notes = 0;
/** 칸 아래에 말을 붙인다. 가로 묶음 안이면 묶음의 마지막 줄에(.under). 날짜 칸은 겹쳐 보이는 글자까지 감싼 상자(.date-in) 뒤에 붙인다: 칸 바로 뒤에 끼우면 글자를 감추는 규칙이 끊겨 두 겹으로 보였다(5차 검토 86) */
export function noteAt(el: El, at: HTMLElement, text: string) {
  const note = document.createElement("small");
  note.className = "clash-note";
  note.id = `clash-note-${++notes}`;
  note.append(text);
  const label = labelOf(el);
  const had = el.getAttribute("aria-label");
  const was = el.getAttribute("aria-describedby");
  // 이름표가 칸을 감싸면 그 안에 붙은 말까지 칸 이름으로 읽힌다: 붙어 있는 동안만 이름을 못 박는다(5차 검토 88)
  if (had === null && el.closest("label")) el.setAttribute("aria-label", label);
  el.setAttribute("aria-describedby", [was, note.id].filter(Boolean).join(" "));
  const box = at.closest(".date-in") ?? at, row = rowOf(box);
  if (row) {
    note.className += " under";
    row.append(note);
  } else box.insertAdjacentElement("afterend", note);
  return {
    note, label,
    remove: () => {
      note.remove();
      if (had === null) el.removeAttribute("aria-label");
      if (was === null) el.removeAttribute("aria-describedby");
      else el.setAttribute("aria-describedby", was);
    },
  };
}

/** 틀렸다고 표시한 칸과 표시를 떼는 함수 */
const bads = new Map<El, () => void>();
/** 틀린 칸 표시를 뗀다: 다시 저장할 때. 그 칸을 고치기 시작하면 그 칸 것은 저절로 떼인다 */
export const clearBad = () => bads.forEach((off) => off());
/**
 * 저장이 거절된 까닭을 그 칸에 붙이고 첫 칸으로 간다. 예전엔 화면 위 한 줄뿐이라, 칸이 많은 양식에서 어느 칸인지 글을 읽고 찾아야 했다.
 * fields: 그 폼(또는 표의 그 줄)의 칸들. at 의 i 는 같은 이름 가운데 몇 번째(form.BadAt). go 가 false 면 표시만 한다(사람이 이미 다른 칸에 적고 있다)
 */
export function markBad(fields: Iterable<Element>, at: BadAt[], go = true) {
  const all = [...fields].filter(isEl);
  const hit = at.flatMap((b) => {
    const named = all.filter((el) => el.name === b.name)[b.i ?? 0];
    // 값을 숨은 칸으로 보내는 부품이면 그 자리에 보이는 칸
    const el = named?.type === "hidden" ? [...(named.closest("label, td, [data-keep-own]")?.querySelectorAll("input, select, textarea") ?? [])].filter(isEl).find((x) => x.type !== "hidden") : named;
    return el ? [{ el, why: b.why }] : [];
  });
  for (const { el, why } of hit) {
    if (bads.has(el)) continue;
    const box = el.type === "radio" ? radios(el).slice(-1)[0] ?? el : el;
    const note = why ? noteAt(el, el.type === "radio" || isBox(el.type) ? box.closest("label") ?? box : el, why) : null;
    note?.note.classList.add("bad-note");
    el.setAttribute("aria-invalid", "true");
    const off = () => {
      for (const t of ["input", "change"]) el.removeEventListener(t, off);
      el.removeAttribute("aria-invalid");
      note?.remove();
      bads.delete(el);
    };
    for (const t of ["input", "change"]) el.addEventListener(t, off);
    bads.set(el, off);
  }
  // 검사한 차례가 아니라 화면에서 가장 앞의 칸
  const first = all.find((el) => hit.some((h) => h.el === el));
  if (!first || !go) return;
  for (let d = first.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  first.focus({ preventScroll: true });
  first.scrollIntoView({ block: "center", behavior: "instant" });
}
