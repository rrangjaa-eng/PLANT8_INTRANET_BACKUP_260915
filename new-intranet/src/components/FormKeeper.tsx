"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED } from "./ActionForm";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { FORM_SAVED, groupsOf, refilled } from "./keepGroup";
import { readTab, whoNow, writeTab } from "./tabStore";
import { newOnceToken } from "@/lib/onceToken";
import { clashText, mergeMine } from "@/lib/mergeMine";
import { baseAfter, contentOf, findForm, fromFields, identOf, isEdited, ordOf, type Field, type FormMark } from "@/lib/keepForm";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 *
 * 다시 채울 때는 내가 고친 칸만 채운다(사용자 결정 2026-12-28, 동시-12). 칸마다 화면을 열 때의 값(orig)을 함께 적어 두었다가,
 * 돌아온 화면의 지금 값과 견준다(lib/mergeMine). 여러 칸이 한 덩어리인 입력은 그 부품이 덩어리째 합친다(keepGroup). 예전엔 모든 칸을 내 화면 값으로 되돌려, 남이 먼저 고쳐 거절된 저장을
 * 그대로 다시 누르면 남이 고친 칸이 옛 값으로 돌아갔다. 둘이 같은 칸을 고쳤으면 내 값을 채우고 노랗게 칠해 다른 사람 값을 칸 아래에 보인다.
 * 폼을 보내지 않고 단추에서 서버 동작을 바로 부르는 곳은 keepDirect 가 적던 폼을 모두 맡긴다(로그인이 풀렸을 때만 되살린다).
 * 적던 사람(who, 로그인한 직원 번호)도 함께 적어, 공용 PC에서 다른 사람이 로그인하면 채우지 않고 버린다(동시-19).
 */
type Rec = {
  /** 어느 전송의 것인가 (sending). 새로 읽은 화면에서는 맞는 전송이 없다 */ id?: string;
  path: string; fields: Field[]; at: number; viaLogin?: boolean;
  /** 어느 폼이었나 (lib/keepForm) */ mark: FormMark & { ord: number };
  /** 부품이 덩어리째 맡긴 값 (keepGroup) */ groups: { key: string; orig: unknown; mine: unknown; open?: unknown }[];
  /** 적던 사람(로그인한 직원 번호). 로그인 화면처럼 모르는 화면에서는 없음 */ who?: string;
  /** 저장 중 연결이 끊겨 오류 화면이 떴다: 「다시 시도」로 화면이 돌아오면 채운다 */ retry?: boolean;
  /**
   * 보낼 때의 두 번 눌림 방지 표(Once). 화면을 다시 그리면 표가 새로 생기므로, 다시 채울 때 보낸 표로 되돌린다:
   * 첫 전송이 저장됐는데 응답만 끊긴 것이면 서버가 같은 표를 알아보고 두 번 저장하지 않는다.
   * 첫 전송이 실패했으면 그 표는 저장과 함께 되돌아가 다시 쓸 수 있다(lib/once.ts).
   */
  once?: string;
  /** 그 표로 보낸 내용(lib/keepForm.contentOf) */ sent?: string;
};

const KEY = "p8keep";
const KEY_LOGIN = "p8keep-login";
const KEY_DIRECT = "p8keep-direct";
const MAX_AGE = 2 * 60 * 60 * 1000;

/** 보관한 것들. 한 건이면 한 건 그대로 적혀 있다: 배포 앞뒤의 화면(한 건만 알던 판)과 서로 읽을 수 있다 */
const load = (k: string): Rec[] => {
  const v = readTab(k) as Rec | Rec[] | null;
  // mark 가 없으면 이 배포 전 화면이 적어 둔 것이다(꼴이 다르다)
  return (Array.isArray(v) ? v : v ? [v] : []).filter((r) => r?.mark && Date.now() - r.at <= MAX_AGE);
};
const store = (k: string, l: Rec[]) => writeTab(k, l.length ? (l.length === 1 ? l[0] : l) : null);

