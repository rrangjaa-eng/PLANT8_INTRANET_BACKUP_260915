"use client";
import { useEffect } from "react";
import { PHONE_QUERY } from "@/lib/breakpoints";
import { dropMark, dropMatches } from "@/lib/dropMatch";
import { dropTakes, holdKeys, putChosen } from "./dropState";
import { listen } from "./formDom";

/**
 * 펼침 목록 한 곳(사용자 요청 12-29: 브라우저 기본 목록이 예쁘지 않고, 입력하면 일치하는 항목이 추천되어야 한다).
 * 화면마다 부품을 바꾸지 않고, 모든 select 와 추천 목록 칸(<input data-list="목록 id">)의 펼침 모양만 여기서 그린다.
 * 값·이름·필수 검사·입력 보관은 원래 칸이 그대로 맡는다.
 *  - select: 누르거나 스페이스·Alt+방향키로 편다. 항목이 많으면(SEARCH_FROM) 맨 위에 검색 칸을 둔다. 휴대폰과 손가락으로 누를 때는 기기의 선택 창을 쓴다.
 *  - 추천 칸: 입력하는 대로 datalist 의 항목을 추린다. list 속성을 쓰면 브라우저 목록이 겹쳐 뜨므로 data-list 로 가리킨다. 목록에 없는 이름도 그대로 입력할 수 있다.
 * 표·작은 창 안에서도 잘리지 않게 맨 위 층(popover)에 띄운다. 작은 창(dialog) 밖은 누를 수 없으므로 목록을 그 창 안에 붙인다.
 */
const SEARCH_FROM = 8;
type Field = HTMLSelectElement | HTMLInputElement;
type Item = { value: string; label: string; off: boolean };

const fieldOf = (t: EventTarget | null): Field | null =>
  t instanceof HTMLSelectElement ? (t.multiple || t.size > 1 ? null : t) : t instanceof HTMLInputElement && t.dataset.list ? t : null;

function itemsOf(el: Field): Item[] {
  const opts = el instanceof HTMLSelectElement ? el.options : (document.getElementById(el.dataset.list!) as HTMLDataListElement | null)?.options;
  return [...(opts ?? [])].filter((o) => !o.hidden).map((o) => ({ value: o.value, label: o.label || o.value, off: o.disabled }));
}

