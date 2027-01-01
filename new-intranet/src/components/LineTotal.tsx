"use client";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { fmtAmount } from "@/lib/money";
import { isLoss, lineTotals, moneyCls, rateText } from "@/lib/rules";

/**
 * 표의 합계에 아직 저장하지 않은 것까지 더한다. 줄(LineCells·NewLineRows)이 저장된 값과의 차이를 알리고, 합계는 그 차이만 더한다.
 * 예전엔 저장된 값만 더해, 실행가를 채우는 동안 줄의 매출이익은 바뀌는데 아래 합계와 수익률은 저장해야 바뀌었다.
 */
type Diff = { expect: number; execute: number };
const diffs = new Map<object, Diff>();
const NONE: Diff[] = [];
let list = NONE;
const subs = new Set<() => void>();
const put = (k: object, d: Diff | null) => {
  if (d) diffs.set(k, d); else if (!diffs.delete(k)) return;
  list = [...diffs.values()];
  subs.forEach((f) => f());
};
export function useLineDiff(d: Diff | null) {
  const key = useRef<object>(null);
  const expect = d?.expect ?? 0, execute = d?.execute ?? 0;
  useLayoutEffect(() => {
    if (!expect && !execute) return;
    const k = (key.current ??= {});
    put(k, { expect, execute });
    return () => put(k, null);
  }, [expect, execute]);
}

/** 실행가 표의 합계 줄. expect·execute: 저장된 합계 */
export function LineTotal({ expect, execute, note }: Diff & { note: string }) {
  const now = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => list, () => NONE);
  const t = lineTotals([{ quo_expect: expect, quo_execute: execute }, ...now.map((d) => ({ quo_expect: d.expect, quo_execute: d.execute }))]);
  return (
    <tr className={`total${Math.max(t.expect, t.execute) >= 1e9 ? " huge" : ""}`}>
      <td colSpan={6} className="m-title">합계{note}{now.length > 0 && <span className="chip warn"> 저장 전</span>}</td><td className={`n ${moneyCls(t.expect, t.execute) ?? ""}`} data-l="견적가">{fmtAmount(t.expect)}</td><td className="n" data-l="실행가">{fmtAmount(t.execute)}</td><td className="n" data-l="매출이익">{fmtAmount(t.expect - t.execute)}</td>
      {/* 실행가를 아직 입력하지 않았으면 수익률은 정해지지 않았다: 100% 로 보이지 않게 */}
      <td colSpan={4} className={isLoss(t.expect, t.execute) ? "loss" : undefined}>수익률 {rateText(t.expect, t.execute)}</td>
    </tr>
  );
}
