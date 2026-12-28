"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED, SENT } from "./ActionForm";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { EDITED, FORM_SAVED, groupsOf } from "./keepGroup";
import { clashText, mergeMine } from "@/lib/mergeMine";
import { baseAfter, findForm, identOf, ordOf, type FormMark } from "@/lib/keepForm";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 *  4) 한 폼을 보내고 돌아올 때, 같은 화면의 다른 폼에 적던 내용도 지킨다(아래 others).
 *  5) 한 폼이 저장 중이면 같은 화면의 다른 저장 폼은 끝날 때까지 기다린다(아래 sendingOf).
 *
 * 다시 채울 때는 내가 고친 칸만 채운다(사용자 결정 2026-12-28, 동시-12). 칸마다 화면을 열 때의 값(orig)을 함께 적어 두었다가,
 * 돌아온 화면의 지금 값과 견준다(lib/mergeMine). 여러 칸이 한 덩어리인 입력은 그 부품이 덩어리째 합친다(keepGroup). 예전엔 모든 칸을 내 화면 값으로 되돌려, 남이 먼저 고쳐 거절된 저장을
 * 그대로 다시 누르면 남이 고친 칸이 옛 값으로 돌아갔다. 둘이 같은 칸을 고쳤으면 내 값을 채우고 노랗게 칠해 다른 사람 값을 칸 아래에 보인다.
 * 적던 사람(who, 로그인한 직원 번호)도 함께 적어, 공용 PC에서 다른 사람이 로그인하면 채우지 않고 버린다(동시-19).
 */
/** orig: 화면을 열 때(또는 마지막으로 서버가 그려 준) 값. 체크 칸은 체크 여부, 하나만 고르는 칸(라디오)은 고른 값. 모르면 없음(그냥 채운다). open: 겹친 표시가 붙어 있고 아직 정하지 않았다 */
type Field = [name: string, index: number, value: string, checked: boolean | null, orig?: string | boolean, open?: boolean];
type Rec = {
  path: string; fields: Field[]; at: number; viaLogin?: boolean;
  /** 어느 폼이었나 (lib/keepForm) */ mark: FormMark & { ord: number };
  /** 부품이 덩어리째 맡긴 값 (keepGroup) */ groups: { key: string; orig: unknown; mine: unknown; open?: unknown }[];
  /** 적던 사람(로그인한 직원 번호). 로그인 화면처럼 모르는 화면에서는 없음 */ who?: string;
  /** 함께 있던 다른 폼에 적던 내용: 로그인 화면이나 오류 화면을 거쳐 돌아올 때 채운다 */ others?: Rec[];
  /** 저장 중 연결이 끊겨 오류 화면이 떴다: 「다시 시도」로 화면이 돌아오면 채운다 */ retry?: boolean;
  /**
   * 보낼 때의 두 번 눌림 방지 표(Once). 화면을 다시 그리면 표가 새로 생기므로, 다시 채울 때 보낸 표로 되돌린다:
   * 첫 전송이 저장됐는데 응답만 끊긴 것이면 서버가 같은 표를 알아보고 두 번 저장하지 않는다.
   * 첫 전송이 실패했으면 그 표는 저장과 함께 되돌아가 다시 쓸 수 있다(lib/once.ts).
   */
  once?: string;
};

const KEY = "p8keep";
const KEY_LOGIN = "p8keep-login";
const MAX_AGE = 2 * 60 * 60 * 1000;

const load = (k: string): Rec | null => {
  try {
    const r = JSON.parse(sessionStorage.getItem(k) ?? "null") as Rec | null;
    // mark 가 없으면 이 배포 전 화면이 적어 둔 것이다(꼴이 다르다)
    if (!r || !r.mark || Date.now() - r.at > MAX_AGE) return null;
    return r;
  } catch {
    return null;
  }
};
const store = (k: string, r: Rec | null) => {
  try {
    if (r) sessionStorage.setItem(k, JSON.stringify(r));
    else sessionStorage.removeItem(k);
  } catch {
    /* 저장 공간을 못 쓰는 브라우저에서는 조용히 넘어간다 */
  }
};

