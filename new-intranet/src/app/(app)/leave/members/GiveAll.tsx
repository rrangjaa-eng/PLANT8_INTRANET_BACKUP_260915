"use client";
import { useRef } from "react";
import { usePicks } from "@/components/Picks";

/** 여러 직원에게 한 번에 부여하는 창의 「5명 부여」. 창이 곧 확인이라 다시 묻지 않는다. n: 화면이 처음 고른 수 */
export function GiveAllButton({ n: first }: { n: number }) {
  const at = useRef<HTMLSpanElement>(null), { on: n } = usePicks(first, at);
  return <span ref={at}><button className="btn primary" disabled={!n}>{n ? `${n}명 부여` : "부여"}</button></span>;
}
