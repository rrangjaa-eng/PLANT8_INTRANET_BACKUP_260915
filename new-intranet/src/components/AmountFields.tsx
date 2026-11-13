"use client";
import { useState } from "react";

const n = (s: string) => parseInt(s.replace(/[^0-9-]/g, ""), 10) || 0;
const fmt = (v: number) => v.toLocaleString("ko-KR");

/** 단가·수량·일수·실행가 입력과 견적가·차익 미리보기. 저장 때는 서버가 다시 계산한다. */
export function AmountFields(props: {
  withExecute: boolean;
  value?: { price: number; qty: number; days: number; execute: number };
}) {
  const v = props.value;
  const [price, setPrice] = useState(v ? fmt(v.price) : "");
  const [qty, setQty] = useState(v ? fmt(v.qty) : "");
  const [days, setDays] = useState(v ? fmt(v.days) : "1");
  const [exe, setExe] = useState(v ? fmt(v.execute) : "");
  const expect = n(price) * n(qty) * n(days);
  const benefit = expect - n(exe);
  const onNum = (set: (s: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^0-9]/g, "");
    set(raw ? fmt(parseInt(raw, 10)) : "");
  };
  return (
    <>
      <label>단가<input className="num" name="price" value={price} onChange={onNum(setPrice)} inputMode="numeric" size={11} required /></label>
      <label>수량<input className="num" name="qty" value={qty} onChange={onNum(setQty)} inputMode="numeric" size={5} required /></label>
      <label>일수<input className="num" name="days" value={days} onChange={onNum(setDays)} inputMode="numeric" size={4} required /></label>
      <label>견적가<input className="num" value={fmt(expect)} readOnly tabIndex={-1} size={12} /></label>
      {props.withExecute && (
        <>
          <label>실행가<input className="num" name="execute" value={exe} onChange={onNum(setExe)} inputMode="numeric" size={12} /></label>
          <label>차익<input className="num" value={fmt(benefit)} readOnly tabIndex={-1} size={12} /></label>
        </>
      )}
    </>
  );
}
