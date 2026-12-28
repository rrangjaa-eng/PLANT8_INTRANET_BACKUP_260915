"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { REFILLED } from "./ActionForm";

/**
 * 반려 단추와 사유 창(details.reject). 표의 결재 칸(td.step) 안에서 열면 사유 창을 화면 기준(position: fixed)으로 단추 바로 아래에 띄운다.
 * 표 틀(.tbl-wrap)의 넘침 자르기 밖에 그려지므로 마지막 줄에서 열어도 잘리지 않는다(예전에는 창이 열린 동안 표 아래를 230px 넓혔다).
 * 아래 공간이 모자라면 단추 위로 띄우고, 스크롤·화면 폭이 바뀌면 단추를 따라간다. 휴대폰 폭은 CSS 의 아래쪽 시트가 맡는다.
 */
export function RejectBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const place = () => {
      const s = d.querySelector("summary");
      const box = d.querySelector<HTMLElement>(":scope > form");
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
    const box = d.querySelector(":scope > form");
    if (box) ro.observe(box);
    addEventListener("scroll", place, { capture: true, passive: true });
    addEventListener("resize", place);
    return () => {
      ro.disconnect();
      removeEventListener("scroll", place, { capture: true });
      removeEventListener("resize", place);
    };
  }, [open]);
  // 로그인이 풀렸다 돌아온 화면에서 적던 사유를 다시 채웠으면 창을 연다: 닫힌 채로는 채운 것이 보이지 않는다(5차 검토 17)
  useEffect(() => {
    const onRefill = (e: Event) => {
      const d = ref.current;
      if (d?.contains((e as CustomEvent<HTMLFormElement>).detail)) d.open = true;
    };
    addEventListener(REFILLED, onRefill);
    return () => removeEventListener(REFILLED, onRefill);
  }, []);
  return (
    <details ref={ref} className="reject" onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}