const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset"]);
const isBox = (type: string) => type === "checkbox";
/** 같은 이름의 라디오 칸들. 하나만 고르는 한 칸으로 다룬다(하나씩 견주면 두 사람이 다른 것을 골랐을 때 겹친 것을 모른다) */
const radios = (el: El) =>
  Array.from(el.form?.elements ?? []).filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === "radio" && x.name === el.name);
const valueOf = (el: El, type: string): string | boolean =>
  isBox(type) ? (el as HTMLInputElement).checked : type === "radio" ? radios(el).find((r) => r.checked)?.value ?? "" : el.value;

/**
 * 로그인한 직원 번호. (app)/layout 의 맨 바깥 칸(.shell)이 data-who 로 적어 둔다. 로그인 화면 등에서는 "".
 * 비밀이 아니다(자기 번호): 되살릴 내용이 같은 사람 것인지 가리는 데만 쓴다.
 */
const whoNow = () => document.querySelector<HTMLElement>("[data-who]")?.dataset.who ?? "";

/**
 * 칸마다 서버가 그려 준 값(기준값). 칸이 처음 보일 때 적고, 서버를 다녀올 때마다(저장 성공·되채우기) 새로 적는다.
 * 브라우저의 defaultValue 는 쓰지 않는다: React 가 값을 쥔 칸(금액 칸 등)은 적는 대로 defaultValue 도 따라 바뀐다.
 */
const base = new WeakMap<El, string | boolean>();
/** 겹친 표시(노란 칸·다른 사람 값)가 붙어 있는 칸 */
const clashes = new Map<El, () => void>();
/** 겹친 표시를 뗀다(form 을 주면 그 폼 것만) */
const clearClash = (form?: HTMLFormElement) => clashes.forEach((off, el) => (!form || el.form === form || !el.isConnected) && off());
/** 사람이 손댔고 아직 저장되지 않은 폼. 다른 폼을 저장하고 돌아와도 이 폼의 기준값은 그대로 둔다 */
const touched = new WeakSet<HTMLFormElement>();
/**
 * 서버가 그려 보낸 값(HTML 에 적힌 값). 첫 화면에서만 쓴다: 화면이 다 켜지기 전에(느린 휴대폰) 적은 글자가 있으면
 * 지금 값은 이미 내 값이라, 그것을 기준값으로 적으면 저장이 거절돼 돌아왔을 때 「내가 안 고친 칸」으로 보여 적은 내용이 사라진다.
 * 이때는 아직 React 가 칸을 고치기 전이라 defaultValue 를 믿을 수 있다.
 */
const servedOf = (el: El, type: string): string | boolean => {
  if (isBox(type)) return (el as HTMLInputElement).defaultChecked;
  if (type === "radio") return radios(el).find((r) => r.defaultChecked)?.value ?? "";
  if (el instanceof HTMLSelectElement) return (Array.from(el.options).find((o) => o.defaultSelected) ?? el.options[0])?.value ?? "";
  return el.defaultValue;
};
/** 첫 화면에서 한 번: 기준값을 서버가 보낸 값으로 적고, 이미 적기 시작한 폼은 적던 중으로 센다 */
function markServed() {
  for (const form of posts()) {
    each(form, (el, _i, type) => {
      if (SKIP.has(type) || base.has(el)) return;
      const served = servedOf(el, type);
      base.set(el, served);
      if (!Object.is(served, valueOf(el, type))) touched.add(form);
    });
  }
}
/** fresh: 이미 적은 칸도 지금 값으로 새로 적는다(손댄 폼은 빼고) */
function markBase(fresh = false) {
  for (const form of posts()) {
    const again = fresh && !touched.has(form);
    each(form, (el, _i, type) => {
      if (!SKIP.has(type) && (again || !base.has(el))) base.set(el, valueOf(el, type));
    });
  }
}

