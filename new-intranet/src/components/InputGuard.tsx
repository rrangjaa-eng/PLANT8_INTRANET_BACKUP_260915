"use client";
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { listCond, withoutFlash } from "@/lib/flashParams";
import { SENT } from "./ActionForm";
import { popsOut } from "./Pop";
import { guarded, isDirty, leaveOk, markDirty, syncDirty, unmarkDirty } from "./dirtyForms";
import { jumpTo } from "./rowArrival";
import { keptForReload } from "./FormKeeper";
import { byHand, dropTakes } from "./dropState";
import { gridKey } from "./gridKeys";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { leaveHeld, UNSAVED_RECHECK } from "@/lib/unsaved";

/**
 * 입력 화면 보호.
 *  1) 저장하는 입력 칸에서 엔터는 저장이 아니라 다음 칸으로 옮긴다. 저장은 단추로만 한다.
 *  2) 적고 저장하지 않은 채 다른 화면으로 가거나 창을 닫으면 한 번 묻는다.
 *  9) 견적 항목을 입력하는 표에서는 ↑·↓ 로 같은 칸의 위·아래 항목으로 옮긴다(gridKeys).
 *  8) 로그아웃(LogoutButton)도 2)와 같이 묻는다(dirtyForms.leaveOk).
 * 검색 상자(GET)와 로그인 화면은 그대로 엔터로 보낸다.
 *  3) 브라우저 뒤로·앞으로 가기도 2)와 같이 묻는다. 「취소」하면 있던 화면에 그대로 둔다.
 *  4) 검색·정렬·초기화는 뒤로가기 기록에 남기지 않는다. 뒤로가기는
 *     목록에 오기 전 화면으로 가고, 다른 화면에 갔다가 뒤로 오면 검색한 목록이 그대로 나온다.
 *     같은 화면 안의 자리(#)로 옮겨 가는 것도 기록에 남기지 않고, 떠나는 것으로 세지 않는다.
 *  5) 뒤로·앞으로 가서 나온 화면의 검색 칸은 그 화면 주소의 조건으로 되돌린다.
 * 저장을 눌렀다고 적던 내용 표시를 바로 지우지 않는다. 저장이 끝나 오류 안내 없이 돌아왔을 때(SENT) 지운다.
 * 오류로 돌아오면 적은 내용은 아직 저장되지 않았으므로 계속 묻고, FormKeeper 가 되살려 채운 폼도 적던 중으로 센다(dirtyForms).
 *  6) 적던 폼이 있거나 서버가 다시 채워 보낸 화면(UnsavedPage)이면 <html> 에 「저장 전」 표시를 달아 인쇄를 막는다 (lib/unsaved).
 *  7) 떠나면 잃는 일을 등록한 부품(증빙 올리는 중 등, lib/unsaved 의 holdLeave)이 있으면 2)·3)과 같은 자리에서 함께 묻는다. 인쇄는 막지 않는다.
 */
