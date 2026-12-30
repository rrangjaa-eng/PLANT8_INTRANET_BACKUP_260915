"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { pageZoom } from "@/lib/pageZoom";

/**
 * 까닭이 딸린 표시(「팀장 없음」·「업체명 없음」·「실행가와 다름」 등). 누르면 바로 아래에 까닭을 펼친다.
 * 예전에는 까닭이 풍선 글(title)에만 있어 마우스를 올려야 보였고 휴대폰에서는 볼 방법이 없었다. 까닭이 있는 표시는 모두 이것을 쓴다(tests/why.test.ts).
 * 까닭 상자는 몸(body) 바로 아래에 화면 기준으로 띄워, 옆으로 미는 표 틀에 잘리지 않는다. 바깥을 누르거나 Esc·스크롤이면 닫힌다.
 * 한 번에 하나만 열린다: 다른 표시를 열거나 키보드로 다른 곳에 가면 앞의 것은 닫힌다. 긴 까닭은 상자 안에서 스크롤하고(위·아래 화살표도 된다) 그 스크롤로는 닫히지 않는다.
 */
let closeOpen: (() => void) | null = null;

const PAD = 8, GAP = 4;
/** 까닭 상자의 위 자리와 최대 높이: 아래에 다 들어가면 아래, 위에 다 들어가면 위, 둘 다 모자라면 넓은 쪽에 그 높이만큼 */
export function whyPlace(btn: { top: number; bottom: number }, height: number, screen: number): { top: number; max: number } {
  const below = screen - PAD - (btn.bottom + GAP), above = btn.top - GAP - PAD;
  const down = height <= below || (height > above && below >= above);
  const max = Math.max(0, down ? below : above);
  return { top: down ? btn.bottom + GAP : btn.top - GAP - Math.min(height, max), max };
}

export function Why({ text, className, children }: { text: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const b = btn.current, p = box.current;
    if (!open || !b || !p) return;
    const z = pageZoom(), r = b.getBoundingClientRect(), { top, max } = whyPlace(r, p.offsetHeight * z, innerHeight);
    p.style.maxHeight = `${Math.floor(max / z)}px`;
    p.style.top = `${Math.round(top / z)}px`;
    p.style.left = `${Math.round(Math.max(PAD, Math.min(r.left, innerWidth - p.offsetWidth * z - PAD)) / z)}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    closeOpen?.();
    closeOpen = close;
    const inBox = (e: Event) => e.target instanceof Node && !!box.current?.contains(e.target);
    const out = (e: Event) => {
      if (!inBox(e) && !(e.target instanceof Node && btn.current?.contains(e.target))) close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      const p = box.current, step = e.key === "ArrowDown" ? 38 : e.key === "ArrowUp" ? -38 : 0;
      if (!step || !p || p.scrollHeight <= p.clientHeight) return;
      e.preventDefault();
      p.scrollBy({ top: step });
    };
    const scrolled = (e: Event) => !inBox(e) && close();
    addEventListener("pointerdown", out);
    addEventListener("keydown", esc);
    addEventListener("focusin", out);
    addEventListener("scroll", scrolled, { capture: true, passive: true });
    addEventListener("resize", close);
    return () => {
      if (closeOpen === close) closeOpen = null;
      removeEventListener("pointerdown", out);
      removeEventListener("focusin", out);
      removeEventListener("keydown", esc);
      removeEventListener("scroll", scrolled, { capture: true });
      removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button ref={btn} type="button" className={`why${className ? ` ${className}` : ""}`} title={open ? undefined : text} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen((o) => !o)}>
        {children}
      </button>
      {open && createPortal(<span ref={box} id={id} role="note" className="why-box noprint">{text}</span>, document.body)}
    </>
  );
}
