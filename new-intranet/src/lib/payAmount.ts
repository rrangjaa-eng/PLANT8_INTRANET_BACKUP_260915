import { storedAmount, toInt } from "./money";
import { taxCalcBy, type TaxRule } from "./taxFormula";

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
}): { stale: boolean; refill: boolean; supply: number; amount: number | undefined; /** 저장된 지급 금액(숫자로 읽은 것). 새 요청서·다시 채울 때·읽을 수 없는 값은 null */ pay: number | null } {
  const { exists, fixed, sumExec } = o;
  if (!exists) return { stale: false, refill: false, supply: sumExec ?? 0, amount: undefined, pay: null };
  const stale =
    sumExec === null ? false
    : fixed ? Number(fixed.line_sum ?? fixed.supply) !== sumExec
    : Math.abs(toInt(o.payMoney) - o.expectedPay) > 1;
  if (stale && o.editable && sumExec !== null) return { stale, refill: true, supply: sumExec, amount: undefined, pay: null };
  // 저장된 글자는 여기서(서버 규칙 storedAmount) 숫자로 읽어 넘긴다. 화면 부품은 저장 글자를 다시 읽지 않는다(「1,095,000원」을 못 읽던 K3-09)
  return { stale, refill: false, supply: fixed ? Number(fixed.supply) : (sumExec ?? 0), amount: fixed ? Number(fixed.tax_amount) : undefined, pay: storedAmount(o.payMoney) };
}