function each(form: HTMLFormElement, fn: (el: El, index: number, type: string) => void) {
  const count: Record<string, number> = {};
  const seenRadio = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    if (el.closest("[data-keep-own]")) continue; // 값을 쥔 부품이 덩어리째 맡는다(keepGroup)
    const type = el instanceof HTMLInputElement ? el.type : "";
    if (type === "radio") {
      if (seenRadio.has(el.name)) continue;
      seenRadio.add(el.name);
    }
    const i = (count[el.name] = (count[el.name] ?? -1) + 1);
    fn(el, i, type);
  }
}
const posts = () => Array.from(document.forms).filter((f) => !isGet(f));
function markOf(form: HTMLFormElement): FormMark {
  const names = new Set<string>();
  const hidden: [string, string][] = [];
  each(form, (el, _i, type) => (type === "hidden" ? hidden.push([el.name, el.value]) : names.add(el.name)));
  // form.id 로 읽으면 name="id" 인 칸이 있는 폼에서 그 칸이 나온다
  return { ident: identOf(form.getAttribute("id") ?? "", hidden), names: [...names].sort() };
}
function formOf(rec: Rec): HTMLFormElement | null {
  const forms = posts();
  return forms[findForm(rec.mark, forms.map(markOf))] ?? null;
}

function snapshot(form: HTMLFormElement): Rec {
  const fields: Field[] = [];
  each(form, (el, i, type) => {
    if (SKIP.has(type)) return;
    const v = valueOf(el, type);
    fields.push([el.name, i, typeof v === "string" ? v : el.value, typeof v === "boolean" ? v : null, base.get(el), clashes.has(el)]);
  });
  const groups = groupsOf(form).flatMap((g) => {
    const x = g.get();
    return x ? [{ key: g.key, ...x }] : [];
  });
  const forms = posts();
  const marks = forms.map(markOf);
  const at = forms.indexOf(form);
  const once = onceInput(form)?.value || undefined;
  const who = whoNow() || undefined;
  return { path: location.pathname, mark: { ...marks[at], ord: ordOf(marks, at) }, fields, groups, at: Date.now(), once, who };
}

const onceInput = (form: HTMLFormElement) => {
  const el = form.elements.namedItem("_once");
  return el instanceof HTMLInputElement ? el : null;
};

