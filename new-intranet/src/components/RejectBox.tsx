"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * 누르면 단추 바로 아래에 작은 창이 뜨는 details. summary 다음의 한 칸이 창이다. 표 안이든 밖이든 창을 화면 기준(position: fixed)으로 띄운다.
 * 반려 사유 창(RejectBox)과 목록의 「대기」(Turn)가 같이 쓴다. 표 틀(.tbl-wrap)의 넘침 자르기 밖에 그려지므로 마지막 줄에서 열어도 잘리지 않는다.
 * 아래 공간이 모자라면 단추 위로 띄우고, 스크롤·화면 폭·「크게 보기」·메뉴 접기·줄 정렬로 단추 자리가 바뀌면 따라간다. 휴대폰 폭의 모양은 CSS 가 맡는다.
 * 적던 사유를 다시 채우면 FormKeeper(unfold)가 연다.
 */
export function FloatDetails({ className, focus = false, children }: { className: string; /** 열면 첫 칸으로 초점을 옮긴다 */ focus?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const place = () => {
      const s = d.querySelector("summary");
      const box = d.querySelector<HTMLElement>(":scope > summary + *");
      if (!s || !box || getComputedStyle(box).position !== "fixed") return;
      // PC 화면은 화면 틀을 통째로 확대한다(zoom: 기본 배율·「크게 보기」): getBoundingClientRect·innerWidth 는 확대된 화면 좌표, top·left 는 확대 전 좌표라
      // 재는 것은 모두 화면 좌표로 하고 적을 때만 확대율로 나눈다
      const r = s.getBoundingClientRect(), b = box.getBoundingClientRect();
      const zoom = b.width / box.offsetWidth || 1;
      const w = b.width, h = b.height, gap = 2, pad = 8;
      const below = r.bottom + gap;
      const top = below + h > innerHeight - pad && r.top - gap - h >= pad ? r.top - gap - h : below;
      const edge = Math.max(0, d.closest("main")?.getBoundingClientRect().left ?? 0); // 왼쪽 메뉴 뒤로 들어가지 않게 본문의 왼쪽 끝부터
      const left = Math.min(Math.max(edge + pad, r.right - w), innerWidth - w - pad);
      d.style.setProperty("--pop-top", `${Math.round(top / zoom)}px`);
      d.style.setProperty("--pop-left", `${Math.round(left / zoom)}px`);
    };
    for (const a of d.closest("tr")?.getAnimations() ?? []) a.finish(); // 올라오는 중인 줄(RiseRows)에서 열면 제자리에서 잰다
    place();
    // 다른 칸에 입력하는 중에 열린 것(적던 사유 되채우기)이면 초점을 뺏지 않는다
    const at = document.activeElement;
    if (focus && (!at || at === document.body || at === d.querySelector("summary"))) d.querySelector<HTMLElement>("form :is(select, textarea, input:not([type=hidden]))")?.focus({ preventScroll: true });
    const ro = new ResizeObserver(place);
    const box = d.querySelector(":scope > summary + *");
    if (box) ro.observe(box);
    const around = d.closest("table, main");
    if (around) ro.observe(around); // 메뉴를 접고 펴거나 「크게 보기」를 누르면 둘레의 폭이 바뀌어 단추가 옮겨 간다
    const mo = new MutationObserver(place); // 정렬하면 표 크기는 그대로인 채 줄만 옮겨 간다
    const body = d.closest("tbody");
    if (body) mo.observe(body, { childList: true });
    addEventListener("scroll", place, { capture: true, passive: true });
    addEventListener("resize", place);
    return () => {
      ro.disconnect();
      mo.disconnect();
      removeEventListener("scroll", place, { capture: true });
      removeEventListener("resize", place);
    };
  }, [open, focus]);
  return (
    <details ref={ref} className={className} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}

/** 반려 단추와 사유 창. 열면 바로 사유를 고를 수 있게 첫 칸에 초점이 간다 */
export const RejectBox = ({ children }: { children: ReactNode }) => <FloatDetails className="reject" focus>{children}</FloatDetails>;
