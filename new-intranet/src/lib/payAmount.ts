import { signedAmount, storedAmount, toInt, won } from "./money";
import { DEFAULT_TAX_RULES, findRule, taxAmountOf, taxCalcBy, type TaxRule } from "./taxFormula";

/**
 * 지급 금액이 실행가와 다른가 (다르면 표시만 하고 승인은 그대로 받는다).
 * 묶인 줄의 실행가 합계에 세금 구분을 계산한 금액과 견준다. 1원 차이는 반올림으로 본다.
 * frozenPay: 세금 구분의 식·이름을 바꾸기 전에 그때 식으로 적어 둔 「실행가 기준 금액」(app_payment_calc). 줄이 그대로일 때만 넘어온다.
 * 돌려주는 값: 차액(지급 금액 − 실행가 기준 금액). 같거나 견줄 수 없으면(줄이 없음·금액을 읽을 수 없음) 0.
 */
export function payGap(rules: readonly TaxRule[], tax: string | null | undefined, sumExec: number | null | undefined, payMoney: string | null | undefined, frozenPay?: number | null): number {
  if (sumExec === null || sumExec === undefined || !/\d/.test(String(payMoney ?? ""))) return 0;
  // 세금 식을 바꾸기 전에 적어 둔 금액이 있으면 그 금액과 견준다 (식을 바꿔도 이미 올린 건의 표시가 달라지지 않게)
  const gap = toInt(payMoney) - (frozenPay ?? taxCalcBy(rules, tax, Number(sumExec)).pay);
  return Math.abs(gap) > 1 ? gap : 0;
}

/** 지급요청서에 저장해 둔 공급가·세액과 그때의 줄 실행가 합계 (app_payment_amount) */
export type SavedAmount = { supply: number | string; tax_amount: number | string; line_sum: number | string | null };

/**
 * 지급요청서 화면의 금액 칸에 무엇을 채울지 정한다.
 *
 * 저장해 둔 요청서는 저장한 금액을 그대로 보여 주지만, 그 뒤에 묶인 줄의 실행가가 바뀌었으면(stale)
 * 고칠 수 있는 사람에게는 새 실행가로 다시 계산해 채운다(refill). 예전에는 옛 금액을 그대로 채워,
 * 반려 뒤 줄의 실행가를 고치고 다시 승인요청해도 옛 금액으로 올라갔다.
 *
 * 줄이 바뀌었는지는 저장할 때 적어 둔 줄 실행가 합계(line_sum)로 가린다. 공급가를 일부러 다르게 적어 둔 요청서를
 * 줄이 그대로인데 다시 채우지 않기 위해서다. line_sum 이 없는 요청서(칸이 생기기 전 저장)는 공급가와,
 * 확정 값이 아예 없는 옛 요청서는 세금 구분대로 계산한 지급 금액과 견준다(1원 차이는 반올림으로 본다).
 */
export function requestAmounts(o: {
  /** 저장된 요청서인가 */
  exists: boolean;
  /** 지금 이 사람이 고칠 수 있는가 */
  editable: boolean;
  /** 저장된 지급 금액 글자 ("1,100,000") */
  payMoney: string | null;
  fixed?: SavedAmount;
  /** 묶인 줄의 지금 실행가 합계 (rules.linkedExecSum). null: 묶인 줄이 지워져 견줄 수 없음 → 다시 채우지 않고 저장된 값을 보인다 */
  sumExec: number | null;
  /** 지금 실행가 합계에 저장된 세금 구분을 계산한 지급 금액 */
  expectedPay: number;
}): {
  stale: boolean;
  /** 저장할 때 적어 둔 줄 실행가 합계(확정 값)와 지금 합계가 다르다 = 저장 뒤 줄이 바뀐 것이 확실하다. 확정 값이 없는 옛 요청서는 금액이 다를 뿐 바뀌었는지 모른다(false) */
  changed: boolean;
  refill: boolean;
  supply: number;
  amount: number | undefined;
  /** 저장된 지급 금액(숫자로 읽은 것). 새 요청서·다시 채울 때·읽을 수 없는 값은 null */
  pay: number | null;
} {
  const { exists, fixed, sumExec } = o;
  if (!exists) return { stale: false, changed: false, refill: false, supply: sumExec ?? 0, amount: undefined, pay: null };
  const changed = sumExec !== null && !!fixed && Number(fixed.line_sum ?? fixed.supply) !== sumExec;
  const stale = changed || (sumExec !== null && !fixed && Math.abs(toInt(o.payMoney) - o.expectedPay) > 1);
  if (stale && o.editable && sumExec !== null) return { stale, changed, refill: true, supply: sumExec, amount: undefined, pay: null };
  // 저장된 글자는 여기서(서버 규칙 storedAmount) 숫자로 읽어 넘긴다. 화면 부품은 저장 글자를 다시 읽지 않는다(「1,095,000원」을 못 읽던)
  return { stale, changed, refill: false, supply: fixed ? Number(fixed.supply) : (sumExec ?? 0), amount: fixed ? Number(fixed.tax_amount) : undefined, pay: storedAmount(o.payMoney) };
}

