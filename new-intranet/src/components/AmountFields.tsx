"use client";
import { useState } from "react";
import { amountInput, tidyAmount, typedAmount, fmtAmount } from "@/lib/money";
import { previewAmounts } from "@/lib/rules";

export { previewAmounts };

const init = (v: number | null | undefined, blank = "") => (v === null || v === undefined ? blank : fmtAmount(v));

/**
 * 견적 줄의 숫자 칸. 읽는 규칙은 lib/money 한 곳에 있다.
 * 단가·실행가는 할인·환불 줄을 위해 마이너스를 받고(MINUS), 수량·일수는 0 이상만 받는다(DIGITS).
 */
export const onDigits = (set: (s: string) => void, neg = false) => (e: React.ChangeEvent<HTMLInputElement>) => set(tidyAmount(e.target.value, neg));
export const DIGITS = amountInput(false);
export const MINUS = amountInput(true);
/** 입력 칸 글자를 숫자로(읽을 수 없으면 0, 저장은 서버가 막는다). 조정 줄 자동 표시처럼 화면에서 부호만 볼 때 쓴다 */
export const typed = (s: string, neg = false) => typedAmount(s, neg) || 0;

/**
 * 단가·수량·일수·실행가 입력과 견적가·차익 미리보기. 저장 때는 서버가 다시 계산한다.
 * bare: 표 안 여러 줄 입력용(라벨 없이 칸만), optional: 빈 줄을 허용
 */
export function AmountFields(props: {
  withExecute: boolean;
  value?: { price: number | null; qty: number | null; days: number | null; execute: number | null };
  bare?: boolean;
  optional?: boolean;
}) {
  const v = props.value;
  const [price, setPrice] = useState(v ? init(v.price) : "");
  const [qty, setQty] = useState(v ? init(v.qty) : "1");
  const [days, setDays] = useState(v ? init(v.days) : "1");
  const [exe, setExe] = useState(v ? init(v.execute) : "");
  const { expect, benefit } = previewAmounts({ price, qty, days, execute: exe });
  const req = !props.optional;
  const cells = [
    { label: "단가", el: <input className="num" name="price" value={price} onChange={onDigits(setPrice, true)} size={11} required={req} {...MINUS} aria-label={props.bare ? "단가" : undefined} /> },
    { label: "수량", el: <input className="num" name="qty" value={qty} onChange={onDigits(setQty)} size={5} required={req} {...DIGITS} aria-label={props.bare ? "수량" : undefined} /> },
    { label: "일수", el: <input className="num" name="days" value={days} onChange={onDigits(setDays)} size={4} required={req} {...DIGITS} aria-label={props.bare ? "일수" : undefined} /> },
    { label: "견적가", el: <input className="num calc" value={fmtAmount(expect)} readOnly tabIndex={-1} size={12} aria-label={props.bare ? "견적가" : undefined} /> },
    ...(props.withExecute
      ? [
          { label: "실행가", el: <input className="num" name="execute" value={exe} onChange={onDigits(setExe, true)} size={12} {...MINUS} aria-label={props.bare ? "실행가" : undefined} /> },
          { label: "차익", el: <input className="num calc" value={fmtAmount(benefit)} readOnly tabIndex={-1} size={12} aria-label={props.bare ? "차익" : undefined} /> },
        ]
      : []),
  ];
  if (props.bare) return <>{cells.map((c) => <td key={c.label}>{c.el}</td>)}</>;
  return <>{cells.map((c) => <label key={c.label}>{c.label}{c.el}</label>)}</>;
}