function setValue(el: El, v: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function put(el: El, type: string, v: string | boolean) {
  if (type === "radio") {
    const r = radios(el).find((x) => x.value === v);
    if (r) r.checked = true;
    else if (v === "") radios(el).forEach((x) => (x.checked = false));
  } else if (isBox(type)) (el as HTMLInputElement).checked = v as boolean;
  else setValue(el, v as string);
}

/** 화면에 보이는 값 (고르는 칸은 고른 글자, 체크 칸은 체크함·체크 안 함) */
function shown(el: El, type: string, v: string | boolean): string {
  if (typeof v === "boolean") return v ? "체크함" : "체크 안 함";
  if (type === "radio") return radios(el).find((r) => r.value === v)?.closest("label")?.textContent?.trim() || v;
  if (el instanceof HTMLSelectElement) return Array.from(el.options).find((o) => o.value === v)?.text.trim() ?? v;
  return v;
}

/** 두 사람이 같은 칸을 고쳤다: 칸을 노랗게 칠하고(CSS [data-clash]) 아래에 다른 사람 값과 「그 값으로」 단추를 붙인다 */
function markClash(el: El, type: string, other: string | boolean) {
  const last = type === "radio" ? radios(el).at(-1)! : el;
  const at: HTMLElement = type === "radio" || isBox(type) ? last.closest("label") ?? last : el;
  at.dataset.clash = "1";
  const note = document.createElement("small");
  note.className = "clash-note";
  note.setAttribute("role", "note");
  note.append(clashText(shown(el, type, other)) + " ");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn small";
  btn.textContent = "그 값으로";
  const off = () => {
    delete at.dataset.clash;
    note.remove();
    clashes.delete(el);
  };
  clashes.set(el, off);
  btn.addEventListener("click", () => {
    put(el, type, other);
    off();
  });
  note.append(btn);
  at.insertAdjacentElement("afterend", note);
}

type Decided = Map<string, { fill: string | boolean | null }>;

/**
 * 한 번 채운다. missing: 아직 못 채운 것의 수. 칸·덩어리가 아직 안 생겼거나, 고르는 칸에 그 값의 선택지가 아직 없어 값이 들어가지 않은 것(폼이 없으면 전부).
 * decided: 칸마다 처음 본 때 정한 것(채울 값, 또는 null = 지금 값 그대로). 늦게 생긴 칸 때문에 여러 번 불려도 처음 판단을 지킨다.
 */
function restoreOnce(rec: Rec, decided: Decided): { missing: number } {
  const form = formOf(rec);
  if (!form) return { missing: rec.fields.length + rec.groups.length };
  const once = onceInput(form);
  if (once && rec.once) once.value = rec.once;
  let changed = false;
  let missing = 0;
  const saved = new Map(rec.fields.map((f) => [`${f[0]}#${f[1]}`, f]));
  const seen = new Set<string>();
  each(form, (el, i, type) => {
    const key = `${el.name}#${i}`;
    const f = saved.get(key);
    // 숨은 칸은 보관하지 않는다: 같은 이름의 보이는 칸이 나중에 생기는 자리(직접 적는 분류 이름)이므로 아직 안 생긴 것으로 센다
    if (!f || SKIP.has(type)) return;
    seen.add(key);
    if (el.disabled) return;
    const mine: string | boolean = isBox(type) ? !!f[3] : f[2];
    // 체크 칸의 값(value)은 「무엇에 체크했나」다. 그사이 대상이 바뀌었으면(비슷한 업체가 더 생김 등) 본 적 없는 것에 체크하지 않는다
    if (isBox(type) && (f[3] === null || f[2] !== el.value)) return;
    const now = valueOf(el, type);
    let d = decided.get(key);
    if (!d) {
      const m = f[4] === undefined ? { value: mine } : mergeMine<string | boolean>(f[4], mine, now, Object.is, f[5]);
      d = { fill: Object.is(m.value, now) && m.clash === undefined ? null : m.value };
      decided.set(key, d);
      // 다음 저장의 기준값은 지금 서버 값이다. 다만 지금 값이 내 값과 같으면(React 가 쥔 칸이 내 값을 그대로 들고 있음) 열 때 값을 둔다
      base.set(el, Object.is(now, mine) && f[4] !== undefined ? f[4] : now);
      if (m.clash !== undefined) markClash(el, type, m.clash);
    }
    if (d.fill === null || now === d.fill) return;
    put(el, type, d.fill);
    changed = true;
    if (valueOf(el, type) !== d.fill) missing++;
  });
  missing += saved.size - seen.size;
  const groups = new Map(groupsOf(form).map((g) => [g.key, g]));
  for (const x of rec.groups) {
    const key = `group:${x.key}`;
    if (decided.has(key)) continue;
    const g = groups.get(x.key);
    if (!g) missing++; // 그 줄이 지워졌거나 아직 안 그려졌다. 다른 줄에는 채우지 않는다
    else {
      decided.set(key, { fill: null });
      if (g.put(x.orig, x.mine, x.open)) changed = true;
    }
  }
  touched.add(form);
  // 되살린 값은 아직 저장되지 않은 내용이다: 떠날까요 보호가 이 폼을 적던 중으로 센다
  if (changed) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: form }));
  return { missing };
}

