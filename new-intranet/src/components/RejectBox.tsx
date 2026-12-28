"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * 누르면 단추 바로 아래에 작은 창이 뜨는 details. summary 다음의 한 칸이 창이다. 표 칸(td) 안에서는 창을 화면 기준(position: fixed)으로 띄운다.
 * 반려 사유 창(RejectBox)과 목록의 「대기」(Turn)가 같이 쓴다. 표 틀(.tbl-wrap)의 넘침 자르기 밖에 그려지므로 마지막 줄에서 열어도 잘리지 않는다.
 * 아래 공간이 모자라면 단추 위로 띄우고, 스크롤·화면 폭이 바뀌면 단추를 따라간다. 휴대폰 폭의 모양은 CSS 가 맡는다.
 */
export function FloatDetails({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const place = () => {
      const s = d.querySelector("summary");
      const box = d.querySelector<HTMLElement>(":scope > summary + *");
      if (!s || !box || getComputedStyle(box).position !== "fixed") return;
      const r = s.getBoundingClientRect();
      const w = box.offsetWidth, h = box.offsetHeight, gap = 2, pad = 8;
      const below = r.bottom + gap;
      const top = below + h > innerHeight - pad && r.top - gap - h >= pad ? r.top - gap - h : below;
      const left = Math.min(Math.max(pad, r.right - w), innerWidth - w - pad);
      d.style.setProperty("--pop-top", `${Math.round(top)}px`);
      d.style.setProperty("--pop-left", `${Math.round(left)}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    const box = d.querySelector(":scope > summary + *");
    if (box) ro.observe(box);
    addEventListener("scroll", place, { capture: true, passive: true });
    addEventListener("resize", place);
    return () => {
      ro.disconnect();
      removeEventListener("scroll", place, { capture: true });
      removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <details ref={ref} className={className} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}

/** 반려 단추와 사유 창 */
export const RejectBox = ({ children }: { children: ReactNode }) => <FloatDetails className="reject">{children}</FloatDetails>;
