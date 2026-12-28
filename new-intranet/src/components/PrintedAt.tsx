"use client";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { kstStampDot } from "@/lib/dates";

/** 화면을 만든 때(서버 시각, 밀리초)와 뽑는 사람 */
export type Printed = { at: number; by: string };

/**
 * 인쇄 문서의 「출력일 2026.12.28 22:30 · 홍길동」. 하루에 두 번 뽑아도 어느 것이 나중인지, 누가 뽑았는지 안다.
 * 화면을 열어 둔 채 나중에 인쇄해도 맞도록 인쇄 직전(beforeprint)에 시각을 다시 적는다.
 * 컴퓨터 시계가 틀려도 되게, 서버 시각에 화면을 연 뒤 흐른 시간만 더한다.
 */
export function PrintedAt({ at, by }: Printed) {
  const [now, setNow] = useState(at);
  const from = useRef(0);
  useEffect(() => {
    from.current = performance.now();
    setNow(at);
    const on = () => flushSync(() => setNow(at + performance.now() - from.current));
    window.addEventListener("beforeprint", on);
    return () => window.removeEventListener("beforeprint", on);
  }, [at]);
  return <>출력일 {kstStampDot(new Date(now))}{by ? ` · ${by}` : ""}</>;
}
