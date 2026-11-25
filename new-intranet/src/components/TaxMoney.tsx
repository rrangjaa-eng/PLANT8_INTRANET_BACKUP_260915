"use client";
import { useState } from "react";
import { taxCalc, type TaxRates } from "@/lib/rules";

const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString("ko-KR") : "");
const num = (s: string) => {
  const t = s.trim();
  if (!/^-?[0-9,]*$/.test(t)) return NaN;
  return parseInt(t.replace(/[^0-9-]/g, ""), 10) || 0;
};
const tidy = (raw: string) => (/^-?[0-9,]*$/.test(raw.trim()) ? (raw.replace(/[^0-9]/g, "") ? (raw.trim().startsWith("-") ? "-" : "") + Number(raw.replace(/[^0-9]/g, "").slice(0, 15)).toLocaleString("ko-KR") : raw.trim().startsWith("-") ? "-" : "") : raw);

/**
 * 지급요청서 금액 칸: 공급가 · 세금 구분 · 세액 · 지급 금액.
 * 공급가나 세금 구분을 바꾸면 세액과 지급 금액을 다시 계산한다(부가세 +10%, 사업소득 원천징수 -3.3%).
 * 세액·지급 금액은 손으로 고칠 수 있고, 저장되는 것은 지급 금액(pay_money)과 세금 구분뿐이다.
 */
export function TaxMoney(props: { supply: number; tax: string; pay: string | null; options: readonly string[]; rates?: TaxRates }) {
  const first = taxCalc(props.tax, props.supply, props.rates);
  const [supply, setSupply] = useState(fmt(props.supply));
  const [tax, setTax] = useState(props.tax);
  const [amount, setAmount] = useState(fmt(first.amount));
  const [pay, setPay] = useState(props.pay !== null && props.pay.trim() !== "" ? tidy(props.pay.split(".")[0]) : fmt(first.pay));
  const kind = taxCalc(tax, 0, props.rates).kind;

  const recalc = (s: string, t: string) => {
    const n = num(s);
    if (Number.isNaN(n)) return;
    const r = taxCalc(t, n, props.rates);
    setAmount(fmt(r.amount));
    setPay(fmt(r.pay));
  };
  const onAmount = (raw: string) => {
    const v = tidy(raw);
    setAmount(v);
    const s = num(supply), a = num(v);
    if (Number.isNaN(s) || Number.isNaN(a)) return;
    setPay(fmt(kind === "withhold" ? s - a : s + a));
  };
  const valid = (v: string) => /^-?[0-9,]*$/.test(v.trim());
  const hint = "숫자만 적어 주세요. 소수점이나 글자는 쓸 수 없습니다.";

  return (
    <>
      <label>공급가
        <input className={valid(supply) ? "num" : "num bad"} name="supply" value={supply} inputMode="numeric" maxLength={20} pattern="\s*-?[0-9,]*\s*" title={hint}
          onChange={(e) => { const v = tidy(e.target.value); setSupply(v); recalc(v, tax); }} />
      </label>
      <label>세금
        <select name="tax" value={tax} onChange={(e) => { setTax(e.target.value); recalc(supply, e.target.value); }}>
          {props.options.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>{kind === "withhold" ? "원천징수액 (뺄 금액)" : kind === "vat" ? "부가세액" : "세액"}
        <input className={valid(amount) ? "num" : "num bad"} name="tax_amount" value={kind === "none" ? "" : amount} disabled={kind === "none"} inputMode="numeric" maxLength={20} pattern="\s*-?[0-9,]*\s*" title={hint}
          placeholder={kind === "none" ? "자동 계산 없음" : undefined} onChange={(e) => onAmount(e.target.value)} />
      </label>
      <label>지급 금액 *
        <input className={valid(pay) ? "num" : "num bad"} name="pay_money" value={pay} required inputMode="numeric" maxLength={20} pattern="\s*[0-9,]*\s*" title={hint}
          onChange={(e) => setPay(tidy(e.target.value))} />
        <small className="muted">{kind === "vat" ? "공급가 + 부가세 10%" : kind === "withhold" ? "공급가 − 사업소득세 3.3%" : "공급가 그대로"} · 직접 고칠 수 있음</small>
      </label>
    </>
  );
}
