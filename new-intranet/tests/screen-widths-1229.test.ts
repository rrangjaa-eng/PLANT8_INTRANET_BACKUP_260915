/**
 * 좁은 PC·휴대폰·종이에서 겹침·잘림이 다시 생기지 않게 막는 모양 규칙(12-29 화면 검토 54~62).
 * 폭을 정하는 규칙끼리 우선순위가 어긋나거나 빠진 곳이 있어 생겼던 것들이라, 규칙의 값과 선택자를 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Cates, CompanyFix, LineCells } from "@/components/LineCells";
import { DueMoved } from "@/components/PayCells";
import { BREAKPOINTS } from "@/lib/breakpoints";
import { rulesOf } from "./css-dup.test";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (o) => ({ ...(await o<object>()), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));

const ROOT = path.resolve(__dirname, "..");
const src = (f: string) => fs.readFileSync(path.join(ROOT, "src", f), "utf8");
const rules = rulesOf(src("app/globals.css"));
const PHONE = `@media screen and (max-width: ${BREAKPOINTS.phoneMax}px)`;
/** ctx(@media 머리, 없으면 "") 안에서 그 선택자가 정한 값 */
const val = (sel: string, p: string, ctx = "") => rules.filter((r) => r.ctx === ctx && r.sel.includes(sel)).flatMap((r) => r.decls.filter((d) => d.p === p).map((d) => d.v)).at(-1);
/** 크기는 globals.css 맨 위 이름(--f-body 등)으로 적으므로 이름이면 정한 값을 찾는다 */
const named = (v?: string) => { const n = /^var\((--[\w-]+)\)$/.exec(v ?? "")?.[1]; return n ? val(":root", n) : v; };
const px = (v?: string) => Number(/^(\d+)px$/.exec(named(v) ?? "")?.[1] ?? 0);