const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset"]);
const isBox = (type: string) => type === "checkbox";
/** 같은 이름의 라디오 칸들. 하나만 고르는 한 칸으로 다룬다(하나씩 견주면 두 사람이 다른 것을 골랐을 때 겹친 것을 모른다) */
const radios = (el: El) =>
  Array.from(el.form?.elements ?? []).filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === "radio" && x.name === el.name);
const valueOf = (el: El, type: string): string | boolean =>
  isBox(type) ? (el as HTMLInputElement).checked : type === "radio" ? radios(el).find((r) => r.checked)?.value ?? "" : el.value;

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
    if (!x) return [];
    for (const f of g.flat?.names ?? []) {
      const at = (v: unknown) => (v as Record<string, string>)[f];
      fields.push([f, 0, at(x.mine), null, at(x.orig), !!x.open]);
    }
    return [{ key: g.key, ...x }];
  });
  const forms = posts();
  const marks = forms.map(markOf);
  const at = forms.indexOf(form);
  const once = onceInput(form)?.value || undefined;
  const who = whoNow() || undefined;
  return { path: location.pathname, mark: { ...marks[at], ord: ordOf(marks, at) }, fields, groups, at: Date.now(), once, who };
}

/** 표마다 그 표로 보낸 내용. 뒤로 가서 되살아난 화면은 이미 쓴 표를 그대로 갖고 있으므로 폼이 아니라 표로 기억한다 */
const sentWith = new Map<string, string>();
const formContent = (form: HTMLFormElement) =>
  contentOf([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? v : `${v.name} ${v.size}`]));
/**
 * 한 번용 표는 그 표로 보낸 내용에만 쓴다. 응답이 끊긴 등록을 되살린 뒤 내용을 바꿔 다시 보내면, 예전엔 이미 쓴 표라
 * 서버가 첫 저장만 알리고 새 입력은 저장하지 않았다. 내용이 달라졌으면 새 표를 넣고, 그대로면 같은 표로 보낸다.
 */
function freshOnce(form: HTMLFormElement): string | undefined {
  const el = onceInput(form);
  if (!el) return undefined;
  const now = formContent(form), before = sentWith.get(el.value);
  if (before !== undefined && before !== now) el.value = newOnceToken();
  sentWith.set(el.value, now);
  return now;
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
  if (once && rec.once) {
    once.value = rec.once;
    if (rec.sent !== undefined) sentWith.set(rec.once, rec.sent);
  }
  let changed = false;
  let missing = 0;
  const groups = new Map(groupsOf(form).map((g) => [g.key, g]));
  // 두 칸을 묶기 전 화면이 칸마다 적어 둔 것이면 덩어리로 읽는다. 덩어리의 칸은 아래 칸 채우기에서 뺀다
  const kept = [...rec.groups];
  const owned = new Set<string>();
  for (const g of groups.values()) {
    if (!g.flat) continue;
    g.flat.names.forEach((n) => owned.add(n));
    const old = kept.some((x) => x.key === g.key) ? null : fromFields(g.flat, rec.fields);
    if (old) kept.push({ key: g.key, ...old });
  }
  const saved = new Map(rec.fields.filter((f) => !owned.has(f[0])).map((f) => [`${f[0]}#${f[1]}`, f]));
  const seen = new Set<string>();
  each(form, (el, i, type) => {
    const key = `${el.name}#${i}`;
    const f = saved.get(key);
    // 숨은 칸은 보관하지 않는다: 같은 이름의 보이는 칸이 나중에 생기는 자리(직접 적는 분류 이름)이므로 아직 안 생긴 것으로 센다
    if (!f || SKIP.has(type)) return;
    seen.add(key);
    if (el.disabled) return;
    const mine: string | boolean = isBox(type) ? !!f[3] : f[2];
    if (isBox(type) && f[3] === null) return;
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
  for (const x of kept) {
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
  // 되살린 값은 아직 저장되지 않은 내용이다: 떠날까요 보호가 이 폼을 적던 중으로 센다(화면이 막 바뀐 때는 그쪽이 아직 듣지 않으므로 적어도 둔다)
  if (changed) refilled.add(form);
  if (changed) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: form }));
  return { missing };
}

