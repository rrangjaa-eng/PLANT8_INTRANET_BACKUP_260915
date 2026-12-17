"use client";
import { useEffect } from "react";

/**
 * 인쇄했다는 사실을 서버에 알린다(「열람」 기록, 다른 분야 V-03). 보이는 것은 없다.
 * 인쇄 단추와 브라우저 인쇄(Ctrl+P)가 모두 거치는 beforeprint 를 본다. 알리지 못해도 인쇄는 그대로 된다.
 */
export function PrintSeen({ note }: { note: () => Promise<void> }) {
  useEffect(() => {
    const on = () => void note().catch(() => {});
    window.addEventListener("beforeprint", on);
    return () => window.removeEventListener("beforeprint", on);
  }, [note]);
  return null;
}
