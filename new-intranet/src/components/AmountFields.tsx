"use client";
import { useState } from "react";

const fmt = (v: number | null | undefined) => (Number(v) || 0).toLocaleString("ko-KR");
const init = (v: number | null | undefined, blank = "") => (v === null || v === undefined ? blank : fmt(v));

/**
 * 숫자·쉼표만 있으면 쉼표를 다시 넣는다. 소수점이나 글자가 섞이면 적은 그대로 두고(저장은 pattern 이 막는다)
 * 조용히 지우지 않는다. 예전엔 "0.5"가 "5"로, "1.5"가 "15"로 바뀌었다.
 */
export const onDigits = (set: (s: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
  const raw = e.target.value;
  if (!/^[0-9,]*$/.test(raw.trim())) return set(raw);
  const d = raw.trim().replace(/,/g, "").slice(0, 15);
  set(d ? Number(d).toLocaleString("ko-KR") : "");
};
/** 숫자 칸 공통 속성: 숫자·쉼표가 아니면 브라우저가 저장을 막고 안내한다 */
export const DIGITS = { pattern: "\\s*[0-9,]*\\s*", title: "숫자만 적어 주세요. 소수점이나 글자는 쓸 수 없습니다.", inputMode: "numeric" as const };
const n = (s: string) => (/^[0-9,\s]*$/.test(s) ? parseInt(s.replace(/[^0-9]/g, ""), 10) || 0 : 0);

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
  const expect = n(price) * n(qty) * n(days);
  const benefit = expect - n(exe);
  const req = !props.optional;
  const cells = [
    { label: "단가", el: <input className="num" name="price" value={price} onChange={onDigits(setPrice)} size={11} required={req} {...DIGITS} aria-label={props.bare ? "단가" : undefined} /> },
    { label: "수량", el: <input className="num" name="qty" value={qty} onChange={onDigits(setQty)} size={5} required={req} {...DIGITS} aria-label={props.bare ? "수량" : undefined} /> },
    { label: "일수", el: <input className="num" name="days" value={days} onChange={onDigits(setDays)} size={4} required={req} {...DIGITS} aria-label={props.bare ? "일수" : undefined} /> },
    { label: "견적가", el: <input className="num calc" value={fmt(expect)} readOnly tabIndex={-1} size={12} aria-label={props.bare ? "견적가" : undefined} /> },
    ...(props.withExecute
      ? [
          { label: "실행가", el: <input className="num" name="execute" value={exe} onChange={onDigits(setExe)} size={12} {...DIGITS} aria-label={props.bare ? "실행가" : undefined} /> },
          { label: "차익", el: <input className="num calc" value={fmt(benefit)} readOnly tabIndex={-1} size={12} aria-label={props.bare ? "차익" : undefined} /> },
        ]
      : []),
  ];
  if (props.bare) return <>{cells.map((c) => <td key={c.label}>{c.el}</td>)}</>;
  return <>{cells.map((c) => <label key={c.label}>{c.label}{c.el}</label>)}</>;
}
