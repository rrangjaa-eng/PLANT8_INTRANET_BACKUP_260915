"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 까닭이 딸린 표시(「팀장 없음」·「업체명 없음」·「실행가와 다름」 등). 누르면 바로 아래에 까닭을 펼친다.
 * 예전에는 까닭이 풍선 글(title)에만 있어 마우스를 올려야 보였고 휴대폰에서는 볼 방법이 없었다. 까닭이 있는 표시는 모두 이것을 쓴다(tests/why.test.ts).
 * 까닭 상자는 몸(body) 바로 아래에 화면 기준으로 띄워, 옆으로 미는 표 틀에 잘리지 않는다. 바깥을 누르거나 Esc·스크롤이면 닫힌다.
 */
export function Why({ text, className, children }: { text: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const b = btn.current, p = box.current;
    if (!open || !b || !p) return;
    const r = b.getBoundingClientRect(), pad = 8, gap = 4;
    const top = r.bottom + gap + p.offsetHeight > innerHeight - pad && r.top - gap - p.offsetHeight >= pad ? r.top - gap - p.offsetHeight : r.bottom + gap;
    p.style.top = `${Math.round(top)}px`;
    p.style.left = `${Math.round(Math.max(pad, Math.min(r.left, innerWidth - p.offsetWidth - pad)))}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const out = (e: Event) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !box.current?.contains(t)) close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("pointerdown", out);
    addEventListener("keydown", esc);
    addEventListener("scroll", close, { capture: true, passive: true });
    addEventListener("resize", close);
    return () => {
      removeEventListener("pointerdown", out);
      removeEventListener("keydown", esc);
      removeEventListener("scroll", close, { capture: true });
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
