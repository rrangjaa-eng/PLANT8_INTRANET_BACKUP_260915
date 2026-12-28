"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED } from "./ActionForm";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { clashText, mergeMine } from "@/lib/mergeMine";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 *
 * 다시 채울 때는 내가 고친 칸만 채운다(사용자 결정 2026-12-28, 동시-12). 칸마다 화면을 열 때의 값(orig)을 함께 적어 두었다가,
 * 돌아온 화면의 지금 값과 견준다(lib/mergeMine). 예전엔 모든 칸을 내 화면 값으로 되돌려, 남이 먼저 고쳐 거절된 저장을
 * 그대로 다시 누르면 남이 고친 칸이 옛 값으로 돌아갔다. 둘이 같은 칸을 고쳤으면 내 값을 채우고 노랗게 칠해 다른 사람 값을 칸 아래에 보인다.
 * 적던 사람(who, 로그인한 직원 번호)도 함께 적어, 공용 PC에서 다른 사람이 로그인하면 채우지 않고 버린다(동시-19).
 */
/** orig: 화면을 열 때(또는 마지막으로 서버가 그려 준) 값. 체크 칸은 체크 여부. 모르면 없음(예전처럼 그냥 채운다) */
type Field = [name: string, index: number, value: string, checked: boolean | null, orig?: string | boolean];
type Rec = {
  path: string; idx: number; sig: string; fields: Field[]; at: number; viaLogin?: boolean;
  /** 적던 사람(로그인한 직원 번호). 로그인 화면처럼 모르는 화면에서는 없음 */ who?: string;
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
    if (!r || Date.now() - r.at > MAX_AGE) return null;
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
const isBox = (type: string) => type === "checkbox" || type === "radio";
const valueOf = (el: El, type: string): string | boolean => (isBox(type) ? (el as HTMLInputElement).checked : el.value);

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
function markBase(all = false) {
  for (const form of posts())
    each(form, (el, _i, type) => {
      if (!SKIP.has(type) && (all || !base.has(el))) base.set(el, valueOf(el, type));
    });
}

function each(form: HTMLFormElement, fn: (el: El, index: number, type: string) => void) {
  const count: Record<string, number> = {};
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    const i = (count[el.name] = (count[el.name] ?? -1) + 1);
    fn(el, i, el instanceof HTMLInputElement ? el.type : "");
  }
}
const posts = () => Array.from(document.forms).filter((f) => !isGet(f));
const sigOf = (form: HTMLFormElement) => {
  const names = new Set<string>();
  each(form, (el) => names.add(el.name));
  return [...names].sort().join(",");
};