describe("좁은 PC의 입력 표", () => {
  it("견적서 새 항목 칸의 최소 폭을 푸는 규칙이 .entry-tbl 의 숫자 칸 최소 폭보다 우선이다", () => {
    expect(val(".entry-tbl table.quote-tbl :is(td input, td select, td.pick)", "min-width", `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px)`)).toBe("0");
  });
  it("실행가 표의 금액 칸은 아홉 자리, 수량·일 칸은 네 자리가 들어간다", () => {
    expect(px(val(".lines-tbl input.cell.n.in", "min-width"))).toBeGreaterThanOrEqual(82);
    expect(px(val(".lines-tbl input.cell.n.in", "min-width", PHONE))).toBeGreaterThanOrEqual(108); // 휴대폰은 글자가 16px
    expect(px(val(".lines-tbl td.few input.cell.n.in", "min-width", PHONE))).toBeGreaterThanOrEqual(54);
    expect(px(val(".lines-tbl td.few input.cell.n.in", "min-width"))).toBeGreaterThanOrEqual(46);
  });
  /** 1280px(메뉴 접힘)·1440px(메뉴 펼침)에서 표가 쓸 수 있는 폭. 브라우저에서 잰 값(2026-12-29, 배율을 걸기 전). 배율이 걸린 창은 자리가 1200px 보다 좁아져 아래 좁은 규칙이 맡는다 */
  const ROOM = 1188;
  /** 칸 폭으로 정해지지 않는 다섯 칸: 선택 53, 견적가 85·매출이익 90(「-123,123,123」까지), 수정 120, 페이먼트 79. 브라우저에서 잰 값 */
  const REST = 53 + 85 + 90 + 120 + 79;
  const GAP = 7; // td 안쪽 여백 3px 둘과 줄 1px
  it("실행가 표의 업체 칸은 여덟 자가 들어가고, 모자란 폭은 분류 칸에서 빼 1280px·1440px 에서 옆으로 밀리지 않는다", () => {
    const co = '.lines-tbl input.cell.in[name$="company"]', pick = ".lines-tbl td.pick :is(select, input).cell.in";
    expect(px(val(co, "min-width"))).toBeGreaterThanOrEqual(96);
    expect(px(val(co, "min-width", PHONE))).toBeGreaterThanOrEqual(124);
    const cols = [px(val(pick, "min-width")) * 2, px(val(".lines-tbl input.cell.n.in", "min-width")) * 2, px(val(".lines-tbl td.few input.cell.n.in", "min-width")) * 2, px(val(co, "min-width"))];
    for (const c of cols) expect(c).toBeGreaterThan(0);
    // 비고는 「조정」 표시와 적는 칸이 나란할 때 138px 까지 넓어진다
    expect(cols.reduce((a, b) => a + b, 0) + 7 * GAP + 138 + REST).toBeLessThanOrEqual(ROOM);
    // 이 표의 글자는 12px 밑으로 줄이지 않는다
    for (const r of rules.filter((x) => x.sel.some((s) => s.startsWith(".lines-tbl"))).flatMap((x) => x.decls)) if (r.p === "font-size") expect(px(r.v)).toBeGreaterThanOrEqual(12);
  });
  /**
   * 1024px(1280 화면 125%)에서 표가 놓인 자리. 같은 창이라도 왼쪽 메뉴를 펼치거나 「크게 보기」를 켜면 자리가 좁아지므로 규칙은 창 폭이 아니라 표 상자의 폭으로 가른다.
   * 아래 숫자는 모두 브라우저에서 잰 값(2026-12-29)
   */
  const NARROW = 958;
  const AT = `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px) / @container lines (max-width: 1199px)`;
  /** 나란히 놓을 폭이 정말 없는 자리. 이보다 넓으면(노트북 1366 = 1177px) 손잡이·고르는 칸, 「조정」·비고, 「수정」·「복사」를 한 줄에 둔다(사용자 지적 2026-12-31) */
  const STACK = `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px) / @container lines (max-width: 1099px)`;
  it("자리가 좁으면 실행가 표를 줄여 1024px 에서도 옆으로 밀리지 않는다. 창 폭으로 가르지 않는다", () => {
    expect(val(".tbl-wrap.lines-tbl", "container", `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px)`)).toBe("lines / inline-size");
    /** 좁은 자리에서 이기는 값: 좁은 규칙에 없으면 기본 규칙 */
    const w = (sel: string, p = "min-width") => px(val(sel, p, STACK) ?? val(sel, p, AT) ?? val(sel, p));
    const money = w(".lines-tbl input.cell.n.in"), few = w(".lines-tbl td.few input.cell.n.in"), fewCol = Math.max(few + 5, w(".lines-tbl td.few", "width"), w(".lines-tbl td.few"));
    // 분류 칸은 고르는 칸과 읽기만 하는 글(span) 가운데 넓은 쪽이 정한다
    const pick = Math.max(w(".lines-tbl td.pick :is(select, input).cell.in"), w(".lines-tbl span.cell:not(.n)")), co = w('.lines-tbl input.cell.in[name$="company"]'), remark = w(".lines-tbl input.cell.in:not(.n)"), acts = w(".lines-tbl td.row-actions");
    for (const x of [money, few, pick, co, remark, acts]) expect(x).toBeGreaterThan(0);
    expect(few).toBeGreaterThanOrEqual(42); // 「1,600」
    expect(money).toBeGreaterThanOrEqual(82); // 아홉 자리
    expect(co).toBeGreaterThanOrEqual(96); // 여덟 자
    // 선택 22, 견적가 70, 매출이익 74, 페이먼트 72 는 글자가 정한다. 여백은 2px 둘과 줄 1px
    expect(money * 2 + (fewCol - 5) * 2 + pick * 2 + co + remark + acts + 22 + 70 + 74 + 72 + 12 * 5).toBeLessThanOrEqual(NARROW);
    // 폭 숫자만으로는 알 수 없는 것: 위아래로 놓고 줄을 바꾸는 규칙이 빠지면 칸이 다시 넓어진다
    for (const [sel, p, v] of [
      [".lines-tbl td.row-actions", "white-space", "normal"], [".lines-tbl td.row-actions", "width", "80px"], [".lines-tbl td", "padding", "3px 2px"], [".lines-tbl .cell.calc:not(input)", "padding", "3px 0"],
      [".lines-tbl span.cell:not(.n)", "white-space", "normal"], [".lines-tbl span.cell:not(.n)", "overflow-wrap", "anywhere"], [".lines-tbl td.pick-cell .line-move", "display", "flex"], [".lines-tbl td.pick-cell .line-move", "width", "22px"],
      ['.lines-tbl td.pick-cell input[type="checkbox"]', "display", "block"], [".lines-tbl .adjust-remark > input.cell.in", "flex-basis", "100%"],
    ]) expect(val(sel, p, STACK) ?? val(sel, p, AT), `${sel} ${p}`).toBe(v);
    // 폭이 남는 자리에서는 두 줄로 가르지 않는다
    for (const [sel, p] of [[".lines-tbl td.row-actions", "white-space"], [".lines-tbl td.pick-cell .line-move", "display"], [".lines-tbl .adjust-remark", "flex-wrap"]]) expect(val(sel, p, AT), `${sel} ${p}`).toBeUndefined();
    const byWindow = rules.filter((r) => /max-width/.test(r.ctx) && !r.ctx.includes("@container") && r.ctx !== PHONE && r.sel.some((x) => x.startsWith(".lines-tbl")));
    expect(byWindow.map((r) => r.sel[0])).toEqual([]);
  });
  it("위의 폭 규칙이 가리키는 상자·칸이 실제 실행가 표에 있다", () => {
    const page = src("app/(app)/projects/[id]/lines/page.tsx"), cells = src("components/LineCells.tsx");
    // 폭을 재는 상자(lines)가 표를 바로 감싸고, 실행가 표는 하나다
    expect(page.match(/lines-tbl/g)).toHaveLength(1);
    const table = /<div className="tbl-wrap tbl-cyan lines-tbl">\s*<table>([\s\S]*?)<\/table>/.exec(page)![1];
    for (const x of ["<LineCells", "<LineMove", 'className="c pick-cell"', 'className="row-actions"', 'type="checkbox"']) expect(table, x).toContain(x);
    expect(cells.match(/<td className="pick">/g)!.length).toBeGreaterThanOrEqual(2);
    expect(cells.match(/<td className="few">/g)).toHaveLength(2);
    for (const x of ['className="row-actions"', 'className="adjust-remark"', 'name="l_company"']) expect(cells, x).toContain(x);
    expect(src("components/LineOrder.tsx")).toContain("line-move");
  });
  it("가장 좁은 PC 폭에서는 업체 칸을 줄여 페이먼트 목록이 옆으로 밀리지 않는다", () => {
    const w = px(val(":root", "--co-w", `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px) and (max-width: ${BREAKPOINTS.tightPcMax}px)`));
    expect(w).toBeGreaterThan(100);
    expect(w).toBeLessThanOrEqual(130);
  });
});