type Marked = Pick<HTMLElement, "dataset">;
/**
 * 지금 저장 중인 폼. 저장은 한 화면에서 한 번에 하나만 보낸다.
 * 돌아온 화면이 「어느 폼의 답인지」는 주소의 msg·error 뿐이라 알 수 없고, 그래서 보낸 폼(lastSent)·함께 있던 폼(others)·보관(KEY)은 자리가 하나다.
 * 예전엔 막기를 폼마다 따로 해, 앞 저장이 끝나기 전에 다른 묶음을 저장하면 그 자리를 덮어써 앞 폼에 적은 내용을 잃거나 다른 폼에 답을 붙였다.
 * Next 도 저장을 하나씩 차례로 보내므로(app-router-instance) 기다려도 늦어지지 않는다.
 * 따로 적어 두지 않고 화면에 있는 폼의 표시(data-busy="1")를 그때그때 본다: 폼이 화면에서 떨어지거나(저장 뒤 화면 이동·오류 화면)
 * ActionForm 이 전송이 끝나 표시를 떼면 저절로 풀린다.
 */
export const sendingOf = <T extends Marked>(forms: T[]): T | undefined => forms.find((f) => f.dataset.busy === "1");
/** 보내는 폼에 저장 중 표시를, 나머지에는 기다림 표시("wait")를 단다. 모양은 같다(CSS form[data-busy]: 저장 단추가 흐려지고 눌리지 않음) */
export function markSending<T extends Marked>(form: T, forms: T[]) {
  for (const f of forms) f.dataset.busy = "wait";
  form.dataset.busy = "1";
}
/** 저장 중인 폼이 없으면 기다리던 폼을 푼다 */
export function freeWaiting(forms: Marked[]) {
  if (sendingOf(forms)) return;
  for (const f of forms) if (f.dataset.busy === "wait") delete f.dataset.busy;
}

/** 마지막으로 보낸 저장 폼: 완료 안내로 돌아오면 이 폼이 저장된 것이다 */
let lastSent: HTMLFormElement | null = null;

/**
 * 보낸 폼 말고 같은 화면에서 적던 폼들과 그 내용. 저장·삭제가 끝나 화면을 옮기면(redirect) Next 는 화면(page)을 통째로 떼었다 새로 붙인다
 * (RedirectBoundary). 주소가 같아도 그렇다. 그래서 목록 줄의 「사용 중지」 하나에 위 등록 양식에 적던 내용이, 설정 한 묶음 저장에 다른 묶음에 적던 내용이 사라졌다.
 * 적던 폼이 떨어지고 같은 폼이 새로 붙으면 채운다. 떨어지지 않았으면(그대로 남았으면) 건드리지 않는다.
 */
const others = new Map<HTMLFormElement, Rec>();
/** 보낸 폼이 돌아왔다: 이 뒤로 사용자가 누르거나 쓰기 시작하면 others 를 비운다(버리고 떠난 내용을 나중에 되살리지 않게) */
let returned = false;
/** 보내는 순간(form)의 다른 폼들을 적어 둔다 */
function holdOthers(form: HTMLFormElement) {
  others.clear();
  returned = false;
  for (const f of posts()) if (f !== form && touched.has(f) && f.dataset.nokeep === undefined) others.set(f, snapshot(f));
}
function reviveOthers() {
  for (const [form, rec] of [...others]) {
    if (form.isConnected || location.pathname !== rec.path || !formOf(rec)) continue;
    others.delete(form);
    restore(rec, true);
  }
}

let stopRestore: (() => void) | null = null;
/**
 * 적던 내용을 다시 채운다. 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기고, 줄 수를 되살리는 표는 칸이 늦게 생기므로
 * 화면이 바뀔 때마다(MutationObserver) 다시 채운다. 시간 간격으로 짐작하지 않는다(느린 기기에서 늦게 생긴 줄이 빠졌다).
 * 멈추는 때: 저장해 둔 칸이 모두 생겼다 · 사용자가 직접 누르거나 쓰기 시작했다 · 다른 화면으로 옮겼다.
 * also: 보낸 폼이 아니라 함께 있던 폼(others). 보낸 폼을 채우는 일과 따로 돈다
 */
