"use client";
import { useEffect, useRef } from "react";
import { pageZoom } from "@/lib/pageZoom";

/**
 * 결재 대기에서 승인·반려한 줄이 빠지면 아래 줄이 그 자리로 부드럽게 올라온다(한 줄이 사라진 것을 눈으로 따라가게).
 * 자료나 순서는 건드리지 않는다: 단추를 누를 때 줄 자리를 적어 두고, 줄이 빠진 뒤 남은 줄을 앞 자리에서 새 자리로 움직이기만 한다.
 * 빠진 줄이 없으면(승인이 실패한 뒤 정렬) 움직이지 않고, 다른 줄의 반려 창이 열려 있으면 움직이지 않는다: 창(position: fixed)이 움직이는 줄 안에 갇혀 튄다.
 */
export function RiseRows() {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = mark.current?.parentElement;
    if (!root) return;
    let was = new Map<Element, number>();
    // 표 안에서의 자리(translateY 에 적을 배율 전 좌표): 위에 완료 안내가 떠서 표째 밀린 것은 세지 않는다
    const top = (tr: Element) => (tr.getBoundingClientRect().top - (tr.parentElement?.getBoundingClientRect().top ?? 0)) / pageZoom();
    const note = () => {
      was = new Map([...root.querySelectorAll("tbody > tr")].map((tr) => [tr, top(tr)]));
    };
    const mo = new MutationObserver((list) => {
      if (!was.size || !list.some((m) => [...m.removedNodes].some((n) => n instanceof HTMLTableRowElement))) return;
      const gone = [...was.keys()].some((tr) => !tr.isConnected);
      const moved = [...was].filter(([tr]) => tr.isConnected).map(([tr, y]) => [tr, y - top(tr)] as const);
      was = new Map();
      if (!gone || root.querySelector("details[open]")) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      for (const [tr, d] of moved) if (d > 0) tr.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" });
    });
    root.addEventListener("submit", note, true);
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener("submit", note, true);
      mo.disconnect();
    };
  }, []);
  return <span ref={mark} hidden />;
}
