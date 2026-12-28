"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { REFILLED } from "./ActionForm";

/**
 * 누르면 단추 바로 아래에 작은 창이 뜨는 details. summary 다음의 한 칸이 창이다. 표 칸(td) 안에서는 창을 화면 기준(position: fixed)으로 띄운다.
 * 반려 사유 창(RejectBox)과 목록의 「대기」(Turn)가 같이 쓴다. 표 틀(.tbl-wrap)의 넘침 자르기 밖에 그려지므로 마지막 줄에서 열어도 잘리지 않는다.
 * 아래 공간이 모자라면 단추 위로 띄우고, 스크롤·화면 폭·「크게 보기」·메뉴 접기로 단추 자리가 바뀌면 따라간다. 휴대폰 폭의 모양은 CSS 가 맡는다.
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
      // 「크게 보기」는 화면 틀을 통째로 확대한다(zoom): getBoundingClientRect·innerWidth 는 확대된 화면 좌표, top·left 는 확대 전 좌표라
      // 재는 것은 모두 화면 좌표로 하고 적을 때만 확대율로 나눈다
      const r = s.getBoundingClientRect(), b = box.getBoundingClientRect();
      const zoom = b.width / box.offsetWidth || 1;
      const w = b.width, h = b.height, gap = 2, pad = 8;
      const below = r.bottom + gap;
      const top = below + h > innerHeight - pad && r.top - gap - h >= pad ? r.top - gap - h : below;
      const left = Math.min(Math.max(pad, r.right - w), innerWidth - w - pad);
      d.style.setProperty("--pop-top", `${Math.round(top / zoom)}px`);
      d.style.setProperty("--pop-left", `${Math.round(left / zoom)}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    const box = d.querySelector(":scope > summary + *");
    if (box) ro.observe(box);
    const table = d.closest("table");
    if (table) ro.observe(table); // 메뉴를 접고 펴거나 「크게 보기」를 누르면 표 폭이 바뀌어 단추가 옮겨 간다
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
    <details ref={ref} className={className} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}

/** 반려 단추와 사유 창 */
export const RejectBox = ({ children }: { children: ReactNode }) => <FloatDetails className="reject">{children}</FloatDetails>;
