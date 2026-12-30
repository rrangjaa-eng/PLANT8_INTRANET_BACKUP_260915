"use client";
import { useEffect } from "react";
import { dropMark, dropMatches } from "@/lib/dropMatch";
import { pageZoom } from "@/lib/pageZoom";
import { dropTakes, holdKeys, putChosen } from "./dropState";
import { listen } from "./formDom";

/**
 * 펼침 목록 한 곳(사용자 요청 12-29: 브라우저 기본 목록이 예쁘지 않고, 입력하면 일치하는 항목이 추천되어야 한다).
 * 화면마다 부품을 바꾸지 않고, 모든 select 와 추천 목록 칸(<input data-list="목록 id">)의 펼침 모양만 여기서 그린다.
 * 값·이름·필수 검사·입력 보관은 원래 칸이 그대로 맡는다.
 *  - select: 누르거나 스페이스·방향키로 편다. 항목이 SEARCH_FROM 개 이상이면 맨 위 검색 칸에 입력하는 대로 추리고, 그보다 짧으면 검색 칸이 없다. 모든 화면과 휴대폰이 같은 규칙이다(사용자 지시 12-30). 닫힌 칸에서 바로 글자를 입력해도 펴진다.
 *    손가락으로 누르면 화면 자판이 목록을 가리지 않게 검색 칸에 초점을 두지 않는다. 검색 칸을 누르면 자판이 뜬다.
 *  - 추천 칸: 입력하는 대로 datalist 의 항목을 추린다. list 속성을 쓰면 브라우저 목록이 겹쳐 뜨므로 data-list 로 가리킨다. 목록에 없는 이름도 그대로 입력할 수 있다.
 * 표·작은 창 안에서도 잘리지 않게 맨 위 층(popover)에 띄운다. 작은 창(dialog) 밖은 누를 수 없으므로 목록을 그 창 안에 붙인다.
 */
const SEARCH_FROM = 8;
type Field = HTMLSelectElement | HTMLInputElement;
type Item = { value: string; label: string; off: boolean };

const fieldOf = (t: EventTarget | null): Field | null =>
  t instanceof HTMLSelectElement ? (t.multiple || t.size > 1 ? null : t) : t instanceof HTMLInputElement && t.dataset.list ? t : null;

