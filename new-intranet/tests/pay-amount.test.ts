/**
 * 지급요청서 금액 칸에 무엇을 채울지 (requestAmounts).
 * 반려 뒤 줄의 실행가를 고치고 다시 승인요청하면 옛 금액으로 올라가던 문제의 재현 테스트.
 */
import { describe, expect, it } from "vitest";
import { requestAmounts, savedAmounts } from "@/lib/payAmount";
import { DEFAULT_TAX_RULES, payAmountProblem, payOf, taxAmountOf } from "@/lib/taxFormula";

const saved = { exists: true, editable: true, payMoney: "1,100,000", expectedPay: 0 };

describe("savedAmounts: 세액 0원과 알 수 없음을 구분한다", () => {
  const base = { rules: DEFAULT_TAX_RULES, payMoney: "1,100", sumExec: 1000, linked: 1000 };
  const vat = DEFAULT_TAX_RULES.find((r) => r.mode === "add")!.name;
  it.each([
    ["세금 없음", { ...base, tax: "" }, { supply: true, tax: true }],
    ["거꾸로 낼 수 있음", { ...base, tax: vat }, { supply: true, tax: true }],
    ["묶인 항목이 지워짐", { ...base, tax: vat, linked: null }, { supply: false, tax: false }],
    ["모르는 세금 구분", { ...base, tax: "없어진 구분" }, { supply: true, tax: false }],
    ["확정 값이 있음", { ...base, tax: vat, linked: null, fixed: { supply: 1000, tax_amount: 0, line_sum: 1000 } }, { supply: true, tax: true }],
  ])("%s", (_, o, known) => expect(savedAmounts(o).known).toEqual(known));
});

describe("requestAmounts", () => {
  it("새 요청서: 줄 실행가 합계에서 계산한다", () => {
    expect(requestAmounts({ exists: false, editable: true, payMoney: null, sumExec: 500000, expectedPay: 550000 }))
      .toEqual({ stale: false, changed: false, refill: false, supply: 500000, amount: undefined, pay: null });
  });

  it("저장한 뒤 줄이 그대로면 저장한 금액을 그대로 보여 준다", () => {
    expect(requestAmounts({ ...saved, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 1000000, expectedPay: 1100000 }))
      .toEqual({ stale: false, changed: false, refill: false, supply: 1000000, amount: 100000, pay: 1_100_000 });
  });

  it("반려 뒤 줄의 실행가를 고쳤으면 새 실행가로 다시 채운다 (옛 금액을 채우지 않는다)", () => {
    const r = requestAmounts({ ...saved, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 800000, expectedPay: 880000 });
    // pay 가 null·amount 가 undefined 면 화면(TaxMoney)이 공급가와 세금 구분으로 세액·지급 금액을 계산해 채운다
    expect(r).toEqual({ stale: true, changed: true, refill: true, supply: 800000, amount: undefined, pay: null });
  });

  it("저장 글자는 서버 규칙으로 숫자로 읽어 넘긴다: 「원」「₩」·뒤 메모가 붙은 옛 글자도 읽는다", () => {
    const old = { ...saved, sumExec: 1_000_000, expectedPay: 1_095_000 };
    expect(requestAmounts({ ...old, payMoney: "1,095,000원" }).pay).toBe(1_095_000);
    expect(requestAmounts({ ...old, payMoney: "₩1,095,000" }).pay).toBe(1_095_000);
    expect(requestAmounts({ ...old, payMoney: "1,095,000 (선금)" }).pay).toBe(1_095_000);
    expect(requestAmounts({ ...old, payMoney: "" }).pay).toBe(null);
  });

  it("DB가 숫자를 글자로 돌려줘도 같게 본다", () => {
    expect(requestAmounts({ ...saved, fixed: { supply: "1000000", tax_amount: "100000", line_sum: "1000000" }, sumExec: 1000000, expectedPay: 1100000 }).refill).toBe(false);
    expect(requestAmounts({ ...saved, fixed: { supply: "1000000", tax_amount: "100000", line_sum: "1000000" }, sumExec: 999999, expectedPay: 1100000 }).refill).toBe(true);
  });

  it("공급가를 일부러 다르게 적어 둔 요청서는 줄이 그대로면 다시 채우지 않는다", () => {
    const r = requestAmounts({ ...saved, payMoney: "990,000", fixed: { supply: 900000, tax_amount: 90000, line_sum: 1000000 }, sumExec: 1000000, expectedPay: 1100000 });
    expect(r).toEqual({ stale: false, changed: false, refill: false, supply: 900000, amount: 90000, pay: 990_000 });
  });

  it("줄 합계를 적어 두기 전에 저장한 요청서는 공급가와 견준다", () => {
    const old = { supply: 1000000, tax_amount: 100000, line_sum: null };
    expect(requestAmounts({ ...saved, fixed: old, sumExec: 1000000, expectedPay: 1100000 }).refill).toBe(false);
    expect(requestAmounts({ ...saved, fixed: old, sumExec: 800000, expectedPay: 880000 })).toMatchObject({ refill: true, supply: 800000, pay: null });
  });

  it("확정 값이 없는 옛 요청서는 계산한 지급 금액과 견준다 (1원 차이는 같게 본다)", () => {
    expect(requestAmounts({ ...saved, sumExec: 1000000, expectedPay: 1100001 })).toMatchObject({ refill: false, supply: 1000000, pay: 1_100_000 });
    expect(requestAmounts({ ...saved, sumExec: 800000, expectedPay: 880000 })).toMatchObject({ refill: true, supply: 800000, pay: null });
  });

  it("확정 값이 없는 옛 요청서는 금액이 달라도 줄이 「바뀜」인지는 모른다 (인쇄·화면 「실행가 바뀜」을 붙이지 않는다)", () => {
    expect(requestAmounts({ ...saved, editable: false, sumExec: 800000, expectedPay: 880000 })).toMatchObject({ stale: true, changed: false, refill: false });
  });

  it("고칠 수 없는 사람(결재자·승인된 뒤)에게는 저장된 금액을 그대로 보여 준다", () => {
    const r = requestAmounts({ ...saved, editable: false, fixed: { supply: 1000000, tax_amount: 100000, line_sum: 1000000 }, sumExec: 800000, expectedPay: 880000 });
    expect(r).toEqual({ stale: true, changed: true, refill: false, supply: 1000000, amount: 100000, pay: 1_100_000 });
  });
});

