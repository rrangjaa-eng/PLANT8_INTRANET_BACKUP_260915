/**
 * 인쇄 문서.
 *   페이먼트 인쇄본에 관리팀이 정한 지급예정일이 나온다(아직 안 정했으면 「-」).
 *   대조표 가로 인쇄를 이름 붙은 쪽(@page 이름·page:)에 기대지 않는다. 그 기능이 없는 브라우저는 세로로 찍으므로,
 *         대조표 화면이 그 화면에만 A4 가로 쪽 규칙을 넣고, 세로로 찍힐 때의 칸 맞춤 규칙이 있다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PaymentPrint } from "@/components/PaymentPrint";

const ROOT = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const ledger = fs.readFileSync(path.join(ROOT, "src/app/(app)/ledger/page.tsx"), "utf8");

const base = {
  no: 1, registered: "2026.12.01", client: "가", project: "나", eventDate: "", place: "", company: "다", writer: "라",
  supply: "1,000", tax: "부가세", taxAmount: "100", pay: "1,100", payDate: "2026.12.20", bank: "", account: "", holder: "", contact: "", phone: "",
  lines: [], sumExpect: "0", sumExecute: "0", remark: "", signs: [],
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("페이먼트 인쇄본의 지급예정일", () => {
  it("정해진 날짜가 찍힌다", () => {
    expect(text(renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "2026.12.24" })))).toContain("지급예정일 2026.12.24");
  });
  it("아직 안 정했으면 「-」", () => {
    expect(text(renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "" })))).toContain("지급예정일 -");
  });
});

describe("대조표 가로 인쇄", () => {
  it("이름 붙은 쪽 규칙을 쓰지 않는다", () => {
    expect(css).not.toMatch(/@page\s+[a-z]/i);
    expect(css).not.toMatch(/(^|[;{\s])page\s*:/m);
  });
  it("대조표 화면이 그 화면에만 A4 가로 쪽 규칙을 넣는다", () => {
    expect(ledger).toMatch(/@page \{ size: A4 landscape;/);
    expect(ledger).toContain("<style>{LEDGER_PAGE}</style>");
  });
  it("세로로 찍힐 때 금액 칸이 줄바꿈 없이 들어가는 규칙이 있다", () => {
    const m = /@media print and \(orientation: portrait\) \{([\s\S]*?)\n\}/.exec(css);
    expect(m?.[1]).toMatch(/\.ledger-print td\.n \{[^}]*white-space: nowrap/);
    expect(m?.[1]).toMatch(/col\.c-n \{ width: /);
  });
});

/** @media print 블록들의 본문만 이어 붙인다(인쇄 문서 규칙이 여러 블록에 흩어져 있다) */
const printCss = [...css.matchAll(/@media print \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");

describe("페이먼트 인쇄본의 균형", () => {
  it("목록 인쇄용 표 폭 규칙이 인쇄 문서에 닿지 않는다(결재란이 종이 폭으로 늘어나 제목을 밀어냈다)", () => {
    const rule = /\.report table:not\(([^)]*)\) \{[^}]*width:/.exec(printCss);
    expect(rule?.[1]).toContain(".print-doc *");
  });
  it("제목과 결재란이 한 줄에 놓이고 제목은 꺾이지 않는다", () => {
    expect(printCss).toMatch(/\.pd-title h1 \{[^}]*white-space: nowrap/);
    expect(printCss).toMatch(/table\.pd-sign \{[^}]*width: \d+pt/);
  });
  it("줄 명세의 합계 줄은 마지막 쪽에 한 번만 찍힌다", () => {
    expect(printCss).toMatch(/\.pd-lines tfoot \{ display: table-row-group; \}/);
  });
});

describe("입력 양식이 위아래 표와 같은 폭을 쓴다", () => {
  it("4칸 격자를 품은 양식은 한 칸짜리 바깥 격자이고, 4칸 격자에 폭 상한이 없다", () => {
    expect(css).toMatch(/\.form-grid:has\(> fieldset\.fields\) \{ grid-template-columns: minmax\(0, 1fr\); \}/);
    const fields = /\.form-grid fieldset\.fields \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(fields).toContain("repeat(4, minmax(0, 1fr))");
    expect(fields).not.toMatch(/max-width/);
  });
});
