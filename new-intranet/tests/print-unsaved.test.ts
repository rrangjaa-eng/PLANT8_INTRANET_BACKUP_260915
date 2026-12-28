/**
 * 저장 전에는 인쇄하지 않는다: 인쇄 문서가 있는 화면마다 막는 장치가 빠짐없이 붙어 있는가,
 * 결재자가 알아야 할 금액 표시(실행가 바뀜·다름)가 화면과 인쇄에 같은 규칙으로 나오는가.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { payNotes } from "@/lib/payAmount";
import { PRINT_BLOCKED, PRINT_STALE, printBlock, STALE_ATTR, UNSAVED_ATTR } from "@/lib/unsaved";

const SRC = path.join(__dirname, "..", "src");
function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? files(p) : /\.tsx$/.test(d.name) ? [p] : [];
  });
}
const rel = (p: string) => path.relative(SRC, p);
const all = files(SRC).map((p) => ({ p: rel(p), s: fs.readFileSync(p, "utf8") }));
const pages = all.filter((f) => f.p.startsWith("app/"));

describe("인쇄 문서가 있는 화면", () => {
  // 인쇄 문서를 그리는 부품(PaymentPrint) 또는 화면에 직접 쓴 print-doc
  const printers = all.filter((f) => /className="print-doc(?! print-unsaved)/.test(f.s) && !f.p.endsWith("PrintButton.tsx")).map((f) => f.p);
  const usesPrint = pages.filter((f) => f.s.includes(`className="print-doc`) || printers.some((c) => f.s.includes(`<${path.basename(c, ".tsx")}`)));

  it("인쇄 문서를 쓰는 화면이 있다 (시험이 비어 통과하지 않게)", () => {
    expect(usesPrint.map((f) => f.p).sort()).toEqual(["app/(app)/ledger/page.tsx", "app/(app)/payments/request/page.tsx", "app/(app)/projects/[id]/preview/page.tsx"]);
  });
  it.each(usesPrint.map((f) => [f.p, f.s]))("%s: 저장 전 Ctrl+P 안내(PrintUnsaved)를 함께 둔다", (_p, s) => {
    expect(s).toContain("<PrintUnsaved />");
  });
  // 견적서처럼 화면을 그대로 찍는 곳은 print-doc 이 없어 위 목록에 잡히지 않는다: 인쇄 단추가 있으면 모두 안내를 둔다
  it.each(pages.filter((f) => f.s.includes("<PrintButton")).map((f) => [f.p, f.s]))("%s: 인쇄 단추가 있으면 Ctrl+P 안내도 있다", (_p, s) => {
    expect(s).toContain("<PrintUnsaved />");
  });
  it("인쇄 단추가 있는 화면은 단추를 저장 여부로 숨기지 않는다 (막기는 PrintButton 한 곳에서)", () => {
    for (const f of pages.filter((x) => x.s.includes("<PrintButton"))) expect(f.s, f.p).not.toMatch(/&&\s*!\w+\s*&&\s*<PrintButton/);
  });
});

describe("막는 장치 한 벌", () => {
  const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");
  it("인쇄 단추는 <html> 표시를 읽는다", () => {
    expect(read("components/PrintButton.tsx")).toContain("printBlock()");
    const html = (...on: string[]) => ({ hasAttribute: (a: string) => on.includes(a), getAttribute: () => null });
    expect(printBlock(html())).toBe("");
    expect(printBlock(html(UNSAVED_ATTR))).toBe(PRINT_BLOCKED);
    expect(printBlock(html(STALE_ATTR, UNSAVED_ATTR))).toBe(PRINT_STALE);
  });
  it("인쇄가 막혔을 때는 인쇄 열람 기록을 남기지 않는다", () => {
    expect(read("components/PrintSeen.tsx")).toMatch(/if \(!printBlock\(\)\) void note\(\)/);
  });
  it("뒤로·앞으로 가서 되살아난 화면은 새로 받을 때까지 막는다", () => {
    const b = read("components/PrintButton.tsx");
    expect(b).toMatch(/e\.persisted && renew\(\)/);
    expect(b).toMatch(/if \(travelled\) renew\(\)/);
    expect(b).toMatch(/export function PrintUnsaved\(\) \{\s*useFreshPage\(\);/);
  });
  it("적던 폼·다시 채운 화면을 한 곳(dirtyForms)에서 합치고, InputGuard 가 바뀐 때 다시 맞춘다", () => {
    expect(read("components/InputGuard.tsx")).toMatch(/UNSAVED_RECHECK, syncDirty/);
    const g = read("components/dirtyForms.ts");
    expect(g).toMatch(/toggleAttribute\(UNSAVED_ATTR/);
    expect(g).toMatch(/pageHeld\(\)/);
  });
  it("인쇄 CSS: 저장 전이면 인쇄 문서 대신 안내", () => {
    const css = read("app/globals.css");
    expect(css).toContain("html:is([data-unsaved], [data-stale], [data-print-off]) .print-doc:not(.print-unsaved) { display: none !important; }");
    expect(css).toContain("html:is([data-unsaved], [data-stale], [data-print-off]) .print-doc.print-unsaved { display: block;");
  });
  it("페이먼트 화면은 다시 채운 화면(실행가·업체 바뀜)을 저장 전으로 표시한다", () => {
    expect(read("app/(app)/payments/request/page.tsx")).toMatch(/<UnsavedPage when=\{!!existing && \(form\.refill \|\| companyChanged\)\} \/>/);
  });
});

describe("payNotes: 화면 칩과 인쇄 문서의 금액 표시", () => {
  const base = { changed: false, refill: false, sumExec: 1_000_000, pay: 1_100_000, expectedPay: 1_100_000, gap: 0 };
  it("그대로면 없음", () => expect(payNotes(base)).toEqual([]));
  it("실행가가 바뀌었는데 고칠 수 없는 사람: 「실행가 바뀜」+ 차액", () => {
    const n = payNotes({ ...base, changed: true, sumExec: 1_200_000, expectedPay: 1_320_000, gap: -220_000 });
    expect(n.map((x) => x.label)).toEqual(["실행가 바뀜", "실행가와 다름"]);
    expect(n[0].text).toContain("1,200,000");
    expect(n[1].text).toBe("지급 금액 1,100,000 · 실행가 기준 1,320,000 · 차액 −220,000");
  });
  it("고칠 수 있는 사람은 새 금액으로 다시 채워지므로(저장 전, 인쇄 막힘) 표시하지 않는다", () => {
    expect(payNotes({ ...base, changed: true, refill: true, gap: 0 })).toEqual([]);
  });
  it("묶인 줄이 지워져 합계를 모르면 「바뀜」을 말하지 않는다", () => {
    expect(payNotes({ ...base, changed: true, sumExec: null })).toEqual([]);
  });
});