function start() {
  const box = document.createElement("div");
  box.className = "drop noprint";
  box.popover = "manual";
  const inner = box.appendChild(document.createElement("div"));
  const find = inner.appendChild(document.createElement("input"));
  find.type = "search";
  find.placeholder = "검색";
  find.setAttribute("aria-label", "목록에서 검색");
  find.setAttribute("role", "combobox");
  find.setAttribute("aria-controls", "drop-list");
  find.setAttribute("aria-expanded", "true");
  find.autocomplete = "off";
  const list = inner.appendChild(document.createElement("ul"));
  list.id = "drop-list";
  list.setAttribute("role", "listbox");
  const none = inner.appendChild(document.createElement("p"));
  none.textContent = "일치하는 항목이 없습니다.";

  let el: Field | null = null;
  let items: Item[] = [];
  let shown: number[] = [];
  let at = -1; // shown 안의 자리. -1 이면 짚은 것 없음
  let word = "";
  let watch: MutationObserver | null = null;
  let choosing = false;

  const searching = () => el instanceof HTMLSelectElement && !find.hidden;
  const keeper = () => (searching() ? find : el);

  const mark = (n: number, scroll = true) => {
    at = n;
    [...list.children].forEach((li, i) => li.classList.toggle("at", i === n));
    const li = list.children[n];
    if (li && scroll) li.scrollIntoView({ block: "nearest" });
    if (li) keeper()?.setAttribute("aria-activedescendant", li.id);
    else keeper()?.removeAttribute("aria-activedescendant");
  };

  const place = () => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!el.isConnected || (!r.width && !r.height) || r.bottom < 0 || r.top > innerHeight) return close();
    // 휴대폰 자판이 올라오면 그 위까지만 쓴다(아이폰은 innerHeight 가 줄지 않는다)
    const vv = window.visualViewport, end = vv ? Math.min(innerHeight, vv.offsetTop + vv.height) : innerHeight;
    const gap = 3, edge = 8, below = end - r.bottom - gap - edge, above = r.top - gap - edge;
    const up = below < Math.min(box.scrollHeight, 220) && above > below;
    const max = Math.min(320, up ? above : below);
    inner.style.maxHeight = `${Math.floor(max / zoomOf(el))}px`;
    box.style.minWidth = `${Math.round(r.width)}px`;
    box.style.left = `${Math.round(Math.max(edge, Math.min(r.left, innerWidth - box.offsetWidth - edge)))}px`;
    box.style.top = up ? "auto" : `${Math.round(r.bottom + gap)}px`;
    box.style.bottom = up ? `${Math.round(innerHeight - r.top + gap)}px` : "auto";
  };

  const draw = () => {
    if (!el) return;
    items = itemsOf(el);
    shown = dropMatches(items.map((i) => i.label), word);
    // 「전체」·「선택」처럼 값이 없는 첫 항목은 검색한 결과에 넣지 않는다
    if (word.trim()) shown = shown.filter((i) => items[i].value !== "");
    const now = el.value;
    list.replaceChildren(...shown.map((i, n) => {
      const { label, value, off } = items[i], li = document.createElement("li");
      li.id = `drop-${n}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(value === now && (value !== "" || el instanceof HTMLSelectElement)));
      if (off) li.setAttribute("aria-disabled", "true");
      if (value === "") li.classList.add("blank");
      const m = dropMark(label, word);
      if (m) {
        const b = document.createElement("b");
        b.textContent = label.slice(...m);
        li.append(label.slice(0, m[0]), b, label.slice(m[1]));
      } else li.textContent = label || "\u00a0";
      return li;
    }));
    none.hidden = shown.length > 0;
    // 추천 칸은 맞는 이름이 없거나 이미 그 이름뿐이면 띄우지 않는다: 목록에 없는 이름도 그대로 저장된다
    const empty = el instanceof HTMLInputElement && shown.every((i) => items[i].value === now);
    if (box.matches(":popover-open") === empty) box.togglePopover(!empty);
    el.setAttribute("aria-expanded", String(!empty));
    const first = shown.findIndex((i) => !items[i].off);
    mark(!(el instanceof HTMLSelectElement) ? -1 : word.trim() ? first : Math.max(first, shown.findIndex((i) => items[i].value === now)));
    place();
  };

  function close(back = false) {
    if (!el) return;
    const was = el;
    el = null;
    watch?.disconnect();
    watch = null;
    holdKeys(null);
    was.removeAttribute("aria-expanded");
    was.removeAttribute("aria-activedescendant");
    was.removeAttribute("aria-controls");
    if (box.matches(":popover-open")) box.hidePopover();
    if (back && was.isConnected) was.focus({ preventScroll: true });
  }

  const open = (to: Field, typed = "") => {
    if (el === to) return;
    close();
    if (to.disabled || (to instanceof HTMLInputElement && to.readOnly)) return;
    el = to;
    word = typed;
    const long = to instanceof HTMLSelectElement && itemsOf(to).length >= SEARCH_FROM;
    find.hidden = !long;
    find.value = "";
    (to.closest("dialog") ?? document.body).append(box);
    inner.style.setProperty("zoom", String(zoomOf(to)));
    to.setAttribute("aria-controls", "drop-list");
    // 짚은 것이 있을 때의 Enter 와 Esc 만 목록이 받는다
    holdKeys((key) => key === "Escape" ? box.matches(":popover-open") : key === "Enter" && (at >= 0 || searching()));
    draw();
    if (long) find.focus({ preventScroll: true });
    if (to instanceof HTMLInputElement) {
      const src = document.getElementById(to.dataset.list!);
      watch = new MutationObserver(draw); // 업체명은 입력할 때마다 서버가 목록을 새로 보낸다
      if (src) watch.observe(src, { childList: true, subtree: true, attributes: true });
    }
  };

  const choose = (n: number) => {
    const it = items[shown[n]], to = el;
    if (!to || !it || it.off) return;
    close(true);
    if (to.value === it.value) return;
    choosing = true;
    putChosen(to, it.value);
    choosing = false;
  };

  const step = (d: number) => {
    const n = shown.length;
    if (!n) return;
    let i = at < 0 && d < 0 ? 0 : at;
    for (let k = 0; k < n; k++) {
      i = (i + d + n) % n;
      if (!items[shown[i]].off) return mark(i);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (!el) {
      const f = fieldOf(e.target);
      if (!f || matchMedia(PHONE_QUERY).matches) return;
      const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
      if (f instanceof HTMLSelectElement ? e.key === " " || e.key === "F4" || (arrow && e.altKey) : e.key === "ArrowDown") {
        open(f);
        if (el) stop();
      }
      return;
    }
    if (e.target !== el && e.target !== find) return;
    if (e.key === "Escape") { if (dropTakes(e)) { stop(); close(true); } return; }
    if (e.key === "Tab") return close(searching()); // 원래 칸으로 돌려놓아야 Tab 이 그 다음 칸으로 간다
    if (!box.matches(":popover-open")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { stop(); return e.altKey ? close(true) : step(e.key === "ArrowDown" ? 1 : -1); }
    if (e.key === "Enter") { if (dropTakes(e)) { stop(); choose(at); } return; }
    if (!(el instanceof HTMLSelectElement) || searching()) return;
    if (e.key === "Home" || e.key === "End") { stop(); at = -1; return step(e.key === "Home" ? 1 : -1); }
    if (e.key === " ") { stop(); return choose(at); }
    if (e.key.length === 1) {
      // 검색 칸이 없는 짧은 목록: 그 글자로 시작하는 다음 항목으로
      stop();
      const c = e.key.toLowerCase(), n = shown.length;
      for (let k = 1; k <= n; k++) {
        const i = (at + k) % n, it = items[shown[i]];
        if (!it.off && it.label.trim().toLowerCase().startsWith(c)) return mark(i);
      }
    }
  };

  let touch = false;
  const off = listen([
    [window, "pointerdown", (e: PointerEvent) => {
      touch = e.pointerType === "touch";
      if (el && e.target instanceof Node && e.target !== el && !box.contains(e.target)) close();
    }, true],
    [window, "mousedown", (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (e.target instanceof Node && box.contains(e.target)) {
        if (e.target !== find) e.preventDefault(); // 초점을 원래 칸에 둔다
        return;
      }
      const f = fieldOf(e.target);
      if (!(f instanceof HTMLSelectElement) || f.disabled || touch || matchMedia(PHONE_QUERY).matches) return;
      e.preventDefault(); // 브라우저 목록을 띄우지 않는다
      if (el === f) return close(true);
      f.focus({ preventScroll: true });
      open(f);
    }, true],
    [window, "click", (e: MouseEvent) => {
      const f = fieldOf(e.target);
      if (f instanceof HTMLInputElement && document.activeElement === f) open(f);
    }],
    [box, "click", (e: MouseEvent) => {
      e.stopPropagation();
      const li = (e.target as Element).closest("li");
      if (li) choose([...list.children].indexOf(li));
    }],
    [box, "mousemove", (e: MouseEvent) => {
      const n = [...list.children].indexOf((e.target as Element).closest("li")!);
      if (n >= 0 && n !== at) mark(n, false);
    }],
    [window, "keydown", onKey, true],
    [window, "input", (e: Event) => {
      if (e.target === find) {
        e.stopImmediatePropagation(); // 저장하는 칸이 아니다
        word = find.value;
        return draw();
      }
      const f = fieldOf(e.target);
      if (choosing || !(f instanceof HTMLInputElement) || document.activeElement !== f) return;
      if (el !== f) return open(f, f.value);
      word = f.value;
      draw();
    }, true],
    [window, "focusin", (e: FocusEvent) => { if (el && e.target !== el && e.target !== find) close(); }, true],
    [window, "blur", () => close()],
    [window, "scroll", (e: Event) => { if (el && !(e.target instanceof Node && box.contains(e.target))) place(); }, true],
    [window, "resize", () => place()],
    [window.visualViewport, "resize", () => place()],
  ]);
  return () => { close(); off(); box.remove(); };
}

/** 「크게 보기」의 배율. 목록은 화면 상자 밖에 붙으므로 배율을 따로 맞춘다 */
const zoomOf = (el: Element) => Number(getComputedStyle(el.closest(".shell[data-big]") ?? document.body).getPropertyValue("--big")) || 1;

export function DropList() {
  // 맨 위 층(popover)을 모르는 옛 브라우저에서는 select 가 브라우저 목록 그대로 뜬다
  useEffect(() => ("popover" in HTMLElement.prototype ? start() : undefined), []);
  return null;
}