const TEXT_SKIP = new Set(["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "image"]);

function nextField(all: Iterable<Element>, from: Element): El | null {
  const list = Array.from(all).filter((e): e is El => {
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

type NavEvent = Event & { navigationType: string; hashChange?: boolean; destination: { sameDocument: boolean } };

let first = true;

// 입력 표의 ↑·↓ 는 펼침 목록(DropList)보다 먼저 받아야 한다: 부품이 서기 전, 이 파일을 읽을 때 단다
if (typeof window !== "undefined") window.addEventListener("keydown", gridKey, true);

export function InputGuard() {
  const pathname = usePathname();
  // 같은 화면인지는 안내 칸(msg·error)을 빼고 본다: 안내를 주소에서 떼었다고 적던 내용 표시를 잃지 않게
  const page = withoutFlash(useSearchParams().toString());
  const router = useRouter();

  useEffect(() => {
    syncDirty();
    // 뒤로 가기로 새로 읽힌 화면은 브라우저가 옛 글자를 되살려 놓으므로 검색 칸을 주소에 맞춘다
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (first && nav?.type === "back_forward") resetFilters();
    first = false;
    // 이전 작업의 안내를 치운다
    const clearFlash = (sel: string) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.hidden = true));

    const onKey = (e: KeyboardEvent) => {
      if (dropTakes(e)) return; // 떠 있는 펼침 목록의 Enter·Esc
      // Esc: 표에 떠 있는 창(반려 사유, 「대기」의 지금 차례)을 닫고 연 단추로 돌아간다
      if (e.key === "Escape") {
        if (document.querySelector("dialog[open]")) return; // 앞에 뜬 창만 닫힌다(브라우저가 닫는다)
        const open = document.querySelector<HTMLDetailsElement>("details:is(.reject, .turn)[open]");
        if (open) {
          open.open = false;
          open.querySelector("summary")?.focus();
        }
        return;
      }
      if (e.key !== "Enter" || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || TEXT_SKIP.has(el.type)) return;
      // 작은 창(AskDialog)의 칸은 어느 폼에도 들지 않는다: 창 안에서 다음 칸으로 옮긴다
      const ask = el.form ? null : el.closest("dialog.ask-dialog");
      if (!ask && !guarded(el.form)) return;
      e.preventDefault();
      const next = nextField(ask ? ask.querySelectorAll("input, select, textarea") : el.form!.elements, el);
      if (next) {
        next.focus();
        if (next instanceof HTMLInputElement && !TEXT_SKIP.has(next.type)) next.select?.();
      }
    };
    const onInput = (e: Event) => {
      if (!byHand(e)) return; // 되살리기로 채운 값은 사람이 적은 것이 아니다
      clearFlash('[data-flash="msg"]');
      const el = e.target;
      if (!isEl(el)) return;
      if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "submit")) return;
      // 묶음 지급요청용 선택 칸처럼 저장과 관계없는 칸은 GET 폼이라 여기서 빠진다
      if (el.form) markDirty(el.form);
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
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
    // 저장 폼의 전송이 끝남: 오류 안내가 떠 있으면 저장되지 않은 것이니 그대로 두고, 아니면 저장된 것이니 지운다
    const onSent = (e: Event) => {
      const form = (e as CustomEvent<HTMLFormElement>).detail;
      if (!document.querySelector('[data-flash="error"]:not([hidden])')) unmarkDirty(form);
    };
    // 표의 줄 「수정」은 폼을 보내지 않고 저장한다: 저장하지 않은 줄이 하나도 남지 않으면 그 폼은 떠나도 된다
    const onRowClean = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const form = id ? document.getElementById(id) : null;
      if (form instanceof HTMLFormElement && !document.querySelector(`[data-unsaved="${id}"]`)) unmarkDirty(form);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      if (a.dataset.pop !== undefined && popsOut()) return; // 새 창으로 여는 링크는 이 화면을 떠나지 않는다
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) {
        // 같은 화면 안의 자리로 가는 링크는 기록에 남기지 않는다: 브라우저가 남긴 기록에는 Next 의 표시가 없어, 다른 화면에 갔다가 뒤로 오면 주소만 바뀌고 화면은 그대로였다
        if (url.hash && a.getAttribute("href")!.startsWith("#") && jumpTo(url.hash)) e.preventDefault();
        return;
      }
      // 정렬 머리글과 「초기화」도 검색과 같이 기록에 남기지 않는다
      const sortLink = !!a.closest("th.sortable");
      const resetLink = !sortLink && isFilter(a.closest("form")) && url.pathname === location.pathname;
      // 검색 칸 밖에서 같은 목록의 조건을 바꾸는 링크(「전체 보기」·「돌아온 내역 보기」)
      const condLink = !sortLink && !resetLink && url.pathname === location.pathname && listCond(url.search) !== listCond(location.search) && [...document.forms].some(isFilter);
      // 적던 것을 버리고 같은 화면을 다시 그리는 링크(페이지 등): 화면만 갈아 끼우면 버린 값이 칸에 남고 「저장 전」 표시만 사라진다
      const dropped = isDirty() && url.pathname === location.pathname;
      // 정렬은 화면을 떠나지 않는다: 적던 내용이 그대로 남으므로 묻지 않는다(5차 검토 16). 다른 쪽으로 넘어간 줄에 적던 것은 FormKeeper 가 글로 남긴다
      if (!sortLink && !leaveOk()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (url.origin !== location.origin || !(sortLink || resetLink || condLink || dropped)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // 조건이 바뀌면 화면을 새로 연다: 화면만 갈아 끼우면 검색 칸(특히 고르는 칸)에 앞 조건이 남아 목록과 어긋난다
      if (condLink || (dropped && !sortLink && !resetLink)) location.assign(url.pathname + url.search);
      else if (sortLink) router.replace(url.pathname + url.search, { scroll: false });
      else location.replace(url.pathname + url.search);
    };
    // 뒤로·앞으로 가기: 화면이 바뀌기 전에 브라우저가 먼저 알려 주는 navigate 에서 묻는다.
    // (popstate 는 Next 가 화면을 바꾼 뒤에 오므로 쓸 수 없다. navigation 이 없는 옛 브라우저는 묻지 못한다.)
    const onTraverse = (e: NavEvent) => {
      if (e.navigationType !== "traverse" || e.hashChange || !e.destination.sameDocument) return; // 같은 화면 안의 자리만 바뀌면 떠나는 것이 아니고, 다른 문서로 가는 경우는 beforeunload 가 묻는다
      if (!leaveOk() && e.cancelable) e.preventDefault();
    };
    const nv = (window as unknown as { navigation?: EventTarget }).navigation;
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted || nav?.type === "back_forward") resetFilters();
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      // 올리던 증빙은 적어 둘 수 없으므로 늘 묻는다
      if (!leaveHeld() && (!isDirty() || keptForReload())) return; // 새 버전 안내를 봤거나 저장의 답을 못 받고 새로고침하는 것: 적던 것은 적어 두었다가 다시 채운다
      e.preventDefault();
      e.returnValue = "";
    };

    const off = listen([
      [window, "keydown", onKey, true],
      [window, "input", onInput, true],
      [window, "change", onInput, true],
      [window, "submit", onSubmit, true],
      [window, "p8:rowclean", onRowClean],
      [window, "p8:saved", onSaved],
      [window, SENT, onSent],
      [window, UNSAVED_RECHECK, syncDirty],
      [document, "click", onClick, true],
      [window, "beforeunload", onUnload],
      [nv, "navigate", onTraverse],
      [window, "pageshow", onShow],
    ]);
    return off;
    // 화면(주소에서 안내 칸을 뺀 것)이 바뀌면 다시 맞춘다. 저장 뒤 같은 화면으로 돌아오면 저장된 폼만 빠지고(onSent) 다른 폼의 적던 내용은 그대로 센다
  }, [pathname, page, router]);

  return null;
}
