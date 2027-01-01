/**
 * 회계 원장 대조표 합계 줄: 합계 = 줄 합, 화면 표와 A4 출력이 같은 함수를 쓴다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ledgerCalc, ledgerTotals } from "@/lib/carryRules";

const line = (o: { projYear: number | null; invoices: { money: string; date: string }[]; execute: number; sales: number | null; cost: number | null }) => {
  const c = ledgerCalc({ year: 2026, projYear: o.projYear, eventYear: o.projYear, carried: false, invoices: o.invoices, execute: o.execute, sales: o.sales, cost: o.cost });
  return { c, sales: o.sales, cost: o.cost };
};

describe("ledgerTotals: 합계 = 줄 합", () => {
  const lines = [
    line({ projYear: 2026, invoices: [{ money: "11,000,000", date: "2026-03-02" }], execute: 8_000_000, sales: 11_000_000, cost: 7_500_000 }),
    line({ projYear: 2026, invoices: [{ money: "5,500,000", date: "2025-12-20" }], execute: 3_000_000, sales: 0, cost: 3_000_000 }),
    // 다른 해 프로젝트: 시스템 0, 회계 원장만
    line({ projYear: 2025, invoices: [{ money: "2,200,000", date: "2026-01-10" }], execute: 1_000_000, sales: 2_200_000, cost: null }),
    // 매출 칸 빈 줄
    line({ projYear: 2026, invoices: [{ money: "1,100,000", date: "2026-05-05" }], execute: 900_000, sales: null, cost: 950_000 }),
  ];
  const t = ledgerTotals(lines);
  const sum = (f: (l: (typeof lines)[number]) => number) => lines.reduce((s, l) => s + f(l), 0);

  it("칸마다 회계 원장을 입력한 줄에 보이는 값의 합. 빈 칸인 줄은 인트라넷 금액도 빼고, 뺀 금액을 따로 돌려준다", () => {
    expect(t.count).toBe(4);
    expect(t.sysSales).toBe(sum((l) => (l.sales === null ? 0 : l.c.sysSales)));
    expect(t.sysCost).toBe(sum((l) => (l.cost === null ? 0 : l.c.sysCost)));
    expect(t.sysSales + t.salesBlankSys).toBe(sum((l) => l.c.sysSales));
    expect(t.sysCost + t.costBlankSys).toBe(sum((l) => l.c.sysCost));
    expect(t.sales).toBe(sum((l) => l.sales ?? 0));
    expect(t.cost).toBe(sum((l) => l.cost ?? 0));
    expect(t.salesDiff).toBe(sum((l) => l.c.salesDiff ?? 0));
    expect(t.costDiff).toBe(sum((l) => l.c.costDiff ?? 0));
  });
  it("늘 원장 − 인트라넷 = 차이", () => {
    expect(t.sales - t.sysSales).toBe(t.salesDiff);
    expect(t.cost - t.sysCost).toBe(t.costDiff);
    const one = ledgerTotals([line({ projYear: 2026, invoices: [], execute: 9_600_679, sales: 0, cost: null })]);
    expect(one).toMatchObject({ sysCost: 0, cost: 0, costDiff: 0, costBlank: 1, costBlankSys: 9_600_679 });
  });
  it("실제 숫자: 시스템 매출 16,500,000 · 원장 13,200,000 · 차이 −3,300,000(빈 칸 1건 1,100,000원 뺌)", () => {
    expect(t).toMatchObject({ sysSales: 16_500_000, sales: 13_200_000, salesDiff: -3_300_000, salesBlank: 1, salesBlankSys: 1_100_000, sysCost: 11_900_000, cost: 11_450_000, costDiff: -450_000, costBlank: 1 });
  });
  it("DB가 금액을 글자로 돌려줘도 같은 합", () => {
    expect(ledgerTotals(lines.map((l) => ({ ...l, sales: l.sales === null ? null : String(l.sales), cost: l.cost === null ? null : String(l.cost) })))).toEqual(t);
  });
  it("줄이 없으면 0", () => expect(ledgerTotals([])).toMatchObject({ count: 0, sales: 0, salesDiff: 0 }));
});

describe("화면 표와 A4 출력이 같은 합계 줄을 쓴다", () => {
  const page = fs.readFileSync(path.join(__dirname, "../src/app/(app)/ledger/page.tsx"), "utf8");
  it("합계 계산은 한 곳, 합계 줄 부품은 두 표에. 출력은 회계 원장 금액을 입력한 줄만", () => {
    expect(page.match(/ledgerTotals\(/g)?.length).toBe(1);
    expect(page.match(/<TotalRow /g)?.length).toBe(2);
    expect(page).toContain("const printLines = all.filter((l) => l.r.entered);");
    expect(page).toContain("{printLines.map((l) => (");
    expect(page).toContain("<TotalRow t={totalOf(printLines)} print />");
    // 뺀 건수 옆에 뺀 금액도 적는다
    expect(page).toContain("`비용 빈 칸 ${t.costBlank}건(${won(t.costBlankSys)}원)`");
    expect(page).toContain("`매출 빈 칸 ${t.salesBlank}건(${won(t.salesBlankSys)}원)`");
  });
});
