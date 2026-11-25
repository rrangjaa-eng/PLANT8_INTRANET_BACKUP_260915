"use client";
import { useState } from "react";
import { findRule, taxCalcBy, type TaxRule } from "@/lib/taxFormula";

const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString("ko-KR") : "");
const num = (s: string) => {
  const t = s.trim();
  if (!/^-?[0-9,]*$/.test(t)) return NaN;
  return parseInt(t.replace(/[^0-9-]/g, ""), 10) || 0;
};
const tidy = (raw: string) => (/^-?[0-9,]*$/.test(raw.trim()) ? (raw.replace(/[^0-9]/g, "") ? (raw.trim().startsWith("-") ? "-" : "") + Number(raw.replace(/[^0-9]/g, "").slice(0, 15)).toLocaleString("ko-KR") : raw.trim().startsWith("-") ? "-" : "") : raw);

/**
 * 지급요청서 금액 칸: 공급가 · 세금 구분 · 세액 · 지급 금액.
 * 공급가나 세금 구분을 바꾸면 세액과 지급 금액을 다시 계산한다. 계산식은 시스템 설정의 세금 구분에서 온다(rules).
 * 세액·지급 금액은 손으로 고칠 수 있고, 저장되는 것은 지급 금액(pay_money)과 세금 구분뿐이다.
 */
export function TaxMoney(props: { supply: number; tax: string; pay: string | null; options: readonly string[]; rules: readonly TaxRule[] }) {
  const first = taxCalcBy(props.rules, props.tax, props.supply);
  // 실행가가 0인 줄은 「0」을 미리 채우지 않는다 (0이 적힌 채로는 「지급 금액을 적어 주세요」에 막혔다)
  const blank0 = (n: number) => (n === 0 ? "" : fmt(n));
  const [supply, setSupply] = useState(blank0(props.supply));
  const [tax, setTax] = useState(props.tax);
  const [amount, setAmount] = useState(blank0(first.amount));
  const [pay, setPay] = useState(props.pay !== null && props.pay.trim() !== "" ? tidy(props.pay.split(".")[0]) : blank0(first.pay));
  const rule = findRule(props.rules, tax);
  const kind = taxCalcBy(props.rules, tax, 0).kind;

  const recalc = (s: string, t: string) => {
    const n = num(s);
    if (Number.isNaN(n)) return;
    const r = taxCalcBy(props.rules, t, n);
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
      <label>{kind === "withhold" ? "원천징수액 (뺄 금액)" : kind === "vat" ? (tax === "부가세" ? "부가세액" : "세액 (더할 금액)") : "세액"}
        <input className={valid(amount) ? "num" : "num bad"} name="tax_amount" value={kind === "none" ? "" : amount} disabled={kind === "none"} inputMode="numeric" maxLength={20} pattern="\s*-?[0-9,]*\s*" title={hint}
          placeholder={kind === "none" ? "자동 계산 없음" : undefined} onChange={(e) => onAmount(e.target.value)} />
      </label>
      <label>지급 금액 *
        <input className={valid(pay) ? "num" : "num bad"} name="pay_money" value={pay} required inputMode="numeric" maxLength={20} pattern="\s*[0-9,]*\s*" title={hint}
          onChange={(e) => setPay(tidy(e.target.value))} />
        <small className="muted">{kind === "none" ? "공급가 그대로" : <span title={rule.formula}>공급가 {kind === "vat" ? "+" : "−"} {tax} 세액</span>} · 직접 고칠 수 있음</small>
      </label>
    </>
  );
}
