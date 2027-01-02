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
import { reportInfo, reportRate } from "@/lib/reportInfo";
import { QuotePrint } from "@/components/QuotePrint";
import { PAGE, payFit, ROOM, roomy } from "@/lib/payPrint";
import { quotePrintLines, quoteTotals } from "@/lib/quotePrint";
import type { Line } from "@/lib/repo/lines";
import { PrintButton } from "@/components/PrintButton";
import { personName } from "@/lib/personName";

const ROOT = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const ledger = fs.readFileSync(path.join(ROOT, "src/app/(app)/ledger/page.tsx"), "utf8");

const logo = { src: "/logo.png", light: "/logo-light.png", width: 1701, height: 298, name: "PLANT8" };
const base = {
  no: 1, registered: "2026.12.01", client: "가", project: "나", eventDate: "", place: "", company: "다", writer: "라",
  supply: "1,000", tax: "부가세", taxAmount: "100", pay: "1,100", payDate: "2026.12.20", bank: "", account: "", holder: "", contact: "", phone: "",
  lines: [], sumExpect: "0", sumExecute: "0", remark: "", signs: [], site: "PLANT8", logo, printed: { at: Date.UTC(2026, 11, 24, 6, 30), by: "홍길동" },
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
    expect(src("src/app/(app)/inbox/page.tsx"), "캘린더도 가로 쪽: 세로면 하루짜리 행사의 이름이 사라진다").toMatch(/@page \{ size: A4 landscape;/);
    expect(ledger).toContain("<style>{LEDGER_PAGE}</style>");
  });
  it("세로로 찍힐 때 금액 칸이 줄바꿈 없이 들어가는 규칙이 있다", () => {
    const m = /@media print and \(orientation: portrait\) \{([\s\S]*?)\n\}/.exec(css);
    expect(m?.[1]).toMatch(/col\.c-n \{ width: /);
  });
});

/** @media print 블록들의 본문만 이어 붙인다(인쇄 문서 규칙이 여러 블록에 흩어져 있다). 한 줄짜리 블록은 그 줄까지만: 아래 화면용 규칙이 섞이지 않게 */
const printCss = [...css.matchAll(/@media print \{(?:([^\n]+)\}|\s*\n([\s\S]*?)\n\})/g)].map((m) => m[1] ?? m[2]).join("\n");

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

