"use client";
import { useState } from "react";
import { typedAmount, fmtAmount } from "@/lib/money";
import { previewAmounts } from "@/lib/rules";
import { AmountInput } from "./AmountInput";
import { rowLabel } from "@/lib/form";

export { previewAmounts };

const init = (v: number | null | undefined, blank = "") => (v === null || v === undefined ? blank : fmtAmount(v));

/**
 * 견적 줄의 숫자 칸은 AmountInput 하나로 만든다(읽는 규칙은 lib/money).
 * 단가·실행가는 할인·환불 줄을 위해 마이너스를 받고(neg), 수량·일수는 0 이상만 받는다.
 */
/** 입력 칸 글자를 숫자로(읽을 수 없으면 0, 저장은 서버가 막는다). 조정 줄 자동 표시처럼 화면에서 부호만 볼 때 쓴다 */
export const typed = (s: string, neg = false) => typedAmount(s, neg) || 0;

/** 휴대폰 카드에서 좁게 두는 칸 */
const FEW: Record<string, string | undefined> = { 수량: "few", 일수: "few day" };

/**
 * 단가·수량·일수·실행가 입력과 견적가·차익 미리보기. 저장 때는 서버가 다시 계산한다.
 * row: 표 안 여러 줄 입력용(라벨 없이 칸만). 칸 이름은 「3번째 줄 단가」처럼 줄을 밝힌다. optional: 빈 줄을 허용
 */
export function AmountFields(props: {
  withExecute: boolean;
  value?: { price: number | null; qty: number | null; days: number | null; execute: number | null };
  /** 표 안 한 줄로 그릴 때 그 줄의 이름(예: "3번째"). 없으면 라벨 달린 양식 칸 */
  row?: string;
  optional?: boolean;
}) {
  const v = props.value;
  const [price, setPrice] = useState(v ? init(v.price) : "");
  const [qty, setQty] = useState(v ? init(v.qty) : "1");
  const [days, setDays] = useState(v ? init(v.days) : "1");
  const [exe, setExe] = useState(v ? init(v.execute) : "");
  const { expect, benefit } = previewAmounts({ price, qty, days, execute: exe });
  const req = !props.optional;
  const named = (what: string) => (props.row !== undefined ? rowLabel(props.row, what) : undefined);
  const cells = [
    { label: "단가", el: <AmountInput name="price" value={price} onValue={setPrice} neg size={11} required={req} aria-label={named("단가")} /> },
    { label: "수량", el: <AmountInput name="qty" value={qty} onValue={setQty} size={5} required={req} aria-label={named("수량")} /> },
    { label: "일수", el: <AmountInput name="days" value={days} onValue={setDays} size={4} required={req} aria-label={named("일수")} /> },
    { label: "견적가", el: <input className="num calc" value={fmtAmount(expect)} readOnly tabIndex={-1} size={12} aria-label={named("견적가")} /> },
    ...(props.withExecute
      ? [
          { label: "실행가", el: <AmountInput name="execute" value={exe} onValue={setExe} neg size={12} aria-label={named("실행가")} /> },
          { label: "매출이익", el: <input className="num calc" value={fmtAmount(benefit)} readOnly tabIndex={-1} size={12} aria-label={named("매출이익")} /> },
        ]
      : []),
  ];
  if (props.row !== undefined) return <>{cells.map((c) => <td key={c.label} className={FEW[c.label]} data-l={c.label === "일수" ? "일" : c.label}>{c.el}</td>)}</>;
  return <>{cells.map((c) => <label key={c.label}>{c.label}{c.el}</label>)}</>;
}
