"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * 입력 화면 보호 (사용자 결정 2026-11-25).
 *  1) 저장하는 입력 칸에서 엔터는 저장이 아니라 다음 칸으로 옮긴다. 저장은 단추로만 한다.
 *  2) 적고 저장하지 않은 채 다른 화면으로 가거나 창을 닫으면 한 번 묻는다.
 * 검색 상자(GET)와 로그인 화면은 그대로 엔터로 보낸다.
 */
const LEAVE = "저장하지 않은 입력이 있습니다. 이 화면을 떠나면 적은 내용이 사라집니다. 떠날까요?";
const TEXT_SKIP = new Set(["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "image"]);

type El = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const guarded = (form: HTMLFormElement | null): form is HTMLFormElement =>
  !!form && (form.getAttribute("method") ?? "").toLowerCase() !== "get" && location.pathname !== "/login" && form.dataset.enterSubmit === undefined;

function nextField(form: HTMLFormElement, from: Element): El | null {
  const list = Array.from(form.elements).filter((e): e is El => {
    if (e instanceof HTMLInputElement) {
      if (TEXT_SKIP.has(e.type) || e.readOnly) return false;
    } else if (!(e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement)) return false;
    return !(e as El).disabled && (e as HTMLElement).offsetParent !== null;
  });
  const i = list.indexOf(from as El);
  return i >= 0 ? list[i + 1] ?? null : null;
}

export function InputGuard() {
  const pathname = usePathname();
  const query = useSearchParams().toString();

  useEffect(() => {
    const dirty = new Set<HTMLFormElement>();
    const isDirty = () => {
      for (const f of dirty) if (!f.isConnected) dirty.delete(f);
      return dirty.size > 0;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || TEXT_SKIP.has(el.type)) return;
      if (!guarded(el.form)) return;
      e.preventDefault();
      const next = nextField(el.form, el);
      if (next) {
        next.focus();
        if (next instanceof HTMLInputElement && !TEXT_SKIP.has(next.type)) next.select?.();
      }
    };
    const onInput = (e: Event) => {
      if (!e.isTrusted) return; // 되살리기로 채운 값은 사람이 적은 것이 아니다
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
      if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "submit")) return;
      // 묶음 지급요청용 선택 칸처럼 저장과 관계없는 칸은 GET 폼이라 여기서 빠진다
      if (guarded(el.form) && el.form.dataset.nodirty === undefined) dirty.add(el.form);
    };
    const onSubmit = (e: Event) => {
      if (e.target instanceof HTMLFormElement) dirty.delete(e.target);
    };
    // 표의 줄 「저장」은 폼을 보내지 않고 저장한다: 저장하지 않은 줄이 하나도 남지 않으면 그 폼은 떠나도 된다
    const onRowClean = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const form = id ? document.getElementById(id) : null;
      if (form instanceof HTMLFormElement && !document.querySelector(`[data-unsaved="${id}"]`)) dirty.delete(form);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      if (a.dataset.pop !== undefined && !/^p8pop_/.test(window.name)) return; // 팝업으로 여는 링크는 이 화면을 떠나지 않는다
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) return;
      if (!isDirty()) return;
      if (window.confirm(LEAVE)) dirty.clear();
      else {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("keydown", onKey, true);
    window.addEventListener("input", onInput, true);
    window.addEventListener("change", onInput, true);
    window.addEventListener("submit", onSubmit, true);
    window.addEventListener("p8:rowclean", onRowClean);
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("input", onInput, true);
      window.removeEventListener("change", onInput, true);
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("p8:rowclean", onRowClean);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
    // 화면(주소)이 바뀌면 새로 센다: 저장 뒤 같은 화면으로 돌아온 경우도 포함
  }, [pathname, query]);

  return null;
}