describe("휴대폰", () => {
  it("자료 가져오기·전환 뒤·메일 기록 표의 긴 글 칸은 줄을 바꾼다(.wrap)", () => {
    const sync = src("app/(app)/settings/sync/page.tsx"), after = src("app/(app)/settings/sync/after-cutover/page.tsx"), set = src("app/(app)/settings/page.tsx");
    expect(sync).not.toMatch(/<td>\{r\.detail\}/);
    expect(sync).toContain('<td className="wrap">{CUTOVER_KEEP}</td>');
    expect(sync).not.toMatch(/<td>\s*(프로젝트, 견적 항목|\{wipes)/);
    expect(after).toContain('<td className="wrap">{d.label}');
    expect(after).toContain('<td className="wrap prewrap"><Change');
    expect(set).toContain('<td className="wrap">{l.error');
    // 줄바꿈이 뜻 있는 값(.prewrap)은 휴대폰에서도 그 줄바꿈을 지킨다
    expect(val(":is(.tbl-wrap:not(.m-cards), .taxrules) td.wrap.prewrap", "white-space", PHONE)).toBe("pre-wrap");
  });
  it("표 밖의 작은 단추도 누름 크기 두 값(--touch·--touch-cell)을 쓴다", () => {
    expect(val(".seg-tabs a", "min-height", PHONE)).toBe("var(--touch)");
    expect(val(".main .del", "min-height", PHONE)).toBe("var(--touch)");
    expect(val(".line-move > button", "height", PHONE)).toBe("var(--touch-cell)");
    expect(val(".tbl-wrap:not(.m-cards) th.sortable", "height", PHONE)).toBe("var(--touch-cell)");
    expect(val("button.why:not(.btn)::before", "position", PHONE)).toBe("absolute");
  });
  it("한 줄씩 쌓이는 두 기준 매출에는 세로줄이 없다", () => {
    expect(val(".basis-sum", "grid-template-columns", PHONE)).toBe("1fr");
    expect(val(".basis-sum > div + div", "border-left", PHONE)).toBe("0");
  });
});

describe("결재 칸", () => {
  it("반려 칸을 펼쳐도 옆 단추와 줄이 맞는다: 단추를 품은 안쪽 묶음까지 글자 줄로 맞춘다", () => {
    expect(val("table.sign + .row-actions > .row-actions", "align-items")).toBe("baseline");
  });
});

describe("인쇄에서 빼는 것", () => {
  it("이전 지급예정일(「…에서 바뀜」)은 noprint 로 뺀다", () => {
    const html = renderToStaticMarkup(createElement(DueMoved, { c: { at: "2026-12-10", before: "2026.12.20" } as never }));
    expect(html).toMatch(/class="[^"]*\bdue-moved\b[^"]*\bnoprint\b/);
  });
  it("종이에서 숨기는 규칙이 화면 규칙에 져서 그대로 찍히지 않는다: !important 가 없으면 같은 클래스에 더 센 display 규칙이 없다", () => {
    const weight = (s: string) => (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)(?!is|not|has|where)[\w-]+/g) ?? []).length;
    const bad = rules
      .filter((r) => /^@media print$/.test(r.ctx) && r.decls.some((d) => d.p === "display" && d.v === "none"))
      .flatMap((r) => r.sel)
      .filter((s) => {
        const cls = /\.([\w-]+)(?:::?[\w-]+(?:\([^)]*\))?)*$/.exec(s)?.[1];
        return !!cls && rules.some((o) => o.ctx === "" && o.decls.some((d) => d.p === "display" && d.v !== "none") && o.sel.some((x) => new RegExp(`\\.${cls}$`).test(x) && weight(x) > weight(s)));
      });
    expect(bad).toEqual([]);
  });
  it("결재 대기의 「결재」 칸은 낱말마다 꺾이지 않는다", () => {
    expect(val(".box:not(:has(.report)) .tbl-wrap td.step :is(.sub, .printonly)", "white-space", "@media print")).toBe("nowrap");
  });
});

