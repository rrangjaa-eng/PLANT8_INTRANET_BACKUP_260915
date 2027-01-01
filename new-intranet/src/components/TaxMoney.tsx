"use client";
import type { Ref } from "react";
import { UNKNOWN } from "@/lib/payAmount";
import { findRule, payOf, taxAmountOf, taxCalcBy, type TaxRule } from "@/lib/taxFormula";

import { amountInput, fmtAmount as fmt, isAmountText, tidyAmount, typedAmount } from "@/lib/money";
import { AmountInput } from "./AmountInput";
import { ClashNote } from "./ClashNote";
import { GoneOption } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { sameMoney, type Money } from "@/lib/sameSaved";
import { FieldName } from "./FieldName";

// 페이먼트는 실제로 나가는 돈이라 공급가·세액·지급 금액 모두 0 이상이다. 돌려받거나 바로잡는 금액은 견적 줄의 조정 줄로 적는다
// (예전엔 공급가·세액만 마이너스를 받아, 지급 금액(0 이상만)과 어긋난 값을 적으면 저장에서만 막혔다)
const num = (s: string) => typedAmount(s, false);
const tidy = (raw: string) => tidyAmount(raw, false);
const PLAIN = amountInput(false);
const say = (v: Money) => `공급가 ${v.supply || 0} · ${v.tax || "세금 선택 전"} · 세액 ${v.amount || 0}`;

/**
 * 지급요청서 금액 칸: 공급가 · 세금 구분 · 세액 · 지급 금액.
 * 공급가나 세금 구분을 바꾸면 세액과 지급 금액을 다시 계산한다. 계산식은 시스템 설정의 세금 구분에서 온다(rules).
 * 공급가·세액은 손으로 고칠 수 있고(app_payment_amount), 지급 금액은 늘 「공급가 ± 세액」으로 계산해 보여 주기만 한다.
 * 서버(payAmountProblem)가 그 셈이 맞지 않으면 저장을 막으므로, 지급 금액을 따로 고치게 두면 고쳐도 저장되지 않는 칸이 된다.
 * 공급가·세금 구분·세액은 한 덩어리로 합친다: 칸마다 따로 합치면 한 사람의 세금 구분에 다른 사람의 세액이 붙어 아무도 정하지 않은 지급 금액이 된다(2차 검토 3).
 */
type Props = { /** 금액을 채운 근거: 묶인 줄의 실행가 합계. 바뀌면 옛 합계로 적던 금액은 넣지 않고 새 합계로 다시 채운다(5차 검토 5) */ of: string; supply: number; /** 저장해 둔 세액(있으면 계산값 대신 보여 준다) */ amount?: number; tax: string; /** 저장된 지급 금액. 서버가 저장 글자를 숫자로 읽어 넘긴다(없으면 null) */ pay: number | null; options: readonly string[]; rules: readonly TaxRule[]; /** 고칠 수 없는 화면: 저장된 값을 그대로 보인다 */ locked?: boolean; /** 공급가·세액을 아는가(payAmount.savedAmounts). 모르면 0이 아니라 모른다고 보인다 */ known?: { supply: boolean; tax: boolean }; /** 세금 계산식이 바뀌어 저장된 금액과 다를 때 지금 식의 금액(oddValues.nowFormulaText) */ nowPay?: string };
export const TaxMoney = (props: Props) => (props.locked ? <SavedMoney {...props} /> : <EditMoney {...props} />);

/** 저장된 세액. 세액을 따로 저장하지 않은 옛 요청서는 저장된 지급 금액에서 세액을 거꾸로 낸다 (그래야 처음 화면의 지급 금액이 저장값과 같다) */
function savedTax(p: Props) {
  const c = taxCalcBy(p.rules, p.tax, p.supply);
  return p.amount ?? (p.pay !== null && c.kind !== "none" ? taxAmountOf(c.kind, p.supply, p.pay) : c.amount);
}
/** 세액 칸 이름은 늘 「세액」으로 두고 더하는지 빼는지만 괄호로 알린다 (세금 구분마다 이름이 바뀌어 다른 칸처럼 보였다) */
const taxLabel = (kind: string) => (kind === "withhold" ? "세액 (차감액)" : kind === "vat" ? "세액 (가산액)" : "세액");