function snapshot(form: HTMLFormElement): Rec {
  const fields: Field[] = [];
  each(form, (el, i, type) => {
    if (SKIP.has(type)) return;
    const orig = base.get(el);
    if (isBox(type)) fields.push([el.name, i, el.value, (el as HTMLInputElement).checked, orig]);
    else fields.push([el.name, i, el.value, null, orig]);
  });
  const once = onceInput(form)?.value || undefined;
  const who = whoNow() || undefined;
  return { path: location.pathname, idx: posts().indexOf(form), sig: sigOf(form), fields, at: Date.now(), once, who };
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

/** 화면에 보이는 값 (고르는 칸은 고른 글자, 체크 칸은 체크함·체크 안 함) */
function shown(el: El, v: string | boolean): string {
  if (typeof v === "boolean") return v ? "체크함" : "체크 안 함";
  if (el instanceof HTMLSelectElement) return Array.from(el.options).find((o) => o.value === v)?.text.trim() ?? v;
  return v;
}

/** 두 사람이 같은 칸을 고쳤다: 칸을 노랗게 칠하고(CSS [data-clash]) 아래에 다른 사람 값과 「그 값으로」 단추를 붙인다 */
function markClash(el: El, type: string, other: string | boolean) {
  el.dataset.clash = "1";
  const note = document.createElement("small");
  note.className = "clash-note";
  note.dataset.clashNote = "";
  note.setAttribute("role", "note");
  note.append(clashText(shown(el, other)) + " ");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn small";
  btn.textContent = "그 값으로";
  btn.addEventListener("click", () => {
    if (isBox(type)) (el as HTMLInputElement).checked = other as boolean;
    else setValue(el, other as string);
    delete el.dataset.clash;
    note.remove();
  });
  note.append(btn);
  el.insertAdjacentElement("afterend", note);
}

type Decided = Map<string, { fill: string | boolean | null }>;

/**
 * 한 번 채운다. changed: 무엇이든 바꿨나.
 * missing: 아직 못 채운 칸 수. 칸이 아직 안 생겼거나, 고르는 칸에 그 값의 선택지가 아직 없어 값이 들어가지 않은 것(폼이 없으면 전부).
 * decided: 칸마다 처음 본 때 정한 것(채울 값, 또는 null = 지금 값 그대로). 늦게 생긴 칸 때문에 여러 번 불려도 처음 판단을 지킨다.
 */
function restoreOnce(rec: Rec, decided: Decided): { changed: boolean; missing: number; clashes: number } {
  const forms = posts();
  const form = forms[rec.idx] && sigOf(forms[rec.idx]) === rec.sig ? forms[rec.idx] : forms.find((f) => sigOf(f) === rec.sig);
  if (!form) return { changed: false, missing: rec.fields.length, clashes: 0 };
  const once = onceInput(form);
  if (once && rec.once) once.value = rec.once;
  let changed = false;
  let clashes = 0;
  const saved = new Map(rec.fields.map((f) => [`${f[0]}#${f[1]}`, f]));
  const seen = new Set<string>();
  let unset = 0;
  each(form, (el, i, type) => {
    const key = `${el.name}#${i}`;
    const f = saved.get(key);
    if (!f) return;
    seen.add(key);
    if (SKIP.has(type) || el.disabled) return;
    if (isBox(type) && el.value !== f[2]) return;
    const mine: string | boolean = isBox(type) ? !!f[3] : f[2];
    let d = decided.get(key);
    if (!d) {
      const now = valueOf(el, type);
      const m = f[4] === undefined ? { value: mine } : mergeMine<string | boolean>(f[4], mine, now);
      d = { fill: Object.is(m.value, now) && m.clash === undefined ? null : m.value };
      decided.set(key, d);
      // 다음 저장의 기준값은 지금 서버 값이다. 다만 지금 값이 내 값과 같으면(React 가 쥔 칸이 내 값을 그대로 들고 있음) 열 때 값을 둔다
      base.set(el, Object.is(now, mine) && f[4] !== undefined ? f[4] : now);
      if (m.clash !== undefined) {
        markClash(el, type, m.clash);
        clashes++;
      }
    }
    if (d.fill === null) return;
    if (isBox(type)) {
      const box = el as HTMLInputElement;
      if (box.checked !== d.fill) {
        box.checked = d.fill as boolean;
        changed = true;
      }
    } else if (el.value !== d.fill) {
      setValue(el, d.fill as string);
      changed = true;
      if (el.value !== d.fill) unset++;
    }
  });
  // 되살린 값은 아직 저장되지 않은 내용이다: 떠날까요 보호가 이 폼을 적던 중으로 센다
  if (changed) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: form }));
  return { changed, missing: saved.size - seen.size + unset, clashes };
}

let stopRestore: (() => void) | null = null;
/**
 * 적던 내용을 다시 채운다. 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기고, 줄 수를 되살리는 표는 칸이 늦게 생기므로
 * 화면이 바뀔 때마다(MutationObserver) 다시 채운다. 시간 간격으로 짐작하지 않는다(느린 기기에서 늦게 생긴 줄이 빠졌다).
 * 멈추는 때: 저장해 둔 칸이 모두 생겼다 · 사용자가 직접 누르거나 쓰기 시작했다 · 다른 화면으로 옮겼다.
 */
function restore(rec: Rec) {
  stopRestore?.();
  document.querySelectorAll("[data-clash-note]").forEach((n) => n.remove());
  document.querySelectorAll<HTMLElement>("[data-clash]").forEach((n) => delete n.dataset.clash);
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
  stopRestore = stop;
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
      if (form.dataset.nokeep !== undefined) return;
      const rec = snapshot(form);
      if (!rec.fields.length) return;
      store(location.pathname === "/login" ? KEY_LOGIN : KEY, rec);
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
    document.querySelectorAll<HTMLFormElement>("form[data-busy]").forEach((f) => delete f.dataset.busy);
    rememberList(pathname, query);
    const q = new URLSearchParams(query);
    const hasErr = q.has("error");
    const hasMsg = q.has("msg");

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
        const sig = rec.sig;
        const waiting = !!rec.retry && pathname === rec.path && !posts().some((f) => sigOf(f) === sig);
        if (!waiting) {
          restoring = pathname === rec.path && !hasMsg && (hasErr || !!rec.viaLogin || !!rec.retry);
          if (restoring) {
            markBase();
            restore(rec);
          }
          store(KEY, null);
        }
      }
      // 서버를 다녀와 새로 그려진 화면(저장 성공·다른 화면): 지금 값을 기준값으로 새로 적는다
      if (!restoring) markBase(true);
    }
  }, [pathname, query]);

  return null;
}
