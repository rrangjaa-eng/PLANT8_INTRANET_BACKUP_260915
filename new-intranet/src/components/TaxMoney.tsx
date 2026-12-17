"use client";
import { useState } from "react";
import { findRule, payOf, taxAmountOf, taxCalcBy, type TaxRule } from "@/lib/taxFormula";

import { amountInput, fmtAmount as fmt, isAmountText, tidyAmount, typedAmount } from "@/lib/money";

// 페이먼트는 실제로 나가는 돈이라 공급가·세액·지급 금액 모두 0 이상이다. 돌려받거나 바로잡는 금액은 견적 줄의 조정 줄로 적는다
// (2026-12-17 K1-05. 예전엔 공급가·세액만 마이너스를 받아, 지급 금액(0 이상만)과 어긋난 값을 적으면 저장에서만 막혔다)
const num = (s: string) => typedAmount(s, false);
const tidy = (raw: string) => tidyAmount(raw, false);
const PLAIN = amountInput(false);

/**
 * 지급요청서 금액 칸: 공급가 · 세금 구분 · 세액 · 지급 금액.
 * 공급가나 세금 구분을 바꾸면 세액과 지급 금액을 다시 계산한다. 계산식은 시스템 설정의 세금 구분에서 온다(rules).
 * 공급가·세액은 손으로 고칠 수 있고(app_payment_amount), 지급 금액은 늘 「공급가 ± 세액」으로 계산해 보여 주기만 한다.
 * 서버(payAmountProblem)가 그 셈이 맞지 않으면 저장을 막으므로, 지급 금액을 따로 고치게 두면 고쳐도 저장되지 않는 칸이 된다(G1-06).
 */
export function TaxMoney(props: { supply: number; /** 저장해 둔 세액(있으면 계산값 대신 보여 준다) */ amount?: number; tax: string; pay: string | null; options: readonly string[]; rules: readonly TaxRule[] }) {
  const first = taxCalcBy(props.rules, props.tax, props.supply);
  // 실행가가 0인 줄은 「0」을 미리 채우지 않는다 (0이 적힌 채로는 「지급 금액을 적어 주세요」에 막혔다)
  const blank0 = (n: number) => (n === 0 ? "" : fmt(n));
  const stored = props.pay !== null && props.pay.trim() !== "" ? num(tidy(props.pay.split(".")[0])) : NaN;
  const savedPay = Number.isNaN(stored) ? null : stored;
  // 세액을 따로 저장하지 않은 옛 요청서는 저장된 지급 금액에서 세액을 거꾸로 낸다 (그래야 처음 화면의 지급 금액이 저장값과 같다)
  const firstAmount = props.amount ?? (savedPay !== null && first.kind !== "none" ? taxAmountOf(first.kind, props.supply, savedPay) : first.amount);
  const [supply, setSupply] = useState(blank0(props.supply));
  const [tax, setTax] = useState(props.tax);
  const [amount, setAmount] = useState(blank0(firstAmount));
  const rule = findRule(props.rules, tax);
  const kind = taxCalcBy(props.rules, tax, 0).kind;
  // 지급 금액은 입력값이 아니라 공급가·세액에서 나온 값 (서버도 같은 셈으로 검사한다)
  const s = num(supply), a = kind === "none" ? 0 : num(amount || "0");
  const payNow = Number.isNaN(s) || Number.isNaN(a) ? null : payOf(kind, s, a);
  const pay = payNow === null || payNow === 0 ? "" : fmt(payNow);

  const recalc = (sv: string, t: string) => {
    const n = num(sv);
    if (Number.isNaN(n)) return;
    setAmount(fmt(taxCalcBy(props.rules, t, n).amount));
  };
  const valid = (v: string) => isAmountText(v, false);

  return (
    <>
      <label>공급가
        <input className={valid(supply) ? "num" : "num bad"} name="supply" value={supply} maxLength={20} {...PLAIN} title={PLAIN.title}
          onChange={(e) => { const v = tidy(e.target.value); setSupply(v); recalc(v, tax); }} />
      </label>
      <label>세금
        <select name="tax" value={tax} onChange={(e) => { setTax(e.target.value); recalc(supply, e.target.value); }}>
          {props.options.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>{/* 이름은 늘 「세액」으로 두고 더하는지 빼는지만 괄호로 알린다 (세금 구분마다 이름이 바뀌어 다른 칸처럼 보였다) */}
      {kind === "withhold" ? "세액 (뺄 금액)" : kind === "vat" ? "세액 (더할 금액)" : "세액"}
        <input className={valid(amount) ? "num" : "num bad"} name="tax_amount" value={kind === "none" ? "" : amount} disabled={kind === "none"} maxLength={20} {...PLAIN} title={PLAIN.title}
          placeholder={kind === "none" ? "자동 계산 없음" : undefined} onChange={(e) => setAmount(tidy(e.target.value))} />
      </label>
      <label>지급 금액 *
        <input className={valid(pay) ? "num" : "num bad"} name="pay_money" value={pay} required readOnly tabIndex={-1} maxLength={20} {...PLAIN} />
        <small className="muted">{kind === "none" ? "공급가 그대로" : <span title={rule.formula}>공급가 {kind === "vat" ? "+" : "−"} {tax} 세액</span>} · 자동 계산{kind === "none" ? "" : " (세액을 고치면 따라 바뀜)"}</small>
        {savedPay !== null && payNow !== null && payNow !== savedPay && <small className="error">저장된 지급 금액은 {fmt(savedPay)}원입니다. 저장하면 위 금액으로 바뀝니다.</small>}
      </label>
    </>
  );
}
