"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED } from "./ActionForm";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { clearRows, dropOthers } from "@/lib/rowKeep";
import { whoNow } from "@/lib/who";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 * 페이먼트 표의 칸(data-keep-own)은 여기서 적어 두지도 채우지도 않는다. 되살리는 길은 lib/rowKeep.ts 하나다.
 * 적던 사람(who)도 함께 적어, 다른 사람이 로그인하면 채우지 않고 지운다. 로그아웃해도 지운다.
 */
type Field = [name: string, index: number, value: string, checked: boolean | null];
type Rec = {
  path: string; /** 폼 이름(id). 있으면 이 폼만 채운다: 같은 모양 폼이 항목마다 있는 표에서 그사이 항목이 늘거나 줄면 차례(idx)가 밀린다 */ id?: string; idx: number; sig: string; fields: Field[]; at: number; viaLogin?: boolean;
  /** 적던 사람(로그인한 직원 번호). 로그인 화면처럼 모르는 화면에서는 없음 */ who?: string;
  /** 저장 중 연결이 끊겨 오류 화면이 떴다: 「다시 시도」로 화면이 돌아오면 채운다 */ retry?: boolean;
  /**
   * 보낼 때의 두 번 눌림 방지 표(Once). 화면을 다시 그리면 표가 새로 생기므로, 다시 채울 때 보낸 표로 되돌린다:
   * 첫 전송이 저장됐는데 응답만 끊긴 것이면 서버가 같은 표를 알아보고 두 번 저장하지 않는다.
   * 첫 전송이 실패했으면 그 표는 저장과 함께 되돌아가 다시 쓸 수 있다(lib/once.ts).
   */
  once?: string;
  /** 보낼 때의 겹침 확인 숨은 칸(이 화면을 열 때의 자료 지문) */ marks?: [name: string, index: number, value: string][];
  /** 새 버전 탓에 끊겼다: 되살릴 때 지문까지 되돌린다. 새로고침한 화면의 새 지문이면 그사이 다른 사람이 고친 것을 모르고 덮는다 */ stale?: boolean;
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

function each(form: HTMLFormElement, fn: (el: El, index: number, type: string) => void) {
  const count: Record<string, number> = {};
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    if (el.closest("[data-keep-own]")) continue; // 페이먼트 표의 칸은 lib/rowKeep.ts 가 맡는다
    const i = (count[el.name] = (count[el.name] ?? -1) + 1);
    fn(el, i, el instanceof HTMLInputElement ? el.type : "");
  }
}
/** 겹침 확인 숨은 칸 이름(tests/row-keep.test.ts 가 화면의 숨은 칸과 견준다) */
export const MARK = /^(_ver|_seen|_line_sum|_payee_company|was(_\d+)?)$/;
function marks(form: HTMLFormElement) {
  const count: Record<string, number> = {};
  return Array.from(form.elements).flatMap((el) => {
    if (!(el instanceof HTMLInputElement) || el.type !== "hidden" || !MARK.test(el.name)) return [];
    const index = (count[el.name] = (count[el.name] ?? -1) + 1);
    return [{ el, index }];
  });
}
const posts = () => Array.from(document.forms).filter((f) => !isGet(f));
/** form.id 로 읽지 않는다: 이름이 id 인 칸(로그인 아이디)이 있으면 그 칸이 나온다 */
const idOf = (form: HTMLFormElement) => form.getAttribute("id") || undefined;
const sigOf = (form: HTMLFormElement) => {
  const names = new Set<string>();
  each(form, (el) => names.add(el.name));
  return [...names].sort().join(",");
};

