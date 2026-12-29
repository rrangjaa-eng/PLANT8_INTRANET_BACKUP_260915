/** 담당 팀이 보는 계산서 표(lib/invoiceView): 옛 발행일의 설명과 금액 메모를 버리지 않는다 */
import { describe, expect, it } from "vitest";
import { invoiceView } from "@/lib/invoiceView";

describe("계산서 보기", () => {
  it("온전한 날짜만 표기를 바꾸고, 말이 붙은 값은 원문 그대로 둔다", () => {
    const date = (d: string) => invoiceView({ date: d, money: "1" }).date;
    expect(date("2026-12-1")).toBe("2026.12.01");
    expect(date("2026.12.01(취소)")).toBe("2026.12.01(취소)");
    expect(date("2026.12.01~2026.12.03")).toBe("2026.12.01~2026.12.03");
    expect(date("")).toBe("발행일 없음");
  });
  it("금액과 메모를 나눈다", () => {
    const m = (money: string) => { const { amount, memo } = invoiceView({ date: "", money }); return [amount, memo]; };
    expect(m("22,629,017(카결 28,999,000)")).toEqual(["22,629,017", "(카결 28,999,000)"]);
    expect(m("-5,000")).toEqual(["-5,000", ""]);
    expect(m("미정")).toEqual(["", "미정"]);
    expect(m("")).toEqual(["-", ""]);
  });
});
