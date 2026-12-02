"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다.
 *  3) 완료·오류 문구를 주소창에서 지워, 새로고침·뒤로가기 때 같은 문구가 다시 뜨지 않게 한다.
 *  4) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 */
type Field = [name: string, index: number, value: string, checked: boolean | null];
type Rec = { path: string; idx: number; sig: string; fields: Field[]; at: number; viaLogin?: boolean; /** 저장 중 연결이 끊겨 오류 화면이 떴다: 「다시 시도」로 화면이 돌아오면 채운다 */ retry?: boolean };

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

type El = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isEl = (e: Element): e is El => e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement;
const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset"]);

function each(form: HTMLFormElement, fn: (el: El, index: number, type: string) => void) {
  const count: Record<string, number> = {};
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    const i = (count[el.name] = (count[el.name] ?? -1) + 1);
    fn(el, i, el instanceof HTMLInputElement ? el.type : "");
  }
}
const posts = () => Array.from(document.forms).filter((f) => (f.getAttribute("method") ?? "").toLowerCase() !== "get");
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
  return { path: location.pathname, idx: posts().indexOf(form), sig: sigOf(form), fields, at: Date.now() };
}

function setValue(el: El, v: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** 한 번 채운다. 무엇이든 바꿨으면 true */
function restoreOnce(rec: Rec): boolean {
  const forms = posts();
  const form = forms[rec.idx] && sigOf(forms[rec.idx]) === rec.sig ? forms[rec.idx] : forms.find((f) => sigOf(f) === rec.sig);
  if (!form) return false;
  let changed = false;
  const saved = new Map(rec.fields.map((f) => [`${f[0]}#${f[1]}`, f]));
  each(form, (el, i, type) => {
    const f = saved.get(`${el.name}#${i}`);
    if (!f || SKIP.has(type) || el.disabled) return;
    if (type === "checkbox" || type === "radio") {
      const box = el as HTMLInputElement;
      if (box.value === f[2] && box.checked !== f[3]) {
        box.checked = !!f[3];
        changed = true;
      }
    } else if (el.value !== f[2]) {
      setValue(el, f[2]);
      changed = true;
    }
  });
  return changed;
}
/**
 * 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기므로 몇 번에 걸쳐 채운다.
 * 마지막 차례에 채운 것이 있으면(줄 수를 되살리는 표처럼 칸이 늦게 생긴 경우) 더 채울 것이 없을 때까지 몇 번 더 본다.
 */
function restore(rec: Rec) {
  for (const ms of [0, 60, 200]) setTimeout(() => restoreOnce(rec), ms);
  let extra = 4;
  const last = () => {
    if (restoreOnce(rec) && extra-- > 0) setTimeout(last, 150);
  };
  setTimeout(last, 500);
}

export function FormKeeper() {
  const pathname = usePathname();
  const search = useSearchParams();
  const query = search.toString();

  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if ((form.getAttribute("method") ?? "").toLowerCase() === "get") return;
      if (form.dataset.busy === "1") {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      form.dataset.busy = "1";
      setTimeout(() => delete form.dataset.busy, 10000);
      if (form.dataset.nokeep !== undefined) return;
      const rec = snapshot(form);
      if (!rec.fields.length) return;
      store(location.pathname === "/login" ? KEY_LOGIN : KEY, rec);
    };
    const onChange = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement) || !e.isTrusted) return;
      const form = el.form;
      if (form && form.classList.contains("filters") && (form.getAttribute("method") ?? "").toLowerCase() === "get") form.requestSubmit();
    };
    window.addEventListener("submit", onSubmit, true);
    window.addEventListener("change", onChange);
    return () => {
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("change", onChange);
    };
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
        // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다(오류 화면이 retry 표시를 남긴다). 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 폼이 돌아오면 채운다 (U-18)
        const waiting = !!rec.retry && pathname === rec.path && !posts().some((f) => sigOf(f) === rec.sig);
        if (!waiting) {
          if (pathname === rec.path && !hasMsg && (hasErr || rec.viaLogin || rec.retry)) restore(rec);
          store(KEY, null);
        }
      }
    }

    // 저장 뒤 화면 이동은 주소가 조금 늦게 바뀌므로, 잠깐 뒤에 지금 주소를 보고 문구를 뗀다
    const strip = () => {
      const now = new URLSearchParams(location.search);
      if (!now.has("msg") && !now.has("error")) return;
      now.delete("msg");
      now.delete("error");
      const s = now.toString();
      window.history.replaceState(window.history.state, "", location.pathname + (s ? `?${s}` : "") + location.hash);
    };
    const timers = hasErr || hasMsg ? [setTimeout(strip, 80), setTimeout(strip, 600)] : [];
    return () => timers.forEach(clearTimeout);
  }, [pathname, query]);

  return null;
}
