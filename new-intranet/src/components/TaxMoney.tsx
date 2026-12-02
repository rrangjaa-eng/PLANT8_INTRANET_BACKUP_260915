"use client";
import { useState } from "react";
import { findRule, taxCalcBy, type TaxRule } from "@/lib/taxFormula";

import { amountInput, fmtAmount as fmt, isAmountText, tidyAmount, typedAmount } from "@/lib/money";

const num = (s: string) => typedAmount(s, true);
const tidy = (raw: string) => tidyAmount(raw, true);
const SIGNED = { ...amountInput(true), inputMode: "numeric" as const };
const PLAIN = amountInput(false);

/**
 * 지급요청서 금액 칸: 공급가 · 세금 구분 · 세액 · 지급 금액.
 * 공급가나 세금 구분을 바꾸면 세액과 지급 금액을 다시 계산한다. 계산식은 시스템 설정의 세금 구분에서 온다(rules).
 * 공급가·세액·지급 금액은 손으로 고칠 수 있고, 고친 값 그대로 저장된다(공급가·세액은 app_payment_amount).
 */
export function TaxMoney(props: { supply: number; /** 저장해 둔 세액(있으면 계산값 대신 보여 준다) */ amount?: number; tax: string; pay: string | null; options: readonly string[]; rules: readonly TaxRule[] }) {
  const first = taxCalcBy(props.rules, props.tax, props.supply);
  // 실행가가 0인 줄은 「0」을 미리 채우지 않는다 (0이 적힌 채로는 「지급 금액을 적어 주세요」에 막혔다)
  const blank0 = (n: number) => (n === 0 ? "" : fmt(n));
  const [supply, setSupply] = useState(blank0(props.supply));
  const [tax, setTax] = useState(props.tax);
  const [amount, setAmount] = useState(blank0(props.amount ?? first.amount));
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
  const valid = (v: string, neg = true) => isAmountText(v, neg);

  return (
    <>
      <label>공급가
        <input className={valid(supply) ? "num" : "num bad"} name="supply" value={supply} maxLength={20} {...SIGNED} title={PLAIN.title}
          onChange={(e) => { const v = tidy(e.target.value); setSupply(v); recalc(v, tax); }} />
      </label>
      <label>세금
        <select name="tax" value={tax} onChange={(e) => { setTax(e.target.value); recalc(supply, e.target.value); }}>
          {props.options.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>{/* 이름은 늘 「세액」으로 두고 더하는지 빼는지만 괄호로 알린다 (U-21: 세금 구분마다 이름이 바뀌어 다른 칸처럼 보였다) */}
      {kind === "withhold" ? "세액 (뺄 금액)" : kind === "vat" ? "세액 (더할 금액)" : "세액"}
        <input className={valid(amount) ? "num" : "num bad"} name="tax_amount" value={kind === "none" ? "" : amount} disabled={kind === "none"} maxLength={20} {...SIGNED} title={PLAIN.title}
          placeholder={kind === "none" ? "자동 계산 없음" : undefined} onChange={(e) => onAmount(e.target.value)} />
      </label>
      <label>지급 금액 *
        <input className={valid(pay, false) ? "num" : "num bad"} name="pay_money" value={pay} required maxLength={20} {...PLAIN}
          onChange={(e) => setPay(tidyAmount(e.target.value, false))} />
        <small className="muted">{kind === "none" ? "공급가 그대로" : <span title={rule.formula}>공급가 {kind === "vat" ? "+" : "−"} {tax} 세액</span>} · 직접 고칠 수 있음</small>
      </label>
    </>
  );
}
