"use client";
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * 입력 화면 보호 (사용자 결정 2026-11-25).
 *  1) 저장하는 입력 칸에서 엔터는 저장이 아니라 다음 칸으로 옮긴다. 저장은 단추로만 한다.
 *  2) 적고 저장하지 않은 채 다른 화면으로 가거나 창을 닫으면 한 번 묻는다.
 * 검색 상자(GET)와 로그인 화면은 그대로 엔터로 보낸다.
 *  3) 브라우저 뒤로·앞으로 가기도 2)와 같이 묻는다. 「취소」하면 있던 화면에 그대로 둔다.
 *  4) 검색·정렬·초기화는 뒤로가기 기록에 남기지 않는다(사용자 결정 2026-11-27). 뒤로가기는
 *     목록에 오기 전 화면으로 가고, 다른 화면에 갔다가 뒤로 오면 검색한 목록이 그대로 나온다.
 *  5) 뒤로·앞으로 가서 나온 화면의 검색 칸은 그 화면 주소의 조건으로 되돌린다.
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

/** 검색 칸을 지금 주소의 조건(서버가 그린 값)으로 되돌린다. */
const isFilter = (f: HTMLFormElement | null): f is HTMLFormElement =>
  !!f && f.classList.contains("filters") && (f.getAttribute("method") ?? "").toLowerCase() === "get";
function resetFilters() {
  document.querySelectorAll<HTMLFormElement>("form.filters").forEach((f) => isFilter(f) && f.reset());
}

type NavEvent = Event & { navigationType: string; destination: { sameDocument: boolean } };

let first = true;

export function InputGuard() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const router = useRouter();

  useEffect(() => {
    const dirty = new Set<HTMLFormElement>();
    // 뒤로 가기로 새로 읽힌 화면은 브라우저가 옛 글자를 되살려 놓으므로 검색 칸을 주소에 맞춘다
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (first && nav?.type === "back_forward") resetFilters();
    first = false;
    const isDirty = () => {
      for (const f of dirty) if (!f.isConnected) dirty.delete(f);
      return dirty.size > 0;
    };

    const onKey = (e: KeyboardEvent) => {
      // Esc: 열려 있는 반려 사유 창을 닫고 「반려」 단추로 돌아간다 (U-19)
      if (e.key === "Escape") {
        // 결재 대기처럼 표와 카드를 둘 다 그려 둔 화면에서는 지금 보이는 창만 닫고, 숨은 쪽에 열린 채 남은 창은 조용히 닫는다
        const all = Array.from(document.querySelectorAll<HTMLDetailsElement>("details.reject[open]"));
        const open = all.find((d) => d.getClientRects().length > 0);
        for (const d of all) if (d !== open) d.open = false;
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
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
      if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "submit")) return;
      // 같은 값을 두 곳에 그린 칸(결재 대기의 표와 카드 지급예정일)은 한쪽에 적은 값을 다른 쪽에도 넣어, 화면 폭이 바뀌어도 적던 날짜가 이어진다
      if (el instanceof HTMLInputElement && el.dataset.twin)
        document.querySelectorAll<HTMLInputElement>(`input[data-twin="${el.dataset.twin}"]`).forEach((t) => t !== el && (t.value = el.value));
      // 묶음 지급요청용 선택 칸처럼 저장과 관계없는 칸은 GET 폼이라 여기서 빠진다
      if (guarded(el.form) && el.form.dataset.nodirty === undefined) dirty.add(el.form);
    };
    const leaveOk = () => {
      if (!isDirty()) return true;
      if (!window.confirm(LEAVE)) return false;
      dirty.clear();
      return true;
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      dirty.delete(form);
      // 검색(목록 위 조건 칸)은 지금 기록을 바꿔치기해 뒤로가기에 남기지 않는다
      if (e.defaultPrevented || !isFilter(form) || form.hasAttribute("action")) return;
      e.preventDefault();
      if (!leaveOk()) return;
      const data = new FormData(form, e.submitter);
      const q = new URLSearchParams();
      data.forEach((v, k) => typeof v === "string" && q.append(k, v));
      location.replace(location.pathname + "?" + q.toString());
    };
    // 표의 줄 「저장」은 폼을 보내지 않고 저장한다: 저장하지 않은 줄이 하나도 남지 않으면 그 폼은 떠나도 된다
    // 이전 작업의 안내를 치운다 (U-16)
    const clearFlash = (sel: string) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.hidden = true));
    const onSaved = () => clearFlash("[data-flash]");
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
      if (window.confirm(LEAVE)) dirty.clear();
      else if (e.cancelable) e.preventDefault();
    };
    const nv = (window as unknown as { navigation?: EventTarget }).navigation;
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted || nav?.type === "back_forward") resetFilters();
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("keydown", onKey, true);
    window.addEventListener("input", onInput, true);
    window.addEventListener("change", onInput, true);
    window.addEventListener("submit", onSubmit as EventListener, true);
    window.addEventListener("p8:rowclean", onRowClean);
    window.addEventListener("p8:saved", onSaved);
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    nv?.addEventListener("navigate", onTraverse as EventListener);
    window.addEventListener("pageshow", onShow);
    return () => {
      nv?.removeEventListener("navigate", onTraverse as EventListener);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("input", onInput, true);
      window.removeEventListener("change", onInput, true);
      window.removeEventListener("submit", onSubmit as EventListener, true);
      window.removeEventListener("p8:rowclean", onRowClean);
      window.removeEventListener("p8:saved", onSaved);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
    // 화면(주소)이 바뀌면 새로 센다: 저장 뒤 같은 화면으로 돌아온 경우도 포함
  }, [pathname, query, router]);

  return null;
}
