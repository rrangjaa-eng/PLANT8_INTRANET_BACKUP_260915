"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** 줄이 바뀐 뒤 누름을 받지 않는 시간: 두 번 누르는 사이(0.5초 안팎)보다 조금 길게 */
export const HOLD_MS = 600;

/**
 * 누르면 그 줄이 목록에서 빠지는 표의 몸통. 줄이 바뀐(sig) 직후 잠깐은 누름을 받지 않는다:
 * 확인 창 없이 바로 처리하는 단추를 빠르게 두 번 누르면, 두 번째 누름이 그 자리로 올라온 다음 줄을 정해 버린다.
 */
export function SteadyBody({ sig, children }: { /** 지금 보이는 줄들 */ sig: string; children: ReactNode }) {
  const was = useRef(sig);
  const until = useRef(0);
  useEffect(() => {
    if (was.current === sig) return;
    was.current = sig;
    until.current = Date.now() + HOLD_MS;
  }, [sig]);
  return (
    <tbody onClickCapture={(e) => { if (Date.now() < until.current) { e.preventDefault(); e.stopPropagation(); } }}>
      {children}
    </tbody>
  );
}
