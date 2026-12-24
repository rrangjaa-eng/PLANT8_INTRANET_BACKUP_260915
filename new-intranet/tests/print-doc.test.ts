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
import { ReportPrint } from "@/components/ReportPrint";
import { PrintButton } from "@/components/PrintButton";
import { lineCompanyText, lineRemarkText } from "@/lib/rules";

const ROOT = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const ledger = fs.readFileSync(path.join(ROOT, "src/app/(app)/ledger/page.tsx"), "utf8");

const base = {
  no: 1, registered: "2026.12.01", client: "가", project: "나", eventDate: "", place: "", company: "다", writer: "라",
  supply: "1,000", tax: "부가세", taxAmount: "100", pay: "1,100", payDate: "2026.12.20", bank: "", account: "", holder: "", contact: "", phone: "",
  lines: [], sumExpect: "0", sumExecute: "0", remark: "", signs: [], site: "PLANT8", printed: "2026.12.24",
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
    expect(printCss).toMatch(/\.pr-title h1 \{[^}]*white-space: nowrap/);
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

const src = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const report = {
  site: "PLANT8", printed: "2026.12.24", code: "[26048]", project: "행사", target: "", eventDate: "2026.07.01", place: "", client: "가",
  lines: [{ num: 1, cate1: "DECORATION(Graphic)", cate2: "현수막", price: "1,000", qty: "1", day: "1", expect: "1,000", execute: "800", benefit: "200", company: "법인카드 7564", remark: "" }],
  sumExpect: "1,000", sumExecute: "800", sumBenefit: "200", rate: "20.00%",
};

describe("출력물 서식 한 벌", () => {
  it("페이먼트·완료보고서·대조표가 같은 머리·꼬리(회사명·출력일)를 쓴다", () => {
    for (const html of [renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "" })), renderToStaticMarkup(createElement(ReportPrint, report))]) {
      expect(html).toContain('class="pr-head"');
      expect(html).toContain('class="pr-foot"');
      expect(text(html)).toContain("PLANT8 · 출력일 2026.12.24");
    }
    expect(ledger).toMatch(/<PrintHead [^>]*site=\{st\.siteName\}/);
    expect(ledger).toMatch(/<PrintFoot /);
    // 문서마다 따로 있던 머리 규칙은 없어졌다
    expect(css).not.toMatch(/\.(pd-head|pd-title|lp-head|lp-foot)\b/);
  });
  it("쪽마다 쪽 번호가 찍힌다", () => {
    expect(printCss).toMatch(/@bottom-right \{ content: counter\(page\) " \/ " counter\(pages\)/);
  });
});