/** 칸에 직접 건 disabled 뿐 아니라 잠긴 양식(<fieldset disabled>) 안의 칸도 */
const locked = (el: Field) => el.matches(":disabled");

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
  // 떠 있는 동안 칸이 옮겨지거나 없어졌는지 본다(목록 자신이 바뀐 것은 뺀다)
  const moved = new MutationObserver((rs) => { if (rs.some((r) => !box.contains(r.target))) place(); });
  const sized = new ResizeObserver(() => place());
  let rows = new Map<string, HTMLLIElement>(); // 같은 항목은 같은 li 를 다시 쓴다: 누르는 사이 서버 답이 와도 누른 것이 유지된다
  let typed = "", typedAt = 0; // 검색 칸이 없는 목록에서 이어 친 글자
  let choosing = false;
  let touch = false;
  let composing = false;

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
    if (!el.isConnected || (!r.width && !r.height)) return close();
    if ((r.bottom < 0 || r.top > innerHeight) && document.activeElement !== find) return close();
    // 휴대폰 자판이 올라오면 그 위까지만 쓴다(아이폰은 innerHeight 가 줄지 않는다)
    const vv = window.visualViewport, end = vv ? Math.min(innerHeight, vv.offsetTop + vv.height) : innerHeight;
    const gap = 3, edge = 8, low = Math.max(0, Math.min(r.bottom, end)), high = Math.max(0, Math.min(r.top, end)); // 자판에 가린 칸은 자판 바로 위에 선 것으로 본다
    const z = pageZoom(), o = around(el);
    inner.style.setProperty("zoom", String(z / o)); // 연 채로 창 폭을 바꾸면 배율도 바뀐다
    const full = box.offsetHeight * o + (list.scrollHeight - list.clientHeight) * z; // 높이 제한을 풀고 재면 내려 둔 목록이 맨 위로 돌아간다
    const below = end - low - gap - edge, above = high - gap - edge;
    const up = below < Math.min(full, 220) && above > below;
    const max = Math.min(320, up ? above : below);
    // 자판이 올라오거나 창이 낮아져 목록이 줄 때, 보이던 짚은 항목이 가려지지 않게 한다. 사람이 내려 둔 자리는 건드리지 않는다
    const li = list.children[at], a = li?.getBoundingClientRect(), b = list.getBoundingClientRect(), seen = a && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    inner.style.maxHeight = `${Math.floor(max / z)}px`;
    if (seen) li.scrollIntoView({ block: "nearest" });
    // 재는 것은 화면 좌표, 적는 것은 목록이 놓인 곳의 배율(o)로 나눈 값
    box.style.minWidth = `${Math.round(r.width / o)}px`;
    // 넓은 칸의 목록은 칸보다 넓히지 않는다(긴 이름은 줄을 바꾼다). 좁은 칸만 이름이 읽히게 넓힌다
    box.style.maxWidth = r.width >= 300 ? `${Math.round(r.width / o)}px` : "";
    box.style.left = `${Math.round(Math.max(edge, Math.min(r.left, innerWidth - box.offsetWidth * o - edge)) / o)}px`;
    box.style.top = up ? "auto" : `${Math.round((low + gap) / o)}px`;
    box.style.bottom = up ? `${Math.round((innerHeight - high + gap) / o)}px` : "auto";
  };

  /** keep: 목록만 새로 온 것이라 짚어 둔 항목을 그대로 둔다(글자를 새로 입력한 것이 아니다) */
  const draw = (keep = false) => {
    if (!el) return;
    const was = keep && at >= 0 ? items[shown[at]]?.value : undefined, top = list.scrollTop;
    items = itemsOf(el);
    shown = dropMatches(items.map((i) => i.label), word);
    // 「전체」·「선택」처럼 값이 없는 첫 항목은 검색한 결과에 넣지 않는다
    if (word.trim()) shown = shown.filter((i) => items[i].value !== "");
    const now = el.value;
    const next = new Map<string, HTMLLIElement>();
    list.replaceChildren(...shown.map((i, n) => {
      const { label, value, off } = items[i];
      let key = `${value}\n${label}`;
      while (next.has(key)) key += "\n";
      const li = rows.get(key) ?? document.createElement("li");
      next.set(key, li);
      li.id = `drop-${n}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(value === now && (value !== "" || el instanceof HTMLSelectElement)));
      li.toggleAttribute("data-off", off);
      li.setAttribute("aria-disabled", String(off));
      li.classList.toggle("blank", value === "");
      const m = dropMark(label, word);
      if (m) {
        const b = document.createElement("b");
        b.textContent = label.slice(...m);
        li.replaceChildren(label.slice(0, m[0]), b, label.slice(m[1]));
      } else li.textContent = label || "\u00a0";
      return li;
    }));
    rows = next;
    none.hidden = shown.length > 0;
    // 추천 칸은 맞는 이름이 없거나 이미 그 이름뿐이면 띄우지 않는다: 목록에 없는 이름도 그대로 저장된다
    const empty = el instanceof HTMLInputElement && shown.every((i) => items[i].value === now);
    if (box.matches(":popover-open") === empty) box.togglePopover(!empty);
    el.setAttribute("aria-expanded", String(!empty));
    const first = shown.findIndex((i) => !items[i].off);
    const stay = was === undefined ? -1 : shown.findIndex((i) => items[i].value === was);
    // 지금 값이 막히거나 숨긴 「선택」이면 아무것도 짚지 않는다: 짚어 두면 펴기만 하고 Tab 을 눌러도 첫 항목이 들어간다
    const cur = shown.findIndex((i) => items[i].value === now);
    if (stay >= 0) mark(stay, false);
    else mark(!(el instanceof HTMLSelectElement) ? -1 : word.trim() ? first : cur < 0 || items[shown[cur]].off ? -1 : cur, false);
    place();
    if (stay >= 0) list.scrollTop = top;
    else if (at >= 0) list.children[at].scrollIntoView({ block: "nearest" });
    else list.scrollTop = 0;
  };

  function close(back = false) {
    if (!el) return;
    const was = el;
    el = null;
    watch?.disconnect();
    watch = null;
    moved.disconnect();
    sized.disconnect();
    rows = new Map();
    holdKeys(null);
    if (was instanceof HTMLInputElement) was.setAttribute("aria-expanded", "false");
    else was.removeAttribute("aria-expanded");
    was.removeAttribute("aria-activedescendant");
    was.removeAttribute("aria-controls");
    if (box.matches(":popover-open")) box.hidePopover();
    // 손가락으로 쓸 때 select 에 초점을 돌려놓으면 기기의 선택 창이 뜰 수 있다
    if (back && was.isConnected && !(touch && was instanceof HTMLSelectElement)) was.focus({ preventScroll: true });
  }

  const open = (to: Field, first = "") => {
    if (el === to) return;
    close();
    if (locked(to) || (to instanceof HTMLInputElement && to.readOnly)) return;
    el = to;
    word = first;
    typed = "";
    find.hidden = !(to instanceof HTMLSelectElement && itemsOf(to).length >= SEARCH_FROM);
    find.value = "";
    (to.closest("dialog") ?? document.body).append(box);
    to.setAttribute("aria-controls", "drop-list");
    // Esc 와 Enter 는 목록이 받는다. 추천 칸의 Enter 는 짚은 것이 있을 때만(없으면 전처럼 저장·검색)
    holdKeys((key) => key === "Escape" ? box.matches(":popover-open") : key === "Enter" && (at >= 0 || to instanceof HTMLSelectElement));
    draw();
    if (searching() && !touch) find.focus({ preventScroll: true });
    // 업체명은 입력할 때마다 서버가 목록을 새로 보내고, select 도 떠 있는 동안 항목이 바뀔 수 있다
    const src = to instanceof HTMLSelectElement ? to : document.getElementById(to.dataset.list!);
    watch = new MutationObserver(() => draw(true));
    if (src) watch.observe(src, { childList: true, subtree: true, characterData: true, attributes: src !== to });
    moved.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
    sized.observe(document.body);
    sized.observe(to);
  };

  const choose = (n: number) => {
    const it = items[shown[n]], to = el;
    if (!to || !it || it.off) return;
    close(true);
    if (!to.isConnected || locked(to) || (to instanceof HTMLSelectElement && ![...to.options].some((o) => o.value === it.value))) return; // 그사이 없어진 칸·항목
    // 한글은 마지막 글자가 조합 중일 때 누르는 일이 많다. 조합을 먼저 끝내야 선택한 이름 뒤에 그 글자가 덧붙지 않는다
    if (composing) { to.blur(); to.focus({ preventScroll: true }); }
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

  /** 검색 칸이 없는 짧은 목록에서 글자로 찾기: 이어 친 글자는 모으고(「2025」), 같은 글자만 되풀이하면 그 글자로 시작하는 다음 항목으로 간다 */
  const pick = (e: KeyboardEvent) => {
    e.preventDefault(); // 막지 않으면 브라우저가 값을 말없이 바꾼다
    if (e.key.length !== 1) return;
    const now = Date.now();
    typed = (now - typedAt < 1000 ? typed : "") + e.key.toLowerCase();
    typedAt = now;
    const hit = (w: string, from: number) => {
      for (let k = 0; k < shown.length; k++) {
        const i = (from + k) % shown.length, it = items[shown[i]];
        if (!it.off && it.label.trim().toLowerCase().startsWith(w)) return i;
      }
      return -1;
    };
    let i = hit(typed, Math.max(at, 0) + (typed.length === 1 ? 1 : 0));
    if (i < 0 && [...typed].every((c) => c === typed[0])) i = hit(typed[0], at + 1);
    if (i >= 0) mark(i);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (!el) {
      const f = fieldOf(e.target);
      if (!f) return;
      touch = false;
      if (f instanceof HTMLInputElement ? e.key === "ArrowDown" : [" ", "F4", "ArrowDown", "ArrowUp"].includes(e.key)) {
        open(f);
        if (el) stop();
      } else if (f instanceof HTMLSelectElement && !e.altKey && (e.key.length === 1 || e.key === "Process")) {
        open(f); // 검색 칸이 있으면 초점이 옮겨져 이 글자부터 검색 칸에 입력된다(한글은 Process 로 온다)
        if (el && !searching()) pick(e);
      }
      return;
    }
    if (e.target !== el && e.target !== find) return;
    if (e.key === "Escape") { if (dropTakes(e)) { stop(); close(true); } return; }
    // Tab: select 는 브라우저 목록처럼 짚은 항목으로 정하고 다음 칸으로 간다. 추천 칸은 입력한 글자를 그대로 둔다. 초점은 원래 칸에 돌려놓아야 그 다음 칸으로 간다
    if (e.key === "Tab") return el instanceof HTMLSelectElement && at >= 0 ? choose(at) : close(searching());
    if (!box.matches(":popover-open")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { stop(); return e.altKey ? close(true) : step(e.key === "ArrowDown" ? 1 : -1); }
    if (e.key === "Enter") { if (dropTakes(e)) { stop(); choose(at); } return; }
    if (!(el instanceof HTMLSelectElement) || searching()) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { stop(); return step(e.key === "ArrowRight" ? 1 : -1); }
    const head = e.key === "Home" || e.key === "PageUp";
    if (head || e.key === "End" || e.key === "PageDown") { stop(); at = head ? -1 : 0; return step(head ? 1 : -1); }
    if (e.key === " " && !(typed && Date.now() - typedAt < 1000)) { stop(); return choose(at); }
    if (e.key.length === 1) pick(e);
  };

  let from: { el: HTMLSelectElement; x: number; y: number } | null = null; // 손가락이 닿은 고르는 칸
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
      if (!(f instanceof HTMLSelectElement) || locked(f) || touch) return;
      e.preventDefault(); // 브라우저 목록을 띄우지 않는다
      if (el === f) return close(true);
      f.focus({ preventScroll: true });
      open(f);
    }, true],
    // 손가락: 화면을 미는 것이 아니라 누른 것일 때만 편다. touchend 를 막아야 기기의 선택 창이 뜨지 않는다
    [window, "touchstart", (e: TouchEvent) => {
      const f = fieldOf(e.target), t = e.touches[0];
      from = f instanceof HTMLSelectElement && !locked(f) && e.touches.length === 1 ? { el: f, x: t.clientX, y: t.clientY } : null;
    }, { capture: true, passive: true }],
    [window, "touchend", (e: TouchEvent) => {
      const s = from, t = e.changedTouches[0];
      from = null;
      if (!s || !e.cancelable || Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10) return;
      e.preventDefault();
      touch = true;
      if (el === s.el) close();
      else open(s.el);
    }, { capture: true, passive: false }],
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
      if (!(el instanceof HTMLSelectElement)) return; // 추천 칸은 마우스가 스친 항목이 Enter 로 들어가지 않게 짚지 않는다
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
    [window, "focusin", (e: FocusEvent) => {
      const f = fieldOf(e.target);
      if (f instanceof HTMLInputElement) {
        // 화면 읽기에 목록이 있는 칸임을 알리고, 브라우저가 예전에 입력한 값을 겹쳐 띄우지 않게 한다
        f.setAttribute("role", "combobox");
        f.setAttribute("aria-autocomplete", "list");
        f.setAttribute("aria-expanded", String(el === f));
        f.autocomplete = "off";
      }
      if (el && e.target !== el && e.target !== find) close();
    }, true],
    [window, "compositionstart", () => { composing = true; }, true],
    [window, "compositionend", () => { composing = false; }, true],
    [window, "blur", () => close(document.activeElement === find)],
    [window, "scroll", (e: Event) => { if (el && !(e.target instanceof Node && box.contains(e.target))) place(); }, true],
    [window, "resize", () => place()],
    [window.visualViewport, "resize", () => place()],
  ]);
  return () => { close(); off(); box.remove(); };
}

/** 목록이 놓인 곳에 이미 걸린 배율: 작은 창(dialog)은 배율이 걸려 있고, 몸(body) 바로 아래는 걸려 있지 않다 */
const around = (el: Element) => (el.closest("dialog") ? pageZoom() : 1);

export function DropList() {
  // 맨 위 층(popover)을 모르는 옛 브라우저에서는 select 가 브라우저 목록 그대로 뜬다
  useEffect(() => ("popover" in HTMLElement.prototype ? start() : undefined), []);
  return null;
}