function snapshot(form: HTMLFormElement): Rec {
  const fields: Field[] = [];
  each(form, (el, i, type) => {
    if (SKIP.has(type)) return;
    if (type === "checkbox" || type === "radio") fields.push([el.name, i, el.value, (el as HTMLInputElement).checked]);
    else fields.push([el.name, i, el.value, null]);
  });
  const once = onceInput(form)?.value || undefined;
  return { path: location.pathname, who: whoNow() || undefined, id: idOf(form), idx: posts().indexOf(form), sig: sigOf(form), fields, at: Date.now(), once, marks: marks(form).map(({ el, index }) => [el.name, index, el.value]) };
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
  const forms = posts();
  const form = rec.id ? forms.find((f) => idOf(f) === rec.id)
    : forms[rec.idx] && sigOf(forms[rec.idx]) === rec.sig ? forms[rec.idx] : forms.find((f) => sigOf(f) === rec.sig);
  if (!form) return { changed: false, missing: rec.fields.length };
  const once = onceInput(form);
  if (once && rec.once) once.value = rec.once;
  if (rec.stale)
    for (const { el, index } of marks(form)) {
      const m = rec.marks?.find((x) => x[0] === el.name && x[1] === index);
      if (m) el.value = m[2];
    }
  let changed = false;
  const saved = new Map(rec.fields.map((f) => [`${f[0]}#${f[1]}`, f]));
  const seen = new Set<string>();
  let unset = 0;
  each(form, (el, i, type) => {
    const key = `${el.name}#${i}`;
    const f = saved.get(key);
    if (!f) return;
    seen.add(key);
    if (SKIP.has(type) || el.disabled) return;
    if (type === "checkbox" || type === "radio") {
      const box = el as HTMLInputElement;
      if (box.value === f[2] && box.checked !== f[3]) {
        box.checked = !!f[3];
        changed = true;
      }
    } else if (el.value !== f[2]) {
      setValue(el, f[2]);
      changed = true;
      if (el.value !== f[2]) unset++;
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

/** 이 화면에서 보낸 폼의 내용이 적혀 있는가(저장 공간을 못 쓰는 브라우저면 거짓). 오류 화면의 안내가 쓴다 */
export const keptForm = () => load(KEY)?.path === location.pathname;

/** 오류 화면(components/OopsBody)이 부른다: 저장하던 중 연결이 끊겼으면 「다시 시도」로 폼이 돌아올 때 채우도록 표시한다 */
export function markRetry() {
  const rec = load(KEY);
  if (rec && rec.path === location.pathname && !rec.retry) store(KEY, { ...rec, retry: true });
}

/**
 * 오류 화면이 부른다: 새 버전 탓에 끊긴 저장이다. 채울 때 겹침 확인 지문도 보낸 때의 것으로 되돌린다.
 * 저장이 실은 끝났으면 다시 저장할 때 겹침 안내가 나올 뿐이지만, 되돌리지 않으면 남이 고친 것을 말없이 덮는다
 */
export function markStale() {
  const rec = load(KEY);
  if (rec && rec.path === location.pathname) store(KEY, { ...rec, retry: true, stale: true });
}

/** 적어 둔 입력을 모두 버린다: 자료가 통째로 바뀌어 같은 번호가 다른 자료일 수 있다(DataEpoch) */
export function forgetKept() {
  store(KEY, null);
  clearRows();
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
      // 적어 둘 칸이 없는 폼이어도 앞서 보낸 폼의 것은 치운다: 마지막에 보낸 것만 되살린다
      store(location.pathname === "/login" ? KEY_LOGIN : KEY, rec.fields.length ? rec : null);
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
      // 돌아갈 곳도 만료·오류 안내도 없는 로그인 화면은 로그아웃한 것이다: 적어 둔 것을 모두 지운다. 로그인이 풀린 것이면 남겨 같은 사람에게 되살린다
      if (!query) {
        store(KEY, null);
        clearRows();
      }
      const rec = load(KEY);
      if (rec && !rec.viaLogin) store(KEY, { ...rec, viaLogin: true });
    } else {
      dropOthers();
      let rec = load(KEY);
      const who = whoNow();
      if (rec?.who && who && rec.who !== who) {
        store(KEY, null);
        rec = null;
      }
      if (rec) {
        // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다(오류 화면이 retry 표시를 남긴다). 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 폼이 돌아오면 채운다
        const waiting = !!rec.retry && pathname === rec.path && !posts().some((f) => sigOf(f) === rec.sig);
        if (!waiting) {
          if (pathname === rec.path && !hasMsg && (hasErr || rec.viaLogin || rec.retry)) restore(rec);
          store(KEY, null);
        }
      }
    }
  }, [pathname, query]);

  return null;
}