describe("완료보고서 인쇄 문서", () => {
  const html = renderToStaticMarkup(createElement(ReportPrint, report));
  it("화면 표 대신 인쇄 문서를 찍는다", () => {
    expect(src("src/app/(app)/projects/[id]/preview/page.tsx")).toMatch(/className="report has-print[^"]*"[\s\S]*<ReportPrint/);
  });
  it("합계 줄은 마지막 쪽에 한 번만, 머리 줄은 쪽마다", () => {
    expect(printCss).toMatch(/\.rp-lines tfoot \{ display: table-row-group; \}/);
    expect(printCss).toMatch(/\.rp-lines thead \{ display: table-header-group; \}/);
  });
  it("빈 등록일 칸이 없고, 낱말을 가운데서 자르지 않는다", () => {
    expect(text(html)).not.toContain("등록일");
    expect(printCss).toMatch(/\.print-doc \.rp-lines th, \.print-doc \.rp-lines td \{[^}]*word-break: keep-all; overflow-wrap: break-word/);
  });
  it("칸 폭은 글자에 맞춘다: 고정 폭(%)·col 없이 table-layout auto, 낱말은 띄어쓰기에서만 줄바꿈", () => {
    expect(html).not.toMatch(/<table class="rp-lines"><colgroup>/);
    expect(printCss).toMatch(/\.print-doc table\.rp-lines \{[^}]*table-layout: auto/);
    expect(printCss).not.toMatch(/\.rp-lines col\./);
  });
  it("법인카드 줄의 업체 칸은 「법인카드 끝번호」", () => {
    expect(lineCompanyText({ card_num: 3, pay_status: "법카사용", quo_execute: 1, quo_company: "7564" })).toBe("법인카드 7564");
    expect(lineCompanyText({ card_num: null, pay_status: "", quo_execute: 1, quo_company: " 가업체 " })).toBe("가업체");
  });
  it("법인카드 줄의 비고는 고정 글자 「카드사용」 대신 직원이 적은 사용 내용", () => {
    const card = { card_num: 3, pay_status: "법카사용", quo_execute: 1, quo_remark: "카드사용" };
    expect(lineRemarkText({ ...card, card_remark: " 목걸이명찰 " })).toBe("목걸이명찰");
    expect(lineRemarkText({ ...card, card_remark: "" })).toBe("카드사용");
    expect(lineRemarkText({ card_num: null, pay_status: "", quo_execute: 1, quo_remark: "현장 결제", card_remark: "무시" })).toBe("현장 결제");
  });
  it("업체 칸(co)은 이름 길이로 커지지 않고 한 줄 말줄임표, 화면에서는 title 로 전체 이름", () => {
    expect(css).toMatch(/@media screen and \(min-width: 761px\), print \{\s*table th\.co \{ width: 150px; \}\s*table td\.co \{[^}]*white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
    const files = ["src/components", "src/app"].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)));
    let n = 0;
    for (const f of files)
      for (const m of src(f).matchAll(/<(td|span) className="[^"]*\bco\b[^"]*"[^>]*>/g)) (n++, expect(m[0], f).toMatch(/title=\{/));
    expect(n).toBeGreaterThanOrEqual(4);
    expect(renderToStaticMarkup(createElement(ReportPrint, report))).toContain('<td class="l co" title="법인카드 7564">');
  });
  it("줄 비고를 보이는 화면은 quo_remark 를 그대로 찍지 않고 lineRemarkText 를 쓴다", () => {
    const files = fs.readdirSync(path.join(ROOT, "src/app"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    for (const f of files) expect(src(path.join("src/app", f)), f).not.toMatch(/>\{l\.quo_remark\}</);
    expect(src("src/lib/repo/lines.ts")).toMatch(/SELECT c\.used_remark FROM CARD_USED c WHERE c\.num = l\.card_num\) AS card_remark/);
  });
});

describe("견적서 인쇄 (전용 양식 없이 화면 인쇄만 깔끔히)", () => {
  const q = src("src/app/(app)/projects/[id]/quotation/page.tsx");
  it("입력 줄 양식과 안내문은 인쇄에서 빠진다", () => {
    expect(q).toMatch(/<ActionForm action=\{addQuoteLines\} className="[^"]*\bnoprint\b/);
    expect(q).toMatch(/<p className="muted noprint">/);
  });
  it("「상태」 칸은 머리·칸·합계 칸이 함께 빠지고, 합계 줄에 빠지는 칸을 걸친 칸이 없다", () => {
    expect(q).toMatch(/className="print-drop">상태</);
    expect(q).toMatch(/<td className="print-drop">\{lineStateOf/);
    const foot = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(q)?.[1] ?? "";
    expect(foot).toContain('<td className="print-drop" />');
    expect(foot).not.toMatch(/colSpan=\{2\} \/>/);
  });
  it("목록 인쇄에서 숫자·낱말을 가운데서 끊지 않는다 (anywhere 는 칸을 한 글자 폭까지 줄인다)", () => {
    expect(printCss).toMatch(/\.box:not\(:has\(\.report\)\) \.tbl-wrap td \{[^}]*overflow-wrap: break-word/);
    // 인쇄 문서·목록 표 어디에도 anywhere 가 숫자 칸에 닿지 않게: 쓰는 곳은 금액 칸(td.n)을 따로 nowrap 으로 둔다
    for (const m of printCss.matchAll(/([^{}]+)\{[^}]*overflow-wrap: anywhere[^}]*\}/g)) expect(m[1].trim(), "anywhere 를 쓰는 표 규칙").toMatch(/m-lines|print-doc|pd-remark|wrap/);
  });
  it("인쇄에서 빼는 칸은 칸 폭 정의(col)까지 함께 뺀다: 표에 col 이 있으면 print-drop col 이 있다", () => {
    expect(printCss).toMatch(/\.print-drop \{ display: none !important; \}/);
    const files = fs.readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    for (const f of files) {
      for (const t of src(path.join("src", f)).match(/<table[\s\S]*?<\/table>/g) ?? []) {
        if (!t.includes("print-drop") || !/<col[\s/>]/.test(t)) continue;
        expect(t, f).toMatch(/<col [^>]*className="[^"]*print-drop/);
      }
    }
  });
});

describe("대조표 0건 출력", () => {
  it("찍을 것이 없으면 출력 단추가 흐려지고 까닭이 보인다", () => {
    const off = renderToStaticMarkup(createElement(PrintButton, { label: "출력", off: "없음" }));
    expect(off).toMatch(/disabled=""/);
    expect(off).toContain('title="없음"');
    expect(renderToStaticMarkup(createElement(PrintButton, { label: "출력" }))).not.toMatch(/disabled/);
    expect(ledger).toMatch(/<PrintButton label="출력" off=\{lines\.length \? undefined : /);
  });
});
