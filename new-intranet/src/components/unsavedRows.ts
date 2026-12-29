"use client";
import { useLayoutEffect, useSyncExternalStore } from "react";

/** 실행가 표에서 저장하지 않은 줄(고친 줄·적은 새 줄)의 수. 줄이 스스로 더하고 빼며, 「일괄 저장」 단추가 읽는다 */
let count = 0;
const subs = new Set<() => void>();
const add = (n: number) => { count += n; subs.forEach((f) => f()); };

/** 저장하지 않은 동안만 센다. 저장되거나, 처음 값으로 되돌리거나, 줄이 화면에서 빠지면 저절로 준다 */
export function useUnsavedRow(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    add(1);
    return () => add(-1);
  }, [on]);
}

export const useUnsavedCount = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => count, () => 0);