/** 결재자가 승인하는 금액은 저장된 것이다. 다시 계산하면 세금 구분이 빈 옛 요청서의 지급 금액 칸에 실행가가 나왔다(점검 18) */
function SavedMoney({ known = { supply: true, tax: true }, ...p }: Props) {
  const tax = savedTax(p);
  return (
    <>
      <label>공급가<input className="num" name="supply" value={known.supply ? fmt(p.supply) : UNKNOWN} readOnly /></label>
      <label>세금<input name="tax" value={p.tax} readOnly /></label>
      <label>{taxLabel(taxCalcBy(p.rules, p.tax, 0).kind)}<input className="num" name="tax_amount" value={!known.tax ? UNKNOWN : tax ? fmt(tax) : ""} readOnly /></label>
      <label>지급 금액<input className="num" name="pay_money" value={p.pay === null ? "" : fmt(p.pay)} readOnly />{p.nowPay && <small className="error">{p.nowPay}</small>}</label>
    </>
  );
}

function EditMoney(props: Props) {
  // 실행가가 0인 줄은 「0」을 미리 채우지 않는다 (0이 적힌 채로는 「지급 금액을 적어 주세요」에 막혔다)
  const blank0 = (n: number) => (n === 0 ? "" : fmt(n));
  const savedPay = props.pay;
  // 세금을 고르기 전(새 요청서)에는 세액과 지급 금액을 비워 둔다: 「없음」으로 셈한 금액이 정해진 것처럼 보이지 않게
  const firstAmount = props.tax ? savedTax(props) : 0;
  const { box, val, setVal, clash, take } = useKeptValue<Money>({
    key: "money", of: props.of, now: { supply: blank0(props.supply), tax: props.tax, amount: blank0(firstAmount) },
    same: (a, b) => sameMoney(a, b, (t) => taxCalcBy(props.rules, t, 0).kind !== "none"), tell: say,
  });
  const { supply, tax, amount } = val;
  const rule = findRule(props.rules, tax);
  const kind = taxCalcBy(props.rules, tax, 0).kind;
  // 지급 금액은 입력값이 아니라 공급가·세액에서 나온 값 (서버도 같은 셈으로 검사한다)
  const s = num(supply), a = kind === "none" ? 0 : num(amount || "0");
  const payNow = !tax || Number.isNaN(s) || Number.isNaN(a) ? null : payOf(kind, s, a);
  const pay = payNow === null || payNow === 0 ? "" : fmt(payNow);

  // 공급가나 세금 구분을 바꾸면 세액을 다시 계산한다 (공급가를 숫자로 읽을 수 없으면 세액은 그대로 둔다)
  const recalc = (sv: string, t: string) => {
    const n = num(sv);
    setVal({ supply: sv, tax: t, amount: !t ? "" : Number.isNaN(n) ? amount : fmt(taxCalcBy(props.rules, t, n).amount) });
  };
  const own = { "data-keep-own": "", "data-clash": clash ? "1" : undefined };
  const valid = (v: string) => isAmountText(v, false);

  return (
    <>
      <input type="hidden" ref={box as Ref<HTMLInputElement>} />
      <label {...own}><FieldName req>공급가</FieldName>
        <AmountInput name="supply" required value={supply} onValue={(v) => recalc(v, tax)} />
      </label>
      <label {...own}><FieldName req>세금</FieldName>
        <select name="tax" value={tax} required onChange={(e) => recalc(supply, e.target.value)}>
          {!props.tax && <option value="">선택</option>}
          <GoneOption value={tax} list={props.options} name={tax} />
          {props.options.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label {...own}>{taxLabel(kind)}
        <AmountInput name="tax_amount" value={kind === "none" ? "" : amount} disabled={kind === "none"}
          placeholder={tax && kind === "none" ? "자동 계산 없음" : undefined} onValue={(v) => setVal({ ...val, amount: v })} />
      </label>
      <label data-keep-own=""><FieldName req>지급 금액</FieldName>
        <input className={valid(pay) ? "num" : "num bad"} name="pay_money" value={pay} required readOnly tabIndex={-1} {...PLAIN} />
        {tax && <small className="muted">{kind === "none" ? "공급가 그대로" : <span title={rule.formula}>공급가 {kind === "vat" ? "+" : "−"} {tax} 세액</span>} · 자동 계산{kind === "none" ? "" : " (세액을 수정하면 따라 바뀜)"}</small>}
        {props.nowPay && payNow === savedPay && <small className="error">{props.nowPay}</small>}
        {savedPay !== null && payNow !== null && payNow !== savedPay && <small className="error">저장된 지급 금액은 {fmt(savedPay)}원입니다. 저장하면 위 금액으로 바뀝니다.</small>}
      </label>
      {clash && <div className="wide"><ClashNote box={box} label="공급가·세금·세액" other={say(clash)} onTake={take} /></div>}
    </>
  );
}