function restore(rec: Rec, also = false) {
  if (!also) stopRestore?.();
  clearClash(formOf(rec) ?? undefined);
  const decided: Decided = new Map();
  let off = () => {};
  const observer = new MutationObserver(() => run());
  const stop = () => {
    observer.disconnect();
    off();
    if (stopRestore === stop) stopRestore = null;
  };
  function run() {
    if (location.pathname !== rec.path || restoreOnce(rec, decided).missing === 0) stop();
  }
  const byUser = (e: Event) => {
    if (e.isTrusted) stop();
  };
  off = listen([
    [window, "pointerdown", byUser, true],
    [window, "keydown", byUser, true],
  ]);
  if (!also) stopRestore = stop;
  observer.observe(document.body, { childList: true, subtree: true });
  run();
}

/** 오류 화면(app/error.tsx)이 부른다: 저장하던 중 연결이 끊겼으면 「다시 시도」로 폼이 돌아올 때 채우도록 표시한다 */
export function markRetry() {
  const rec = load(KEY);
  if (rec && rec.path === location.pathname && !rec.retry) store(KEY, { ...rec, retry: true });
}

export function FormKeeper() {
  const pathname = usePathname();
  const search = useSearchParams();
  const query = search.toString();
  const was = useRef<{ path: string; query: string } | null>(null);

  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (isGet(form)) return;
      if (sendingOf(posts())) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // 전송이 끝나면 ActionForm 이 실제 전송 상태(useFormStatus)를 보고 뗀다. 화면이 바뀌면 아래에서 모두 뗀다
      markSending(form, posts());
      lastSent = form;
      // data-nokeep(줄 삭제 등)은 「이 폼의 칸은 되채우지 않는다」는 뜻이다. 함께 있던 다른 폼은 똑같이 지킨다
      holdOthers(form);
      const own = snapshot(form);
      if (form.dataset.nokeep !== undefined) own.fields = own.groups = [];
      const rec: Rec = { ...own, others: others.size ? [...others.values()] : undefined };
      if (!rec.fields.length && !rec.groups.length && !rec.others) return;
      store(location.pathname === "/login" ? KEY_LOGIN : KEY, rec);
    };
    const onTouch = (e: Event) => {
      if (!e.isTrusted || !isEl(e.target) || !e.target.form || isGet(e.target.form)) return;
      // 글자 칸은 적을 때마다 input 이 온다. change 는 칸을 떠날 때 오는데, 적던 채로 화면이 새로 붙으면 폼이 떼어지는 도중에 와서
      // 이미 사라진 부품(keepGroup)의 값을 빈 것으로 덮어썼다
      if (e.type === "change" && !(e.target instanceof HTMLSelectElement || e.target.type === "checkbox" || e.target.type === "radio")) return;
      onEdit(e.target.form);
    };
    const onEdit = (form: HTMLFormElement) => {
      touched.add(form);
      // 저장이 끝나기를 기다리며 다른 폼에 더 적은 것까지 지킨다. 로그인·오류 화면을 거쳐 올 때를 위해 보관한 것에도 더한다
      if (returned || !lastSent || lastSent === form || form.dataset.nokeep !== undefined) return;
      others.set(form, snapshot(form));
      const key = location.pathname === "/login" ? KEY_LOGIN : KEY;
      const rec = load(key) ?? { ...snapshot(lastSent), fields: [], groups: [] };
      store(key, { ...rec, others: [...others.values()] });
    };
    const onHand = (e: Event) => {
      if (e.isTrusted && returned) others.clear();
    };
    const onChange = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement) || !e.isTrusted) return;
      if (isFilter(el.form)) el.form.requestSubmit();
    };
    // 늦게 생기는 칸(줄 추가·고르면 열리는 칸)도 처음 보일 때 기준값을 적는다. 되채우기의 감시보다 먼저 만들어 먼저 불린다
    const seenObs = new MutationObserver(() => {
      freeWaiting(posts()); // 저장 중이던 폼이 화면에서 떨어졌다(화면 이동·오류 화면)
      markBase();
      reviveOthers();
    });
    seenObs.observe(document.body, { childList: true, subtree: true });
    markServed();
    const off = listen([
      [window, "submit", onSubmit, true],
      [window, "pointerdown", onHand, true],
      [window, "keydown", onHand, true],
      [window, SENT, () => {
        returned = true;
        freeWaiting(posts());
      }],
      // 값을 쥔 부품이 새 값을 받은 뒤에 적도록 마지막(bubble)에 듣는다. 먼저 들으면 마지막 한 번 고친 것이 빠진다
      [window, "input", onTouch],
      [window, "change", onTouch],
      // 줄 삭제·순서 바꾸기처럼 단추로 고친 것(input 이벤트가 없다)
      [window, EDITED, (e: CustomEvent<HTMLFormElement>) => onEdit(e.detail)],
      [window, "change", onChange],
      // 기준값을 아직 못 적은 칸을 사용자가 처음 건드리기 직전에 적는다(감시가 놓친 칸 대비)
      [window, "focusin", () => markBase(), true],
    ]);
    return () => {
      seenObs.disconnect();
      off();
    };
  }, []);

  useEffect(() => {
    rememberList(pathname, query);
    const q = new URLSearchParams(query);
    const hasErr = q.has("error");
    const hasMsg = q.has("msg");

    const how = baseAfter(was.current, { path: pathname, query });
    was.current = { path: pathname, query };
    // 앞 저장의 안내를 주소에서 떼는 사이(FlashUrl) 다음 저장을 눌렀다: 저장의 답이 온 것이 아니므로 저장 중 표시와 방금 적어 둔 것을 지우지 않는다
    if (how === "keep" && !hasErr && sendingOf(posts())) return;
    document.querySelectorAll<HTMLFormElement>("form[data-busy]").forEach((f) => delete f.dataset.busy);
    const sent = lastSent;
    if (how !== "keep") {
      lastSent = null;
      returned = true;
    }
    for (const [f, r] of [...others]) if (r.path !== pathname) others.delete(f);
    const saved = how === "saved" && sent?.isConnected ? sent : null;
    if (saved) {
      touched.delete(saved);
      clearClash(saved);
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(FORM_SAVED, { detail: saved }));
    }

    if (pathname === "/login") {
      markBase(true);
      const mine = load(KEY_LOGIN);
      if (mine && hasErr) restore(mine);
      store(KEY_LOGIN, null);
      const rec = load(KEY);
      if (rec && !rec.viaLogin) store(KEY, { ...rec, viaLogin: true });
    } else {
      let rec = load(KEY);
      // 공용 PC: 앞사람이 적던 내용이면 다른 사람 화면에 채우지 않고 버린다(동시-19)
      const who = whoNow();
      if (rec?.who && who && rec.who !== who) {
        store(KEY, null);
        rec = null;
      }
      let restoring = false;
      if (rec) {
        // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다(오류 화면이 retry 표시를 남긴다). 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 폼이 돌아오면 채운다
        const waiting = !!rec.retry && pathname === rec.path && !formOf(rec);
        if (!waiting) {
          restoring = pathname === rec.path && !hasMsg && (hasErr || !!rec.viaLogin || !!rec.retry);
          if (restoring) {
            markBase();
            restore(rec);
            // 로그인·오류 화면을 거쳤으면 적어 둔 것으로, 바로 돌아왔으면 위 reviveOthers 가 채운다
            if (rec.viaLogin || rec.retry) for (const r of rec.others ?? []) if (formOf(r)) restore(r, true);
          }
          store(KEY, null);
        }
      }
      // 저장이 끝났거나 다른 화면이면 지금 값을 새 기준값으로 적는다. 안내만 주소에서 뗀 것이면 두고, 새로 생긴 칸만 적는다(lib/keepForm)
      if (!restoring) markBase(how !== "keep");
    }
  }, [pathname, query]);

  return null;
}