/**
 * 저장된 페이먼트에서 결재자가 알아야 할 금액 표시. 화면(칩)과 인쇄 문서가 이 하나를 같이 쓴다.
 *  - 「실행가 바뀜」: 저장한 뒤 묶인 줄의 실행가가 바뀐 것이 확실한데(changed) 이 사람이 고칠 수 없어 저장된 금액을 그대로 보인다.
 *    (확정 값이 없는 옛 요청서는 바뀌었는지 모르므로 「다름」만 보인다)
 *    (고칠 수 있는 사람은 새 금액으로 다시 채운 화면 = 저장 전이라 인쇄가 막히므로 표시하지 않는다)
 *  - 「실행가와 다름」: 저장된 지급 금액이 지금 실행가 기준 금액과 다르다(payGap).
 */
export type PayNote = { label: string; text: string };
export function payNotes(o: { changed: boolean; refill: boolean; sumExec: number | null; pay: number; expectedPay: number; gap: number }): PayNote[] {
  const out: PayNote[] = [];
  if (o.changed && !o.refill && o.sumExec !== null)
    out.push({ label: "실행가 바뀜", text: `저장한 뒤 항목 실행가가 바뀌었습니다(지금 합계 ${won(o.sumExec)}). 지급 금액은 바뀌기 전에 저장한 금액입니다.` });
  if (o.gap !== 0) out.push({ label: "실행가와 다름", text: `지급 금액 ${won(o.pay)} · 실행가 기준 ${won(o.expectedPay)} · 차액 ${signedAmount(o.gap)}` });
  return out;
}

/** 묶인 항목이 삭제되어 알 수 없는 금액 자리에 0 대신 적는 글 */
export const UNKNOWN = "확인할 수 없음";

/**
 * 저장된 페이먼트의 공급가·세액(인쇄본·증빙 바로 보기가 함께 쓴다). 저장할 때 확정한 값이 있으면 그 값,
 * 확정 값이 없는 옛 페이먼트는 공급가를 실행가 합계로, 세액은 세금 구분의 더하기·빼기 방향대로 공급가와 지급 금액에서 거꾸로 낸다(두 금액이 모두 있을 때만).
 */
export function savedAmounts(o: { rules: readonly TaxRule[]; tax: string | null; payMoney: string | null; fixed?: SavedAmount; /** 보이는 줄의 실행가 합계 */ sumExec: number; /** 묶인 줄 전부의 합계. 지워진 줄이 있으면 null */ linked: number | null }): { supply: number; taxAmount: string; pay: number; /** 공급가·세액을 알 수 있는가. 거짓이면 0이 아니라 모르는 것이다 */ known: { supply: boolean; tax: boolean } } {
  const pay = toInt(o.payMoney);
  if (o.fixed) return { supply: Number(o.fixed.supply), taxAmount: Number(o.fixed.tax_amount) ? won(Number(o.fixed.tax_amount)) : "", pay, known: { supply: true, tax: true } };
  const rule = findRule(o.rules, o.tax);
  // 설정에도 처음 목록에도 없는 이름이면 세금 계산을 모른다
  const named = o.rules.includes(rule) || DEFAULT_TAX_RULES.includes(rule);
  const old = o.linked !== null && o.linked > 0 && pay > 0 ? taxAmountOf(taxCalcBy(o.rules, o.tax, 0).kind, o.linked, pay) : 0;
  return { supply: o.sumExec, taxAmount: old ? won(old) : "", pay, known: { supply: o.linked !== null, tax: named && (rule.mode === "none" || (o.linked !== null && o.linked > 0 && pay > 0)) } };
}
