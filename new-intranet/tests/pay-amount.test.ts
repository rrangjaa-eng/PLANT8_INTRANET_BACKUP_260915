/**
 * 지급요청서 금액 칸에 무엇을 채울지 (requestAmounts).
 * 반려 뒤 줄의 실행가를 고치고 다시 승인요청하면 옛 금액으로 올라가던 문제(2026-11-27 사용자 보고)의 재현 테스트.
 */
import { describe, expect, it } from "vitest";
import { requestAmounts } from "@/lib/payAmount";

const saved = { exists: true, editable: true, payMoney: "1,100,000", expectedPay: 0 };

describe("requestAmounts", () => {
  it("새 요청서: 줄 실행가 합계에서 계산한다", () => {
    expect(requestAmounts({ exists: false, editable: true, payMoney: null, sumExec: 500000, expectedPay: 550000 }))
      .toEqual({ stale: false, refill: false, supply: 500000, amount: undefined, pay: null });
  });

  it("저장한 뒤 줄이 그대로면 저장한 금액을 그대로 보여 준다", () => {
    expect(requestAmounts({ ...saved, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 1000000, expectedPay: 1100000 }))
      .toEqual({ stale: false, refill: false, supply: 1000000, amount: 100000, pay: "1,100,000" });
  });

  it("반려 뒤 줄의 실행가를 고쳤으면 새 실행가로 다시 채운다 (옛 금액을 채우지 않는다)", () => {
    const r = requestAmounts({ ...saved, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 800000, expectedPay: 880000 });
    // pay 가 null·amount 가 undefined 면 화면(TaxMoney)이 공급가와 세금 구분으로 세액·지급 금액을 계산해 채운다
    expect(r).toEqual({ stale: true, refill: true, supply: 800000, amount: undefined, pay: null });
  });

  it("DB가 숫자를 글자로 돌려줘도 같게 본다", () => {
    expect(requestAmounts({ ...saved, fixed: { supply: "1000000", tax_amount: "100000", line_sum: "1000000" }, sumExec: 1000000, expectedPay: 1100000 }).refill).toBe(false);
    expect(requestAmounts({ ...saved, fixed: { supply: "1000000", tax_amount: "100000", line_sum: "1000000" }, sumExec: 999999, expectedPay: 1100000 }).refill).toBe(true);
  });

  it("공급가를 일부러 다르게 적어 둔 요청서는 줄이 그대로면 다시 채우지 않는다", () => {
    const r = requestAmounts({ ...saved, payMoney: "990,000", fixed: { supply: 900000, tax_amount: 90000, line_sum: 1000000 }, sumExec: 1000000, expectedPay: 1100000 });
    expect(r).toEqual({ stale: false, refill: false, supply: 900000, amount: 90000, pay: "990,000" });
  });

  it("줄 합계를 적어 두기 전에 저장한 요청서는 공급가와 견준다", () => {
    const old = { supply: 1000000, tax_amount: 100000, line_sum: null };
    expect(requestAmounts({ ...saved, fixed: old, sumExec: 1000000, expectedPay: 1100000 }).refill).toBe(false);
    expect(requestAmounts({ ...saved, fixed: old, sumExec: 800000, expectedPay: 880000 })).toMatchObject({ refill: true, supply: 800000, pay: null });
  });

  it("확정 값이 없는 옛 요청서는 계산한 지급 금액과 견준다 (1원 차이는 같게 본다)", () => {
    expect(requestAmounts({ ...saved, sumExec: 1000000, expectedPay: 1100001 })).toMatchObject({ refill: false, supply: 1000000, pay: "1,100,000" });
    expect(requestAmounts({ ...saved, sumExec: 800000, expectedPay: 880000 })).toMatchObject({ refill: true, supply: 800000, pay: null });
  });

  it("고칠 수 없는 사람(결재자·승인된 뒤)에게는 저장된 금액을 그대로 보여 준다", () => {
    const r = requestAmounts({ ...saved, editable: false, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 800000, expectedPay: 880000 });
    expect(r).toEqual({ stale: true, refill: false, supply: 1000000, amount: 100000, pay: "1,100,000" });
  });
});
