import { describe, expect, it } from "vitest";
import { editAmount, fmtAmount, halfWidth, isAmountText, leadingAmount, readAmount, signedAmount, splitInvoiceAmount, tidyAmount, toInt, typedAmount, won } from "@/lib/money";

describe("금액 읽기 (화면·서버 공용 규칙)", () => {
  it("숫자와 쉼표만 금액이다. 마이너스는 허용한 칸에서만", () => {
    expect(isAmountText("1,000")).toBe(true);
    expect(isAmountText("-1,000")).toBe(false);
    expect(isAmountText("-1,000", true)).toBe(true);
    expect(isAmountText("1000.50", true)).toBe(false);
    expect(isAmountText("500만원")).toBe(false);
  });
  it("적는 대로 쉼표를 넣고, 읽을 수 없는 글자는 그대로 둔다", () => {
    expect(tidyAmount("1234567")).toBe("1,234,567");
    expect(tidyAmount("-1234", true)).toBe("-1,234");
    expect(tidyAmount("-", true)).toBe("-");
    expect(tidyAmount("0.5")).toBe("0.5");
    expect(tidyAmount("-5")).toBe("-5");
    expect(typedAmount("-1,234", true)).toBe(-1234);
    expect(typedAmount("", true)).toBe(0);
    expect(Number.isNaN(typedAmount("1.5"))).toBe(true);
  });
  it("저장할 때: 빈 칸은 null, 글자가 섞이면 NaN", () => {
    expect(readAmount(" 1,000원 ")).toBe(1000);
    expect(readAmount("-300")).toBe(-300);
    expect(readAmount("")).toBeNull();
    expect(Number.isNaN(readAmount("1000000.50") as number)).toBe(true);
    expect(Number.isNaN(readAmount("500만원") as number)).toBe(true);
  });
  it("계산서 금액: 메모는 괄호로 시작해야 한다", () => {
    expect(splitInvoiceAmount("22,629,017(카결 28,999,000)")).toEqual({ amount: "22,629,017", memo: "(카결 28,999,000)" });
    expect(splitInvoiceAmount("28,999,000 (카걸)")).toEqual({ amount: "28,999,000", memo: "(카걸)" });
    expect(splitInvoiceAmount("-12,210,000")).toEqual({ amount: "-12,210,000", memo: "" });
    expect(splitInvoiceAmount("500만원")).toBeNull();
    expect(splitInvoiceAmount("1000.50")).toBeNull();
    expect(splitInvoiceAmount("메모만")).toBeNull();
    expect(splitInvoiceAmount("-")).toBeNull();
  });
  it("저장된 값 읽기는 옛 자료를 그대로 읽는다", () => {
    expect(toInt("1,234,000")).toBe(1234000);
    // 뒤에 붙은 메모의 숫자를 이어 붙이지 않는다
    expect(toInt("22,629,017(카결 28,999,000)")).toBe(22629017);
    expect(toInt("1,000원")).toBe(1000);
    expect(toInt("₩ 1,000")).toBe(1000);
    expect(toInt("-120,000")).toBe(-120000);
    expect(toInt("없음")).toBe(0);
    expect(toInt(null)).toBe(0);
    expect(leadingAmount("28,999,000 (카걸)")).toBe(28999000);
  });
});

describe("전각 숫자도 금액으로 읽는다 (다른 분야 T-01)", () => {
  it("한글 입력기 전각 상태로 친 숫자·쉼표·마이너스를 반각으로", () => {
    expect(halfWidth("１，２３４")).toBe("1,234");
    expect(halfWidth("－５００")).toBe("-500");
    expect(halfWidth("\u3000１０")).toBe(" 10");
    expect(halfWidth("１，０００").length).toBe(5); // 글자 수 그대로(커서 자리)
  });
  it("화면 읽기 함수가 모두 전각을 받는다", () => {
    expect(isAmountText("１，０００")).toBe(true);
    expect(isAmountText("－１，０００", true)).toBe(true);
    expect(isAmountText("－１，０００")).toBe(false); // 마이너스 안 받는 칸은 그대로 막힘
    expect(isAmountText("１．５")).toBe(false); // 소수점은 전각이어도 막힘
    expect(typedAmount("１２，０００")).toBe(12000);
    expect(tidyAmount("１２３４５")).toBe("12,345");
  });
  it("적는 동안 칸 글자도 반각으로 바뀌고 커서는 적던 자리", () => {
    expect(editAmount("1,000", "1,000０", 6)).toEqual({ value: "10,000", caret: 6 });
    expect(editAmount("", "１", 1)).toEqual({ value: "1", caret: 1 });
  });
  it("서버 저장(readAmount)도 같은 규칙", () => {
    expect(readAmount("１，２００，０００")).toBe(1200000);
    expect(readAmount("－３０，０００원")).toBe(-30000);
    expect(readAmount("１．５")).toBeNaN();
  });
});

describe("금액 보이기 (E-17·D-05: 한 벌로 모음)", () => {
  it("소수점 뒤는 버린다 — 「1000.50」이 100,050으로 읽히지 않는다", () => {
    expect(won("1000.50")).toBe("1,000");
    expect(won(1000.5)).toBe("1,000");
    expect(toInt("1000.50")).toBe(1000);
    expect(toInt("1,234.9")).toBe(1234);
  });
  it("읽을 수 없으면 won 은 빈 글자, fmtAmount 는 0", () => {
    expect(won("")).toBe("");
    expect(won(null)).toBe("");
    expect(fmtAmount(null)).toBe("0");
    expect(fmtAmount(1234567)).toBe("1,234,567");
  });
  it("부호 붙은 금액은 마이너스 글자(−)와 + 를 붙이고, 0 은 그냥 0", () => {
    expect(signedAmount(0)).toBe("0");
    expect(signedAmount(1500)).toBe("+1,500");
    expect(signedAmount(-1500)).toBe("−1,500");
  });
});