/**
 * 보내고 답을 기다리는 저장 폼들. 예전엔 마지막에 보낸 폼 하나만 기억해, 두 폼의 저장이 겹치면 앞 폼의 완료를 뒤 폼의 것으로 알고 보관한 내용도 덮었다.
 * 겹친 전송의 답은 모두 끝난 뒤 한꺼번에, 보낸 차례와 다르게 화면에 온다. 어느 안내가 어느 폼의 것인지 가릴 수 없으므로,
 * 겹쳤으면 아무 폼도 저장됐다고 단정하지 않고 모두 되살린다(이미 저장된 등록을 다시 눌러도 같은 표라 한 번만 들어간다).
 */
let sending: { id: string; form: HTMLFormElement }[] = [];

let stopRestore: (() => void) | null = null;
/**
 * 적던 내용을 다시 채운다. 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기고, 줄 수를 되살리는 표는 칸이 늦게 생기므로
 * 화면이 바뀔 때마다(MutationObserver) 다시 채운다. 시간 간격으로 짐작하지 않는다(느린 기기에서 늦게 생긴 줄이 빠졌다).
 * 멈추는 때: 저장해 둔 칸이 모두 생겼다 · 사용자가 직접 누르거나 쓰기 시작했다 · 다른 화면으로 옮겼다.
 */
function restore(recs: Rec[]) {
  stopRestore?.();
  clearClash();
  let left = recs.map((rec) => ({ rec, decided: new Map() as Decided }));
  let off = () => {};
  const observer = new MutationObserver(() => run());
  const stop = () => {
    observer.disconnect();
    off();
    if (stopRestore === stop) stopRestore = null;
  };
  function run() {
    left = left.filter((x) => location.pathname === x.rec.path && restoreOnce(x.rec, x.decided).missing > 0);
    if (!left.length) stop();
  }
  const byUser = (e: Event) => {
    if (e.isTrusted) stop();
  };
  off = listen([
    [window, "pointerdown", byUser, true],
    [window, "keydown", byUser, true],
  ]);
  stopRestore = stop;
  observer.observe(document.body, { childList: true, subtree: true });
  run();
}

/** 오류 화면(app/error.tsx)이 부른다: 저장하던 중 연결이 끊겼으면 「다시 시도」로 폼이 돌아올 때 채우도록 표시한다 */
export function markRetry() {
  store(KEY, load(KEY).map((r) => (r.path === location.pathname ? { ...r, retry: true } : r)));
}

