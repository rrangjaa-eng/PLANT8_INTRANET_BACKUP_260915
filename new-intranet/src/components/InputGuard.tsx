"use client";
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { withoutFlash } from "@/lib/flashParams";
import { REFILLED, ROWS, SENT } from "./ActionForm";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { forgetSent, keepOnLeave, leaveRows, rememberSent, rowsKept } from "@/lib/rowKeep";
import { pageHeld, UNSAVED_ATTR, UNSAVED_EVENT, UNSAVED_RECHECK } from "@/lib/unsaved";

/**
 * 입력 화면 보호.
 *  1) 저장하는 입력 칸에서 엔터는 저장이 아니라 다음 칸으로 옮긴다. 저장은 단추로만 한다.
 *  2) 적고 저장하지 않은 채 다른 화면으로 가거나 창을 닫으면 한 번 묻는다.
 * 검색 상자(GET)와 로그인 화면은 그대로 엔터로 보낸다.
 *  3) 브라우저 뒤로·앞으로 가기도 2)와 같이 묻는다. 「취소」하면 있던 화면에 그대로 둔다.
 *  4) 검색·정렬·초기화는 뒤로가기 기록에 남기지 않는다. 뒤로가기는
 *     목록에 오기 전 화면으로 가고, 다른 화면에 갔다가 뒤로 오면 검색한 목록이 그대로 나온다.
 *  5) 뒤로·앞으로 가서 나온 화면의 검색 칸은 그 화면 주소의 조건으로 되돌린다.
 * 저장을 눌렀다고 적던 내용 표시를 바로 지우지 않는다. 저장이 끝나 오류 안내 없이 돌아왔을 때(SENT) 지운다.
 * 오류로 돌아오면 적은 내용은 아직 저장되지 않았으므로 계속 묻고, FormKeeper 가 되살려 채운 폼(REFILLED)도 적던 중으로 센다.
 *  6) 적던 폼이 있거나 서버가 다시 채워 보낸 화면(UnsavedPage)이면 <html> 에 「저장 전」 표시를 달아 인쇄를 막는다 (lib/unsaved).
 */