describe("payAmountProblem: 공급가 ± 세액 = 지급 금액 서버 확인", () => {
  const vat = { name: "부가세", mode: "add", formula: "반올림(공급가 * 10%)" } as const;
  const sub = { name: "원천징수세액(당사자)", mode: "pay", formula: "공급가 * 0.967" } as const;
  const none = { name: "없음", mode: "none", formula: "" } as const;
  it("맞으면 빈 문구", () => {
    expect(payAmountProblem(vat, 1000000, 100000, 1100000)).toBe("");
    // 세액을 손으로 고쳐도 더하기가 맞으면 저장한다
    expect(payAmountProblem(vat, 1000000, 99990, 1099990)).toBe("");
    expect(payAmountProblem(sub, 1000000, 33000, 967000)).toBe("");
    expect(payAmountProblem(none, 500000, 0, 500000)).toBe("");
  });
  it("어긋나면 막는다", () => {
    expect(payAmountProblem(vat, 1000000, 100000, 1000000)).toContain("1,100,000원");
    expect(payAmountProblem(sub, 1000000, 33000, 1000000)).toContain("967,000원");
    expect(payAmountProblem(none, 500000, 0, 550000)).toContain("공급가(500,000원)");
  });
  it("세액이 없는 구분은 세액도 0이어야 한다 (예전엔 지급 금액만 봐서 세액 50,000원이 남은 채 저장됐다)", () => {
    expect(payAmountProblem(none, 500000, 50000, 500000)).toContain("세액은 0원");
    expect(payAmountProblem(none, 500000, -1, 500000)).toContain("세액은 0원");
  });
  it("세금 식을 읽을 수 없으면 계산하지 않고 막는다", () => {
    expect(payAmountProblem({ name: "깨짐", mode: "add", formula: "공급가 *" }, 1000, 100, 1100)).toContain("읽을 수 없어");
  });
});

describe("세 금액의 관계는 한 곳에서", () => {
  it("지급 금액 = 공급가 ± 세액, 거꾸로 세액도 같은 방향으로 낸다", () => {
    expect(payOf("vat", 1_000_000, 100_000)).toBe(1_100_000);
    expect(payOf("withhold", 1_000_000, 33_000)).toBe(967_000);
    expect(payOf("none", 1_000_000, 5)).toBe(1_000_000);
    expect(taxAmountOf("vat", 1_000_000, 1_100_000)).toBe(100_000);
    expect(taxAmountOf("withhold", 1_000_000, 967_000)).toBe(33_000);
    expect(taxAmountOf("none", 1_000_000, 967_000)).toBe(0);
  });
});

describe("반려 메일의 금액·날짜 표기", () => {
  it("저장 글자 모양과 상관없이 화면과 같은 표기", async () => {
    const { rejectMail } = await import("@/lib/mail");
    const mail = (pay_money: string | null, pay_date: string | null) =>
      rejectMail({ payment: { num: 7, com_name: "가", pay_money, pay_date }, projectName: "행사", step: "adminReject", actorName: "관리", reason: "확인", writerName: "작성" }).text;
    expect(mail("1,100,000원", "2026-12-24")).toContain("- 금액: 1,100,000원\n- 지급희망일: 2026.12.24");
    expect(mail("1100000", "2026.1.5")).toContain("- 금액: 1,100,000원\n- 지급희망일: 2026.01.05");
    expect(mail("미정", "")).toContain("- 금액: 미정\n- 반려한 사람:");
  });
  it("빈 값 줄은 빼고, 여러 줄 사유는 들여 쓰고, 바로가기·보낸 곳 줄을 단다", async () => {
    const { rejectMail } = await import("@/lib/mail");
    const text = rejectMail({
      payment: { num: 7, com_name: "", pay_money: "1100000", pay_date: null }, projectName: " ", step: "adminReject",
      actorName: "관리", reason: "금액 확인\r\n계좌 확인  ", writerName: "", siteUrl: "https://a.run.app/", siteName: "PLANT8",
    }).text;
    expect(text.startsWith("안녕하세요,\n")).toBe(true);
    expect(text).not.toMatch(/- (업체|프로젝트|지급희망일): \n/);
    expect(text).not.toMatch(/: $/m);
    expect(text).toContain("- 반려 사유: 금액 확인\n  계좌 확인\n");
    expect(text).toContain("바로가기: https://a.run.app/payments/request?num=7");
    expect(text.trimEnd().endsWith("PLANT8에서 자동으로 보낸 메일입니다.")).toBe(true);
    expect(text).not.toMatch(/ {2}\S.*단계에서/);
  });
});