describe("인쇄 문서의 숫자는 꺾이지 않는다", () => {
  const line = (num: number, name = "운영 / 스태프") => ({ num, name, price: "1,500,000", qty: "2", day: "1", expect: "3,000,000", execute: "2,500,000" });
  const pay = (n: number, remark = "", more = {}) => renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "", remark, lines: Array.from({ length: n }, (_, i) => line(1001001 + i)), ...more }));
  it("금액·번호 칸은 한 줄이고, 뒤에 오는 규칙이 되돌리지 않는다", () => {
    expect(printCss).toMatch(/\.print-doc :is\(\.n, \.keep\) \{ white-space: nowrap; overflow-wrap: normal; \}/);
    expect(pay(1)).toContain('<td class="keep">1001001</td>');
    expect(ledger).toContain('<td className="keep">{l.code || "-"}</td>');
  });
  it("목록을 그대로 찍을 때 한 줄이 쪽 경계에서 잘리지 않는다", () => {
    expect(css).toMatch(/@media print \{[^\n]*\.tbl-wrap tr \{ break-inside: avoid; \}/);
  });
  it("숫자 칸이 있는 표는 폭을 고정하지 않는다: 고정하면 일곱 자리 번호가 꺾이고 큰 금액이 옆 칸을 덮는다", () => {
    for (const t of ["pd-lines", "rp-lines"]) expect(printCss, t).toMatch(new RegExp(`\\.print-doc table\\.${t} \\{[^}]*table-layout: auto`));
    expect(printCss).toMatch(/\.print-doc\.ledger-print table \{[^}]*table-layout: auto/);
    expect(printCss).toMatch(/\.ledger-print td:last-child \{ min-width: [\d.]+em; \}/); // 이유 칸의 금액
    expect(printCss).toMatch(/\.print-doc \.pd-lines th \{ white-space: nowrap; \}/);
  });
  it("페이먼트는 항목·세부사항이 많을 때만 글자를 줄여 한 쪽에 담는다", () => {
    const dense = (html: string) => /class="print-doc pay-print dense"/.test(html);
    expect(dense(pay(8))).toBe(false); // 실제 자료에서 가장 많은 항목 수
    expect(dense(pay(11))).toBe(false);
    expect(dense(pay(14))).toBe(true);
    expect(dense(pay(25))).toBe(true);
    expect(dense(pay(40))).toBe(true); // 두 쪽짜리도 글자를 키우지 않는다: 종이 여백이 넓으면 세 쪽이 된다
    expect(dense(pay(1, "글\n".repeat(11)))).toBe(false);
    expect(dense(pay(8, "글\n".repeat(12)))).toBe(true);
    expect(dense(pay(12, "", { notes: [{ label: "실행가와 다름", text: "" }, { label: "실행가 바뀜", text: "" }] }))).toBe(true);
    // 금액이 길면 항목 칸이 줄어 이름이 두 줄이 된다
    const big = { price: "123,456,789", qty: "1,234", expect: "1,234,567,890", execute: "1,123,456,789" };
    const long = Array.from({ length: 9 }, (_, i) => line(1001001 + i, "DECORATION(Graphic) / Production Installation"));
    expect(dense(pay(0, "", { lines: long }))).toBe(false);
    expect(dense(pay(0, "", { lines: long.map((l) => ({ ...l, ...big })) }))).toBe(true);
    // 행사명·장소·표시 글이 두 줄이 되면 그 줄도 센다
    const wordy = { project: "[26117] 2026 구글코리아 마케팅 리더십 서밋 및 파트너 어워즈 Google Marketing Live Seoul 연계 부대행사 운영", place: "서울특별시 강남구 테헤란로 521 그랜드 인터컨티넨탈 서울 파르나스 5층 그랜드볼룸" };
    expect(dense(pay(5, "", wordy))).toBe(false);
    expect(dense(pay(12, "", wordy))).toBe(true);
    // 작은 글자가 실제로 작다
    const pt = (sel: string) => Number(new RegExp(`${sel} \\{[^}]*font-size: ([\\d.]+)pt`).exec(printCss)?.[1]);
    expect(pt("\\.print-doc\\.dense table\\.pd-lines")).toBeLessThan(pt("\\.print-doc table\\.pd-lines"));
  });
});

describe("페이먼트 인쇄본의 여백은 종이에 남는 자리를 쓴다", () => {
  const fit = (n: number, name = "운영 / 스태프") => payFit({ ...base, lines: Array.from({ length: n }, (_, i) => ({ num: 1001001 + i, name, price: "1,500,000", qty: "2", day: "1", expect: "3,000,000", execute: "2,500,000" })) });
  it("항목이 적으면 정한 만큼만, 많으면 종이 끝까지 넓힌다. 줄 수를 어떻게 어림하든 한 쪽(두 쪽) 높이를 넘지 않는다", () => {
    expect(fit(1).tall).toBeLessThan(PAGE);
    expect(fit(1).tall).toBeLessThan(fit(3).tall);
    for (const name of ["운영 / 스태프", "EQUIPMENT / LED WALL & SOUND SYSTEM RENTAL", "가".repeat(200)]) for (let n = 0; n <= 100; n++) expect(fit(n, name).tall, `${n} ${name.slice(0, 9)}`).toBeLessThanOrEqual(n < 28 ? PAGE : 2 * PAGE);
    expect(PAGE).toBeLessThan((297 - 28) / 25.4 * 72); // A4 에서 @page 위아래 여백 14mm 씩을 뺀 높이
    expect(printCss).toMatch(/@page \{[^}]*margin: 14mm/);
  });
  it("남는 자리는 브라우저가 나눈다: 글자 수로 어림한 값을 칸 여백에 쓰면 한 줄만 어긋나도 두 쪽이 된다", () => {
    // 두 쪽짜리는 줄이 통째로 다음 쪽으로 넘어가 비는 몫을 종이 여백과 상관없이 남긴다. 긴 이름이 있으면 그만큼 더
    expect(fit(27).gap).toBe(0);
    expect(fit(28)).toMatchObject({ pages: 2, gap: 80 });
    expect(fit(28, "행사 현장 제작물 설치와 철거 ".repeat(12)).gap).toBeGreaterThan(100);
    expect(printCss).toMatch(/\.pay-print \{ display: flex; flex-direction: column; min-height: min\(var\(--tall\), var\(--pages\) \* 98vh - var\(--gap\)\); \}/);
    expect(printCss).toMatch(/\.pay-print > \.pd-lines \{ flex-grow: calc\(6 \* var\(--rows\)\); \}/);
    expect(printCss).not.toMatch(/(?:padding|margin)[^;]*var\(--(?:tall|rows|air)\)/);
    expect(renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "" }))).toMatch(/class="print-doc pay-print" style="--tall:\d+pt;--pages:1;--gap:0pt;--rows:\d+"/);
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
  site: "PLANT8", logo, printed: { at: Date.UTC(2026, 11, 24, 6, 30), by: "홍길동" }, code: "[26048]", info: reportInfo({ project_name: "행사", client_kor: "가", project_date: "2026-07-01", project_place: "", project_target: "300명" }),
  lines: [{ num: 1, cate1: "DECORATION(Graphic)", cate2: "현수막", price: "1,000", qty: "1", day: "1", expect: "1,000", execute: "800", benefit: "200", company: "법인카드 7564", remark: "" }],
  sumExpect: "1,000", sumExecute: "800", sumBenefit: "200", rate: reportRate(1000, 800),
};

