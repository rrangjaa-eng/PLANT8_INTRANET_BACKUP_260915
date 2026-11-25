"use client";
import { useState } from "react";
import { DIGITS, onDigits } from "./AmountFields";

const n = (s: string) => (/^[0-9,\s]*$/.test(s) ? parseInt(s.replace(/[^0-9]/g, ""), 10) || 0 : 0);
const fmt = (v: number | null | undefined) => (Number(v) || 0).toLocaleString("ko-KR");

/**
 * 페이먼트 표에서 줄을 바로 고치는 칸들 (옛 화면처럼 표 안에서 고치고 한 번에 저장).
 * 칸들은 표 바깥의 「일괄 저장」 폼(form 속성)에 속한다. 견적가·매출이익은 적는 대로 다시 계산해 보여 준다.
 */
export function LineCells(props: {
  form: string;
  num: number;
  ver: string;
  price: number | null;
  qty: number | null;
  days: number | null;
  execute: number | null;
  company: string;
  remark: string;
  label: string;
}) {
  const [price, setPrice] = useState(fmt(props.price));
  const [qty, setQty] = useState(fmt(props.qty));
  const [days, setDays] = useState(fmt(props.days));
  const [exe, setExe] = useState(fmt(props.execute));
  const expect = n(price) * n(qty) * n(days);
  const f = props.form;
  return (
    <>
      <td>
        <input type="hidden" form={f} name="l_num" value={props.num} />
        <input type="hidden" form={f} name="l_ver" value={props.ver} />
        <input className="cell n in" form={f} name="l_price" value={price} onChange={onDigits(setPrice)} {...DIGITS} aria-label={`${props.label} 단가`} />
      </td>
      <td><input className="cell n in" form={f} name="l_qty" value={qty} onChange={onDigits(setQty)} {...DIGITS} aria-label={`${props.label} 수량`} /></td>
      <td><input className="cell n in" form={f} name="l_days" value={days} onChange={onDigits(setDays)} {...DIGITS} aria-label={`${props.label} 일수`} /></td>
      <td><span className="cell n calc">{fmt(expect)}</span></td>
      <td><input className="cell n in" form={f} name="l_execute" value={exe} onChange={onDigits(setExe)} {...DIGITS} aria-label={`${props.label} 실행가`} /></td>
      <td><span className="cell n calc">{fmt(expect - n(exe))}</span></td>
      <td><input className="cell in" form={f} name="l_company" defaultValue={props.company} list="partner-names" maxLength={500} aria-label={`${props.label} 업체명`} /></td>
      <td><input className="cell in" form={f} name="l_remark" defaultValue={props.remark} maxLength={500} aria-label={`${props.label} 비고`} /></td>
    </>
  );
}