/** 단추에서 바로 부르는 서버 동작(keepDirect)이 답을 기다리는 동안 */
const direct = new Set<object>();
/** 적던 폼을 모두 보관한다. 돌려받은 함수를 부르면 치운다(다른 동작이 아직 기다리면 마지막 것이 치운다) */
export function keepOpenForms(): () => void {
  const it = {};
  direct.add(it);
  store(KEY_DIRECT, posts().filter((f) => f.dataset.nokeep === undefined).map(snapshot).filter((r) => r.groups.length > 0 || r.fields.some(isEdited)));
  return () => {
    if (direct.delete(it) && !direct.size) store(KEY_DIRECT, []);
  };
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
      if (form.dataset.busy === "1") {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // 전송이 끝나면 ActionForm 이 실제 전송 상태(useFormStatus)를 보고 뗀다. 화면이 바뀌면 아래에서 모두 뗀다
      form.dataset.busy = "1";
      const id = newOnceToken();
      sending = [...sending.filter((x) => x.form !== form && x.form.isConnected), { id, form }];
      const sent = freshOnce(form);
      if (form.dataset.nokeep !== undefined) return;
      const rec = { ...snapshot(form), id, sent };
      if (!rec.fields.length && !rec.groups.length) return;
      if (location.pathname === "/login") store(KEY_LOGIN, [rec]);
      else store(KEY, [...load(KEY).filter((r) => sending.some((x) => x.id === r.id)), rec]);
    };
    const onTouch = (e: Event) => {
      if (e.isTrusted && isEl(e.target) && e.target.form && !isGet(e.target.form)) touched.add(e.target.form);
    };
    const onChange = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement) || !e.isTrusted) return;
      if (isFilter(el.form)) el.form.requestSubmit();
    };
    // 늦게 생기는 칸(줄 추가·고르면 열리는 칸)도 처음 보일 때 기준값을 적는다. 되채우기의 감시보다 먼저 만들어 먼저 불린다
    const seenObs = new MutationObserver(() => markBase());
    seenObs.observe(document.body, { childList: true, subtree: true });
    markBase();
    const off = listen([
      [window, "submit", onSubmit, true],
      [window, "input", onTouch, true],
      [window, "change", onTouch, true],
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
    const left = how === "moved" || was.current?.path !== pathname;
    was.current = { path: pathname, query };
    // 안내가 왔거나 다른 화면으로 옮겼으면 보낸 것이 모두 끝났다
    const answered = hasErr || hasMsg || how !== "keep" || left ? sending : [];
    if (answered.length) sending = [];
    const overlap = answered.length > 1;
    document.querySelectorAll<HTMLFormElement>("form[data-busy]").forEach((f) => sending.some((x) => x.form === f) || delete f.dataset.busy);
    const saved = how === "saved" && !overlap && answered[0]?.form.isConnected ? answered[0].form : null;
    if (saved) {
      touched.delete(saved);
      refilled.delete(saved);
      clearClash(saved);
      window.dispatchEvent(new CustomEvent<HTMLFormElement>(FORM_SAVED, { detail: saved }));
    }

    if (pathname === "/login") {
      markBase(true);
      const mine = load(KEY_LOGIN);
      if (mine.length && hasErr) restore(mine);
      store(KEY_LOGIN, []);
      direct.clear();
      for (const k of [KEY, KEY_DIRECT]) store(k, load(k).map((r) => ({ ...r, viaLogin: true })));
    } else {
      // 공용 PC: 앞사람이 적던 내용이면 다른 사람 화면에 채우지 않고 버린다(동시-19)
      const who = whoNow();
      const own = (r: Rec) => !(r.who && who && r.who !== who);
      const recs = load(KEY).filter(own);
      const waits = (r: Rec) =>
        // 아직 답을 기다리는 다른 폼의 것
        sending.some((x) => x.id === r.id) ||
        // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다(오류 화면이 retry 표시를 남긴다). 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 폼이 돌아오면 채운다
        (!!r.retry && pathname === r.path && !formOf(r));
      const back = recs.filter((r) => !waits(r) && pathname === r.path && (overlap || (!hasMsg && (hasErr || !!r.viaLogin || !!r.retry))));
      store(KEY, recs.filter(waits));
      // 단추에서 바로 부른 동작이 로그인 화면으로 보낸 것. 같은 폼을 전송하며 보관한 것이 있으면 그것을 쓴다
      const same = (a: Rec, b: Rec) => JSON.stringify(a.mark) === JSON.stringify(b.mark);
      back.push(...load(KEY_DIRECT).filter((r) => own(r) && r.viaLogin && pathname === r.path && !back.some((x) => same(x, r))));
      if (!direct.size || left) store(KEY_DIRECT, []);
      if (back.length) {
        markBase();
        restore(back);
      } else markBase(how !== "keep"); // 저장이 끝났거나 다른 화면이면 지금 값을 새 기준값으로 적는다. 안내만 주소에서 뗀 것이면 두고, 새로 생긴 칸만 적는다(lib/keepForm)
    }
  }, [pathname, query]);

  return null;
}
