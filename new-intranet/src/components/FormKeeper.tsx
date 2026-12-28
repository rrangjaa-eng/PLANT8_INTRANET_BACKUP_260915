"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED } from "./ActionForm";
import { fieldKeys, formId, pickForm } from "@/lib/formMatch";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 */
/** key: 칸의 이름표(formMatch.fieldKeys) */
type Field = [key: string, value: string, checked: boolean | null];
type Rec = {
  path: string; idx: number; sig: string; /** 무엇을 어떻게 하는 폼인지(formMatch.formId) */ id: string; fields: Field[]; at: number; viaLogin?: boolean;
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
    if (!r || r.id === undefined || Date.now() - r.at > MAX_AGE) return null;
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

function each(form: HTMLFormElement, fn: (el: El, key: string, type: string) => void) {
  const keyOf = fieldKeys();
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    const type = el instanceof HTMLInputElement ? el.type : "";
    fn(el, keyOf(el.name, type, el.value), type);
  }
}
const posts = () => Array.from(document.forms).filter((f) => !isGet(f));
const sigOf = (form: HTMLFormElement) => {
  const names = new Set<string>();
  each(form, (el) => names.add(el.name));
  return [...names].sort().join(",");
};
const idOf = (form: HTMLFormElement) => {
  const hidden: [string, string][] = [];
  each(form, (el, _key, type) => {
    if (type === "hidden") hidden.push([el.name, el.value]);
  });
  return formId(hidden);
};
/** 적던 바로 그 폼. 그사이 그 건이 화면에서 사라졌으면 없다(다른 건의 폼에는 채우지 않는다) */
function formOf(rec: Rec): HTMLFormElement | undefined {
  const forms = posts();
  return forms[pickForm(forms.map((f) => ({ id: idOf(f), sig: sigOf(f) })), rec)];
}

function snapshot(form: HTMLFormElement): Rec {
  const fields: Field[] = [];
  each(form, (el, key, type) => {
    if (SKIP.has(type)) return;
    if (type === "checkbox" || type === "radio") fields.push([key, el.value, (el as HTMLInputElement).checked]);
    else fields.push([key, el.value, null]);
  });
  const once = onceInput(form)?.value || undefined;
  return { path: location.pathname, idx: posts().indexOf(form), sig: sigOf(form), id: idOf(form), fields, at: Date.now(), once };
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

/**
 * 한 번 채운다. changed: 무엇이든 바꿨나.
 * missing: 아직 못 채운 칸 수. 칸이 아직 안 생겼거나, 고르는 칸에 그 값의 선택지가 아직 없어 값이 들어가지 않은 것(폼이 없으면 전부).
 */
function restoreOnce(rec: Rec): { changed: boolean; missing: number } {
  const form = formOf(rec);
  if (!form) return { changed: false, missing: rec.fields.length };
  const once = onceInput(form);
  if (once && rec.once) once.value = rec.once;
  let changed = false;
  const saved = new Map(rec.fields.map((f) => [f[0], f]));
  const seen = new Set<string>();
  let unset = 0;
  each(form, (el, key, type) => {
    const f = saved.get(key);
    if (!f) return;
    seen.add(key);
    if (SKIP.has(type) || el.disabled) return;
    if (type === "checkbox" || type === "radio") {
      const box = el as HTMLInputElement;
      if (box.checked !== f[2]) {
        box.checked = !!f[2];
        changed = true;
      }
    } else if (el.value !== f[1]) {
      setValue(el, f[1]);
      changed = true;
      if (el.value !== f[1]) unset++;
    }
  });
  // 되살린 값은 아직 저장되지 않은 내용이다: 떠날까요 보호가 이 폼을 적던 중으로 센다
  if (changed) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: form }));
  return { changed, missing: saved.size - seen.size + unset };
}

let stopRestore: (() => void) | null = null;
/**
 * 적던 내용을 다시 채운다. 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기고, 줄 수를 되살리는 표는 칸이 늦게 생기므로
 * 화면이 바뀔 때마다(MutationObserver) 다시 채운다. 시간 간격으로 짐작하지 않는다(느린 기기에서 늦게 생긴 줄이 빠졌다).
 * 멈추는 때: 저장해 둔 칸이 모두 생겼다 · 사용자가 직접 누르거나 쓰기 시작했다 · 다른 화면으로 옮겼다.
 */
function restore(rec: Rec) {
  stopRestore?.();
  let off = () => {};
  const observer = new MutationObserver(() => run());
  const stop = () => {
    observer.disconnect();
    off();
    if (stopRestore === stop) stopRestore = null;
  };
  function run() {
    if (location.pathname !== rec.path || restoreOnce(rec).missing === 0) stop();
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
    return listen([
      [window, "submit", onSubmit, true],
      [window, "change", onChange],
    ]);
  }, []);

  useEffect(() => {
    document.querySelectorAll<HTMLFormElement>("form[data-busy]").forEach((f) => delete f.dataset.busy);
    rememberList(pathname, query);
    const q = new URLSearchParams(query);
    const hasErr = q.has("error");
    const hasMsg = q.has("msg");

    if (pathname === "/login") {
      const mine = load(KEY_LOGIN);
      if (mine && hasErr) restore(mine);
      store(KEY_LOGIN, null);
      const rec = load(KEY);
      if (rec && !rec.viaLogin) store(KEY, { ...rec, viaLogin: true });
    } else {
      const rec = load(KEY);
      if (rec) {
        // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다(오류 화면이 retry 표시를 남긴다). 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 폼이 돌아오면 채운다
        const waiting = !!rec.retry && pathname === rec.path && !formOf(rec);
        if (!waiting) {
          if (pathname === rec.path && !hasMsg && (hasErr || rec.viaLogin || rec.retry)) restore(rec);
          store(KEY, null);
        }
      }
    }
  }, [pathname, query]);

  return null;
}