describe("출력물 서식 한 벌", () => {
  it("페이먼트·완료보고서·대조표가 같은 머리·꼬리(회사명·출력일)를 쓴다", () => {
    for (const html of [renderToStaticMarkup(createElement(PaymentPrint, { ...base, dueDate: "" })), renderToStaticMarkup(createElement(ReportPrint, report))]) {
      expect(html).toContain('class="pr-head"');
      expect(html).toContain('class="pr-foot"');
      expect(html.match(/<img class="site-logo" src="\/logo\.png"[^>]* alt="PLANT8"/g)).toHaveLength(1); // 결재란이 있는 페이먼트에도 머리에 로고가 한 번
      expect(text(html)).toContain("PLANT8 · 출력일 2026.12.24 15:30 · 홍길동");
    }
    // 페이먼트는 한 쪽에 담는 줄 수를 정해 두었다: 로고가 제목 글자보다 높으면 머리가 높아져 꼬리만 다음 쪽으로 넘어간다
    const pt = (re: RegExp) => Number(re.exec(printCss)?.[1]);
    expect(pt(/\.pr-name > \.site-logo \{[^}]*max-height: (\d+)pt/)).toBeLessThanOrEqual(pt(/\.pr-title h1 \{ font-size: (\d+)pt/));
    expect(ledger).toMatch(/<PrintHead [^>]*site=\{st\.siteName\} logo=\{logoOf\(st\)\}/);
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
  it("띄어쓰기 없는 긴 비고는 그 칸만 글자에서 꺾는다: 표가 종이 밖으로 나가지 않는다", () => {
    const of = (remark: string) => renderToStaticMarkup(createElement(ReportPrint, { ...report, lines: [{ ...report.lines[0], remark }] }));
    expect(of("https://www.example.com/a/b/c")).toContain('<td class="l any">https');
    expect(of("짧은 비고 여러 낱말로 된 긴 설명입니다 그대로 둡니다")).not.toContain("l any");
    // 한글은 폭이 두 배라 붙여 쓴 11자부터 표를 밀었다
    expect(of("아크릴투명수납보관트레이")).toContain("l any");
    expect(of("현장설치철거인건비별")).not.toContain("l any");
    expect(printCss).toMatch(/\.print-doc \.rp-lines td\.any \{ min-width: 20mm; overflow-wrap: anywhere; \}/);
  });
  it("분류 이름은 괄호 앞에서 줄을 바꿀 수 있고, 비고 폭을 숫자로 못 박지 않는다", () => {
    expect(html).toContain("DECORATION<wbr/>(Graphic)");
    // min-width 면 금액이 긴 문서에서 표가 종이보다 넓어져 전체가 작게 찍히고, width 면 자리가 남아도 그 폭에 묶인다
    expect(printCss).not.toMatch(/\.report-print[^{]*td[^{]*\{[^}]*width/);
  });
  it("칸 폭은 글자에 맞춘다: 고정 폭(%)·col 없이 table-layout auto, 낱말은 띄어쓰기에서만 줄바꿈", () => {
    expect(html).not.toMatch(/<table class="rp-lines"><colgroup>/);
    expect(printCss).toMatch(/\.print-doc table\.rp-lines \{[^}]*table-layout: auto/);
    expect(printCss).not.toMatch(/\.rp-lines col\./);
  });
  it("업체 칸(co)은 이름 길이로 커지지 않고 한 줄 말줄임표, 화면에서는 title 로 전체 이름", () => {
    expect(css).toMatch(/@media screen and \(min-width: 761px\), print \{\s*table th\.co \{ width: var\(--co-w\); \}\s*table td\.co \{[^}]*white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
    const files = ["src/components", "src/app"].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)));
    let n = 0;
    for (const f of files)
      for (const m of src(f).matchAll(/<(td|span) className="[^"]*\bco\b[^"]*"[^>]*>/g)) (n++, expect(m[0], f).toMatch(/title=\{/));
    expect(n).toBeGreaterThanOrEqual(4);
    // 업체 칸(PayLeadCells 의 td.co)을 쓰는 표는 머리 칸에도 co 를 붙여 폭이 같다
    for (const f of ["src/app/(app)/payments/page.tsx", "src/app/(app)/inbox/parts.tsx"]) {
      const t = src(f);
      const heads = [...t.matchAll(/<(?:th|SortTh)\b[^>]*>업체\(페이먼트\)/g)].map((m) => m[0]);
      expect(heads.length, f).toBeGreaterThan(0);
      for (const h of heads) expect(h, f).toMatch(/className="co"/);
    }
    expect(renderToStaticMarkup(createElement(ReportPrint, report))).toContain('<td class="l co" title="법인카드 7564">');
  });
  it("화면·인쇄는 줄의 업체·비고 저장값을 글자로 찍지 않고, 줄을 읽을 때 만든 company_text·remark_text 를 쓴다", () => {
    const files = ["src/components", "src/app"].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)));
    for (const f of files) {
      const t = src(f);
      // 입력 칸 기본값(defaultValue)·숨은 값(value)·부품에 넘기는 입력값(company=·remark=)은 저장값 그대로가 맞다
      expect(t, f).not.toMatch(/>\{\s*\(?\s*\w+\.quo_(company|remark)\b/);
      expect(t, f).not.toMatch(/(title|company|remark): \w+\.quo_(company|remark)\b/);
      expect(t, f).not.toMatch(/title=\{\w+\.quo_(company|remark)/);
    }
    const lines = src("src/lib/repo/lines.ts");
    expect(lines).toMatch(/const LINE_COLS = `l\.\*, \$\{lineCompanySql\("l\."\)\} AS company_text, \$\{lineRemarkSql\("l\."\)\} AS remark_text`/);
    expect(lines).toMatch(/company: sqlText\(lineCompanySql\(\)\)/);
    // 화면에 내는 줄을 읽는 곳은 모두 LINE_COLS 로 (SELECT * 는 잠그고 다시 보는 LineRow 만)
    expect(lines).not.toMatch(/rows<Line>\(`SELECT \*|one<Line>\("SELECT \*/);
  });
});

describe("견적서 인쇄 문서", () => {
  const q = src("src/app/(app)/projects/[id]/quotation/page.tsx");
  const line = (v: object) => ({ num: 1, cate1_name: "무대", cate2_name: "조명", quo_price: 1000, quo_soo: 2, quo_day: 1, quo_expect: 2000, quo_execute: 7777, card_num: null, pay_status: "페이먼트등록", company_text: "비밀업체", remark_text: "2일차 포함", ...v }) as unknown as Line;
  const print = (lines: Line[], sum = 2000) => renderToStaticMarkup(createElement(QuotePrint, { site: "PLANT8", logo, printed: report.printed, code: "[26048]", info: report.info, lines: quotePrintLines(lines), sum }));
  it("완료보고서와 같은 머리·행사 정보·항목 표·꼬리로 찍는다", () => {
    const html = print([line({})]);
    for (const c of ["pr-head", "pd-info", "rp-lines", "pr-foot"]) expect(html).toContain(`class="${c}"`);
    for (const s of ["견적서", "[26048] · 견적 1건", "행사명 행사", "클라이언트 가", "무대 조명 1,000 2 1 2,000 2일차 포함", "총합계 (부가세 별도) 2,000"]) expect(text(html)).toContain(s);
    expect(q).toMatch(/className="report has-print"[\s\S]*<QuotePrint/);
  });
  it("합계는 부가세 별도·부가세·부가세 포함 세 줄이고, 부가세는 합계에서 한 번 세어 원 미만을 반올림한다. 세 줄은 쪽이 갈라지지 않는다", () => {
    expect(text(print([line({})], 53_000_000))).toContain("총합계 (부가세 별도) 53,000,000 부가세 (10%) 5,300,000 총합계 (부가세 포함) 58,300,000");
    expect([quoteTotals(1234), quoteTotals(1235), quoteTotals(0)]).toEqual([{ net: "1,234", vat: "123", gross: "1,357" }, { net: "1,235", vat: "124", gross: "1,359" }, { net: "0", vat: "0", gross: "0" }]);
    expect(printCss).toMatch(/\.rp-lines tfoot \{ break-before: avoid; break-inside: avoid; \}/);
  });
  it("클라이언트에게 나가는 문서라 실행가·매출이익·업체·상태가 없다", () => {
    const t = text(print([line({})]));
    for (const s of ["실행", "이익", "수익률", "업체", "상태", "페이먼트", "7,777"]) expect(t).not.toContain(s);
  });
  it("견적가 0원 항목(추가 지출·조정)은 화면처럼 모두 찍고, 법인카드 항목은 줄·비고·건수에서 뺀다", () => {
    const all = [line({ num: 1 }), line({ num: 2, quo_price: 615454, quo_day: 0, quo_expect: 0 }), line({ num: 3, card_num: 7, quo_expect: 0, remark_text: "답사 점심 4명" }), line({ num: 4, quo_expect: -500 }), line({ num: 5, pay_status: "조정", quo_expect: 0 }), line({ num: 6, pay_status: "법카사용", quo_expect: null, remark_text: "답사 주차비" })];
    expect(quotePrintLines(all).map((l) => l.num)).toEqual([1, 2, 4, 5]);
    const t = text(print(all));
    expect(t).toContain("견적 4건");
    for (const s of ["답사 점심", "답사 주차비"]) expect(t).not.toContain(s);
    // 견적가가 있는 옛 법인카드 항목은 총합계와 맞게 찍되 사용 내용은 가린다
    expect(quotePrintLines([line({ num: 7, card_num: 8, remark_text: "답사 점심" })])).toMatchObject([{ num: 7, expect: "2,000", remark: "" }]);
  });
  it("조정 항목의 비고(내부 사유)는 찍지 않는다", () => {
    expect(quotePrintLines([line({ pay_status: "조정" }), line({ quo_execute: -1 })]).map((l) => l.remark)).toEqual(["", ""]);
  });
  it("띄어쓰기 없는 긴 비고·소분류는 완료보고서와 같은 규칙(td.any)으로 그 칸만 글자에서 줄을 바꾸고, 금액 칸은 한 줄로 둔다", () => {
    const url = "https://www.example.com/a/b/c";
    expect(print([line({ remark_text: url })])).toContain(`<td class="l any">${url}`);
    expect(print([line({ cate2_name: url })])).toContain(`<td class="l any">${url}`);
    const plain = print([line({})]);
    expect(plain).not.toContain("l any");
    expect(plain).toContain('<td class="n">2,000</td>');
    expect(printCss).toMatch(/\.print-doc \.rp-lines td\.n \{[^}]*white-space: nowrap/);
  });
});

describe("소제목 위 여백", () => {
  it("견적서·완료보고서의 소제목은 위 표와 표의 한 줄 여백보다 넓게 떨어진다(가로선 사이에 끼어 표의 한 줄로 읽혔다)", () => {
    const [top, bottom] = /\.print-doc h2 \{[^}]*margin: (\d+)pt 0 (\d+)pt/.exec(printCss)!.slice(1).map(Number);
    expect(top).toBeGreaterThanOrEqual(2 * bottom);
    expect(top).toBeGreaterThanOrEqual(16);
  });
});

describe("목록 인쇄", () => {
  it("인쇄하는 표의 오른쪽 끝 선이 쪽 경계에서 잘리지 않는다: 감싼 상자가 표만큼 늘고 여유를 남긴다(표마다 폭을 줄여 맞추지 않는다)", () => {
    const rules = css.match(/:is\(\.print-doc, \.tbl-wrap\) \{[^}]*\}/g) ?? [];
    expect(rules).toEqual([":is(.print-doc, .tbl-wrap) { box-sizing: border-box; min-width: min-content; padding-right: 2px; }"]);
    expect(css).not.toMatch(/table[^{}]*\{[^}]*width: calc\(100% - [\d.]+(pt|px)\)/);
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
  it("찍을 것이 없으면 출력 단추만 흐려지고 옆 안내나 풍선 글은 없다", () => {
    const off = renderToStaticMarkup(createElement(PrintButton, { label: "출력", off: "없음" }));
    expect(off).toBe('<button type="button" class="btn noprint" disabled="">출력</button>');
    expect(renderToStaticMarkup(createElement(PrintButton, { label: "출력" }))).not.toMatch(/disabled/);
    expect(ledger).toMatch(/<PrintButton label="출력" off=\{printLines\.length \? undefined : /);
  });
});

describe("완료보고서 화면과 인쇄본의 정보", () => {
  const html = text(renderToStaticMarkup(createElement(ReportPrint, report)));
  const page = src("src/app/(app)/projects/[id]/preview/page.tsx");
  it("인쇄본에 머리 정보가 모두 있고 수익률을 목록과 같은 이름으로 적는다", () => {
    for (const s of ["행사명 행사", "클라이언트 가", "행사일 2026.07.01", "장소 -", "규모 300명", "총합계 (부가세 별도)", "수익률 20.00%"]) expect(html).toContain(s);
  });
  it("화면도 같은 한 곳(reportInfo)에서 받고 이름표를 따로 적지 않는다", () => {
    expect(page).toContain("info.map(");
    expect(page).toContain("{rate}</td>");
    expect(page).not.toMatch(/<dt>[가-힣]/);
    for (const f of ["ReportPrint", "QuotePrint", "PrintInfo"]) expect(src(`src/components/${f}.tsx`)).not.toMatch(/<th>(행사명|클라이언트|행사일|장소|규모|대상)</);
  });
});

describe("견적서 화면", () => {
  const page = src("src/app/(app)/projects/[id]/quotation/page.tsx");
  it("인쇄 단추가 있고, 찍을 항목이 없으면 막는다", () => expect(page).toMatch(/const printed = quotePrintLines\(lines\);[\s\S]*lines=\{printed\}[\s\S]*<PrintButton off=\{printed\.length \?/));
  it("고칠 수 있는 항목만 실행가 화면의 그 항목으로 가는 링크를 둔다", () => expect(page).toMatch(/lineEditable\(l, p, pay\) &&[\s\S]*lineHref\(p\.pro_num, l\.num\)/));
});

describe("인쇄한 사람과 긴 글자", () => {
  it("직원 이름이 빈칸뿐이면 아이디를 쓴다", () => {
    expect(personName(" 홍길동 ", "hong")).toBe("홍길동");
    for (const blank of [null, "", " ", "\u3000"]) expect(personName(blank, "hong")).toBe("hong");
    for (const f of ["src/app/(app)/ledger/page.tsx", "src/app/(app)/payments/request/page.tsx", "src/app/(app)/projects/[id]/preview/page.tsx", "src/app/(app)/projects/[id]/quotation/page.tsx"]) expect(src(f), f).toMatch(/at: Date\.now\(\), by: personName\(me\.neo_name, me\.neo_id\)/);
  });
  it("머리·꼬리의 회사명·이름·검색어는 제 몫 안에서 줄을 바꾼다", () => {
    expect(printCss).toMatch(/:is\(\.pr-title p, \.pr-meta, \.pr-foot > span\) \{[^}]*overflow-wrap: anywhere/);
    expect(printCss).toMatch(/\.pr-meta \{[^}]*max-width: 45%/);
    expect(printCss).toMatch(/\.pr-foot > span:last-child \{[^}]*max-width: 60%/);
  });
  it("인쇄 단추는 인쇄에서 빠진다", () => {
    expect(renderToStaticMarkup(createElement(PrintButton))).toBe('<button type="button" class="btn noprint">인쇄</button>');
  });
});

describe("인쇄물 모양(사용자 확정 27-01-01)", () => {
  const decl = (sel: string) => new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(printCss)?.[1] ?? "";
  it("색은 맨 위 이름값 한 곳에서 정한다", () => {
    const fixed = { ink: "#212524", line: "#b3bab7", accent: "#4f9e82", bar: "#4e7165", th: "#ebefed", key: "#f2f4f3", total: "#ebefee", sign: "#7d8783" };
    for (const [n, v] of Object.entries(fixed)) expect(css.match(new RegExp(`--doc-${n}: (#\\w+);`, "g")), n).toEqual([`--doc-${n}: ${v};`]);
    // 인쇄 문서 규칙에 색을 직접 적으면 일부 문서만 옛 색으로 남는다
    const bad = [...printCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, d]) => /\.(print-doc|pr-|pd-|rp-|pay-print|leave-print|ledger-print|lp-print|roomy|dense)/.test(sel) && /#[0-9a-f]{3,8}\b/i.test(d));
    expect(bad.map((m) => m[1].trim())).toEqual([]);
  });
  it("머리 띠·제목·표 머리·이름 칸·소제목 띠·합계·결재란이 그 이름을 쓴다", () => {
    expect(decl(".pr-head")).toMatch(/border: solid var\(--doc-ink\); border-width: 3pt 0 1\.5pt/);
    expect(decl(".pr-head::before")).toMatch(/width: 17%; height: 3pt; background: var\(--doc-accent\)/);
    expect(decl(".pr-title h1")).toContain("font-size: 21pt");
    expect(decl(".print-doc table :is(th, td)")).toContain("border: solid var(--doc-line)");
    expect(decl(".print-doc th")).toContain("background: var(--doc-th)");
    expect(decl(".print-doc table.pd-info th")).toContain("background: var(--doc-key)");
    expect(decl(".print-doc h2::before")).toMatch(/width: 3pt;.*background: var\(--doc-bar\)/);
    expect(decl(".print-doc table.pd-sign :is(th, td)")).toContain("solid var(--doc-sign)");
    for (const s of [".print-doc tfoot td", ".print-doc .pd-info .pay > *"]) expect(decl(s), s).toContain("background: var(--doc-total)");
    expect(printCss.match(/tfoot td[^{}]*\{[^}]*background/g)).toHaveLength(1); // 합계 바탕은 문서마다 따로 두지 않는다
  });
  it("바탕색을 쓰는 인쇄 문서는 배경 인쇄를 꺼도 바탕이 찍힌다", () => expect(decl(".print-doc")).toContain("print-color-adjust: exact"));
  it("흑백으로 찍어도 글자가 바탕보다 뚜렷하다", () => {
    const light = (n: string) => { const h = new RegExp(`--doc-${n}: #(\\w+);`).exec(css)![1]; const [r, g, b] = [0, 2, 4].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (const f of ["ink", "sub"]) for (const b of ["th", "key", "total"]) expect((light(b) + 0.05) / (light(f) + 0.05), `${f} ${b}`).toBeGreaterThan(7);
    expect(1.05 / (light("line") + 0.05)).toBeGreaterThan(1.9); // 가로선
  });
  it("줄 사이는 한 쪽에 넉넉히 드는 문서만 넓힌다", () => {
    const rows = (n: number, s = "짧은 글"): [string, number][][] => Array.from({ length: n }, () => [[s, 10]]);
    expect(roomy(rows(7), ROOM.tall)).toBe(true);
    expect(roomy(rows(14), ROOM.tall)).toBe(false);
    expect(roomy(rows(7, "가".repeat(40)), ROOM.tall)).toBe(false);
    expect(renderToStaticMarkup(createElement(ReportPrint, report))).toContain('class="print-doc report-print roomy"');
    expect(renderToStaticMarkup(createElement(ReportPrint, { ...report, lines: Array(20).fill(report.lines[0]) }))).toContain('class="print-doc report-print"');
    expect(ledger).toMatch(/roomy\(printLines\.map/);
    for (const c of ["quote-print", "report-print", "ledger-print"]) expect(printCss).toContain(`.print-doc.${c}.roomy `);
  });
});