const LEAVE = "저장하지 않은 입력이 있습니다. 이 화면을 떠나면 적은 내용이 사라집니다. 떠날까요?";
const TEXT_SKIP = new Set(["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "image"]);

const guarded = (form: HTMLFormElement | null): form is HTMLFormElement =>
  !!form && !isGet(form) && location.pathname !== "/login" && form.dataset.enterSubmit === undefined;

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

/** 검색 칸을 지금 주소의 조건(서버가 그린 값)으로 되돌린다. */
function resetFilters() {
  document.querySelectorAll<HTMLFormElement>("form.filters").forEach((f) => isFilter(f) && f.reset());
}

type NavEvent = Event & { navigationType: string; destination: { sameDocument: boolean } };

let first = true;

/** 적던 폼 모음. 바뀔 때마다 「저장 전」 표시(인쇄 막기)를 맞춘다 */
class DirtyForms extends Set<HTMLFormElement> {
  sync() {
    for (const f of this) if (!f.isConnected) super.delete(f);
    const on = this.size > 0 || pageHeld();
    const html = document.documentElement;
    if (on === html.hasAttribute(UNSAVED_ATTR)) return;
    html.toggleAttribute(UNSAVED_ATTR, on);
    window.dispatchEvent(new Event(UNSAVED_EVENT));
  }
  add(f: HTMLFormElement) { super.add(f); this.sync(); return this; }
  delete(f: HTMLFormElement) { const had = super.delete(f); this.sync(); return had; }
  clear() { super.clear(); this.sync(); }
}

export function InputGuard() {
  const pathname = usePathname();
  // 같은 화면인지는 안내 칸(msg·error)을 빼고 본다: 안내를 주소에서 떼었다고 적던 내용 표시를 잃지 않게
  const page = withoutFlash(useSearchParams().toString());
  const router = useRouter();

  useEffect(() => {
    const dirty = new DirtyForms();
    // 이 감시보다 먼저 되살아난 표의 줄(lib/rowKeep.ts)도 적던 중으로 센다
    document.querySelectorAll<HTMLElement>("[data-unsaved]").forEach((el) => {
      const form = el.dataset.unsaved ? document.getElementById(el.dataset.unsaved) : null;
      if (form instanceof HTMLFormElement) dirty.add(form);
    });
    dirty.sync();
    // 뒤로 가기로 새로 읽힌 화면은 브라우저가 옛 글자를 되살려 놓으므로 검색 칸을 주소에 맞춘다
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (first && nav?.type === "back_forward") resetFilters();
    first = false;
    // 이전 작업의 안내를 치운다
    const clearFlash = (sel: string) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.hidden = true));
    const isDirty = () => {
      dirty.sync();
      return dirty.size > 0;
    };

    const onKey = (e: KeyboardEvent) => {
      // Esc: 열려 있는 반려 사유 창을 닫고 「반려」 단추로 돌아간다
      if (e.key === "Escape") {
        const open = document.querySelector<HTMLDetailsElement>("details.reject[open]");
        if (open) {
          open.open = false;
          open.querySelector("summary")?.focus();
        }
        return;
      }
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
      clearFlash('[data-flash="msg"]');
      const el = e.target;
      if (!isEl(el)) return;
      if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "submit")) return;
      // 묶음 지급요청용 선택 칸처럼 저장과 관계없는 칸은 GET 폼이라 여기서 빠진다
      if (guarded(el.form) && el.form.dataset.nodirty === undefined) dirty.add(el.form);
    };
    const leaveOk = () => {
      if (!isDirty()) return true;
      if (!window.confirm(LEAVE)) return false;
      leaveRows();
      dirty.clear();
      return true;
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (!isGet(form)) {
        // 표에 적던 것을 보내기 전에 적어 둔다: 저장되지 않고 돌아오면 되살린다(lib/rowKeep.ts)
        const once = form.elements.namedItem("_once");
        if (!rememberSent({ id: form.getAttribute("id") ?? "", token: once instanceof HTMLInputElement ? once.value : undefined })) {
          // 이 화면에서 앞서 보낸 저장의 답을 기다리는 중이다(TableLock 이 알린다). 보내지 않으므로 FormKeeper 가 단 「보내는 중」 표시도 뗀다
          delete form.dataset.busy;
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
      }
      // 검색(목록 위 조건 칸)은 지금 기록을 바꿔치기해 뒤로가기에 남기지 않는다
      if (e.defaultPrevented || !isFilter(form) || form.hasAttribute("action")) return;
      e.preventDefault();
      if (!leaveOk()) return;
      const data = new FormData(form, e.submitter);
      const q = new URLSearchParams();
      data.forEach((v, k) => typeof v === "string" && q.append(k, v));
      location.replace(location.pathname + "?" + q.toString());
    };
    const onSaved = () => clearFlash("[data-flash]");
    // 표에 저장하지 않은 줄이 남아 있으면 적던 중, 하나도 없으면 떠나도 되는 폼이다. 줄 「수정」은 폼을 보내지 않고 저장하고, 저장 뒤 남은 것을 되살려 채우기도 한다
    const unsavedRows = (form: HTMLFormElement) => !!document.querySelector(`[data-unsaved="${form.getAttribute("id") ?? ""}"]`);
    const onRows = (e: Event) => {
      const form = document.getElementById((e as CustomEvent<string>).detail);
      if (!(form instanceof HTMLFormElement)) return;
      if (unsavedRows(form)) dirty.add(form);
      else dirty.delete(form);
    };
    // 저장 폼의 전송이 끝남: 오류 안내가 떠 있으면 저장되지 않은 것이니 그대로 두고, 아니면 저장된 것이니 지운다
    const onSent = (e: Event) => {
      const form = (e as CustomEvent<HTMLFormElement>).detail;
      if (form.isConnected) forgetSent();
      if (!document.querySelector('[data-flash="error"]:not([hidden])') && !unsavedRows(form)) dirty.delete(form);
    };
    const onRefilled = (e: Event) => {
      const form = (e as CustomEvent<HTMLFormElement>).detail;
      if (guarded(form) && form.dataset.nodirty === undefined) dirty.add(form);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      if (a.dataset.pop !== undefined && !/^p8pop_/.test(window.name)) return; // 팝업으로 여는 링크는 이 화면을 떠나지 않는다
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) return;
      // 정렬 머리글과 「초기화」도 검색과 같이 기록에 남기지 않는다
      const sortLink = !!a.closest("th.sortable");
      const resetLink = !sortLink && isFilter(a.closest("form")) && url.pathname === location.pathname;
      if (!leaveOk()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (url.origin !== location.origin || !(sortLink || resetLink)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (sortLink) router.replace(url.pathname + url.search, { scroll: false });
      else location.replace(url.pathname + url.search);
    };
    // 뒤로·앞으로 가기: 화면이 바뀌기 전에 브라우저가 먼저 알려 주는 navigate 에서 묻는다.
    // (popstate 는 Next 가 화면을 바꾼 뒤에 오므로 쓸 수 없다. navigation 이 없는 옛 브라우저는 묻지 못한다.)
    const onTraverse = (e: NavEvent) => {
      if (e.navigationType !== "traverse" || !e.destination.sameDocument) return; // 다른 문서로 가는 경우는 beforeunload 가 묻는다
      if (!isDirty()) return;
      if (window.confirm(LEAVE)) {
        leaveRows();
        dirty.clear();
      } else if (e.cancelable) e.preventDefault();
    };
    const nv = (window as unknown as { navigation?: EventTarget }).navigation;
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted || nav?.type === "back_forward") resetFilters();
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      // 새 버전이 나와 새로고침하는 것: 표의 줄에 적던 내용은 적어 두었다가 다시 채우므로 묻지 않는다(다른 폼에 적던 것이 있으면 묻는다)
      if ([...dirty].every((f) => rowsKept(f.id))) return;
      e.preventDefault();
      e.returnValue = "";
    };

    return listen([
      [window, "keydown", onKey, true],
      [window, "input", onInput, true],
      [window, "change", onInput, true],
      [window, "submit", onSubmit, true],
      [window, ROWS, onRows],
      [window, "p8:saved", onSaved],
      [window, SENT, onSent],
      [window, REFILLED, onRefilled],
      [window, UNSAVED_RECHECK, () => dirty.sync()],
      [document, "click", onClick, true],
      [window, "beforeunload", onUnload],
      [window, "pagehide", keepOnLeave],
      [nv, "navigate", onTraverse],
      [window, "pageshow", onShow],
    ]);
    // 화면(주소에서 안내 칸을 뺀 것)이 바뀌면 새로 센다. 저장 뒤 같은 화면으로 돌아오면 저장된 폼만 빠지고(onSent) 다른 폼의 적던 내용은 그대로 센다
  }, [pathname, page, router]);

  return null;
}