describe("떠 있는 안내", () => {
  it("안내 높이만큼 쪽 끝을 비워 겹친 칸이 가려진 채로 있지 않게 한다", () => {
    expect(val("body", "padding-bottom", "@media screen")).toBe("calc(var(--toast-h, 0px) * var(--big, 1))");
    expect(val("html", "scroll-padding-bottom")).toContain("var(--toast-h, 0px)");
    expect(val("html", "scroll-padding-bottom", PHONE)).toContain("var(--toast-h, 0px)");
    expect(src("components/Toast.tsx")).toContain('"--toast-h"');
  });
});

describe("실행가 등록 화면을 인쇄하면 모든 칸이 글자로 나온다(결정 2026-12-29 화면-1)", () => {
  // 적는 칸은 브라우저가 정한 폭(약 150px)을 차지해 표가 종이보다 세 배 넓어졌다: 종이에는 칸 대신 그 값을 글자로 찍는다
  const line = { form: "bulk", pro: 1, num: 7, row: "1번째", ver: "v", cate1: 3, cate1Name: "무대", cate2Name: "트러스 설치", price: 1234567, qty: 2, days: 3, execute: 7654321, company: "가나업체", remark: "비고 글", adjust: false, canAdjust: true, out: false };
  const printed = (html: string) => [...html.matchAll(/<span class="printonly[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);
  const cells = (o: object = {}) => renderToStaticMarkup(createElement(Cates.Provider, { value: { c1: [{ cate_num: 3, cate_title: "무대" }], c2: [] } }, createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(LineCells, { ...line, ...o }))))));
  it("고치는 항목: 적는 칸마다 같은 값의 인쇄용 글자가 있다", () => {
    const html = cells();
    expect(printed(html)).toEqual(["무대", "트러스 설치", "1,234,567", "2", "3", "7,654,321", "가나업체", "비고 글"]);
    for (const td of html.split("<td").slice(1).filter((x) => /<(input|select)[^>]*class="cell/.test(x))) expect(td).toContain('class="printonly');
  });
  it("업체명만 고치는 칸도 같다", () => {
    expect(printed(renderToStaticMarkup(createElement(CompanyFix, { num: 1, company: "다라업체", label: "1번째" })))).toEqual(["다라업체"]);
  });
  it("종이에서는 적는 칸을 빼고, 업체명은 다 보이고, 결재 상태(단추 모양)는 글자로 찍는다", () => {
    const P = "@media print";
    expect(val(".lines-tbl .cell.in", "display", P)).toBe("none");
    expect(val(".lines-tbl .cell.co", "white-space", P)).toBe("normal");
    expect(val(".lines-tbl .cell.co", "max-width", P)).toBe("none");
    expect(val(".lines-tbl .btn.pay.primary", "display", P)).toBe("inline !important");
    expect(val(".lines-tbl tfoot", "display", P)).toBe("table-row-group");
  });
});
