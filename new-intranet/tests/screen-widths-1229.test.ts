/**
 * 좁은 PC·휴대폰·종이에서 겹침·잘림이 다시 생기지 않게 막는 모양 규칙(12-29 화면 검토 54~62).
 * 폭을 정하는 규칙끼리 우선순위가 어긋나거나 빠진 곳이 있어 생겼던 것들이라, 규칙의 값과 선택자를 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Cates } from "@/components/EntryCells";
import { CompanyFix, LineCells } from "@/components/LineCells";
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
  const PC = `@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px)`;
  /** 실행가 표의 칸 폭(globals.css 「목록 칸 폭」). 폭의 합과 넘침은 tests/list-cols-1229 가 1px 씩 센다 */
  const col = (k: string, wide: boolean) => Number(/(\d+)px/.exec(rules.filter((r) => /^@container list /.test(r.ctx) && (wide || !/min-width: 1100px/.test(r.ctx)) && r.sel.includes(`.cols-lines .c-${k}`)).flatMap((r) => r.decls.filter((d) => d.p === "width").map((d) => d.v)).at(-1) ?? "")?.[1] ?? 0);
  it("견적서 표는 폭을 고정하고, 적는 칸이 그 폭을 밀어내지 않는다", () => {
    expect(val("table.quote-tbl", "table-layout", PC)).toBe("fixed");
    expect(val(".quote-tbl td :is(input, select)", "min-width", PC)).toBe("0");
  });
  it("실행가 표의 적는 칸은 아홉 자리 금액, 수량은 네 자리가 들어간다(브라우저에서 잰 글자 폭, 2027-01-01)", () => {
    for (const wide of [false, true]) {
      // 좁은 자리 12px, 넓은 자리 13px 굵은 글자 + 칸 안쪽 여백·테두리 6px + td 여백 4px
      expect(col("price", wide)).toBeGreaterThanOrEqual(wide ? 92 : 86);
      expect(col("exe", wide)).toBeGreaterThanOrEqual(wide ? 98 : 86);
      expect(col("few", wide)).toBeGreaterThanOrEqual(wide ? 47 : 44);
    }
    // 이 표의 글자는 12px 밑으로 줄이지 않는다. 이름의 값은 PC 것을 본다(1600px 이상 창의 둘째 줄 11px 은 배율 1.17 로 12.9px)
    const pc = (v: string) => { const n = /^var\((--[\w-]+)\)$/.exec(v)?.[1]; return px(n ? val(":root", n, PC) ?? v : v); };
    for (const r of rules.filter((x) => x.sel.some((s) => s.startsWith(".lines-tbl") || s === ".cols-lines")).flatMap((x) => x.decls)) if (r.p === "font-size" && r.v !== "inherit") expect(pc(r.v), r.v).toBeGreaterThanOrEqual(12);
  });
  it("실행가 표의 대분류는 1200px 창(메뉴 펼침, 세로 막대를 뺀 표 상자 967px)과 옆으로 밀어 보는 상자에서 「PRODUCTION」이 낱말 가운데서 꺾이지 않는다", () => {
    const cate = (ctx: string) => rules.filter((r) => r.sel.includes(".cols-lines .c-cate") && r.ctx === `@container list (${ctx})`).flatMap((r) => r.decls)[0].v;
    const need = 77 + 28; // 글자(12px) + 화살표·칸 여백
    const [, min, rate, less, max] = /^clamp\((\d+)px, (\d+)cqw - (\d+)px, (\d+)px\)$/.exec(cate("width > 0px"))!.map(Number);
    expect(Math.min(Math.max(min, (967 * rate) / 100 - less), max)).toBeGreaterThanOrEqual(need);
    expect(parseInt(cate("width < 940px"))).toBeGreaterThanOrEqual(need);
  });
  it("실행가 표의 폭은 칸 이름(ListCols) 한 곳에서만 정한다: 적는 칸·td 에 최소 폭을 따로 두지 않는다", () => {
    expect(val(".lines-tbl input.cell.in", "min-width")).toBe("0");
    const own = rules.filter((r) => r.sel.some((s) => /^\.lines-tbl (input|select|td)/.test(s)) && r.decls.some((d) => d.p === "min-width" && d.v !== "0"));
    expect(own.map((r) => r.sel.join())).toEqual([]);
    expect(rules.filter((r) => /@container lines/.test(r.ctx))).toEqual([]);
  });
  it("「조정」과 「수정」은 어느 폭에서나 한 줄이다(사용자 지시 2027-01-01)", () => {
    const wrap = rules.filter((r) => !/print/.test(r.ctx) && r.sel.some((s) => /^\.lines-tbl td\.row-actions$/.test(s))).flatMap((r) => r.decls.filter((d) => d.p === "white-space").map((d) => d.v));
    expect(wrap).toEqual(["nowrap"]);
    expect(val(".lines-tbl .adjust-pick", "white-space")).toBe("nowrap");
  });
  it("위의 폭 규칙이 가리키는 상자·칸이 실제 실행가 표에 있다", () => {
    const page = src("app/(app)/projects/[id]/lines/page.tsx"), cells = src("components/EntryCells.tsx"), row = src("components/LineCells.tsx");
    expect(page.match(/lines-tbl/g)).toHaveLength(1);
    const table = /<div className="tbl-wrap tbl-cyan m-cards lines-tbl">\s*<table className="cols-lines">([\s\S]*?)<\/table>/.exec(page)![1];
    for (const x of ['<ListCols of="lines" />', "<LineCells", "<LineMove", "pick-cell", 'className="row-actions"', 'type="checkbox"']) expect(table, x).toContain(x);
    expect(cells.match(/<td className=\{wide\}/g)).toHaveLength(2);
    expect(cells).toContain('const wide = full ? "pick" : "pick m-full";');
    expect(cells.match(/<td className="few( day)?"/g)).toHaveLength(2);
    for (const x of ['className="adjust-remark"', "name={`${pre}company`}"]) expect(cells, x).toContain(x);
    for (const x of ['className="row-actions"', 'pre="l_"']) expect(row, x).toContain(x);
    expect(src("components/LineOrder.tsx")).toContain("line-move");
  });
  it("휴대폰 카드로 바뀌는 표의 칸은 모두 이름(data-l)이 있다: 새 줄·고치는 줄·읽는 줄이 같은 이름을 쓴다", () => {
    const names = (f: string) => [...src(f).matchAll(/<td[^>]*data-l="([^"]+)"/g)].map((m) => m[1]);
    const want = ["대분류", "소분류", "단가", "수량", "일", "견적가", "실행가", "매출이익", "업체명", "비고"];
    for (const f of ["components/EntryCells.tsx", "app/(app)/projects/[id]/lines/page.tsx"]) expect(names(f).slice(0, 10), f).toEqual(want);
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
    expect(val(".line-move > button", "height", PHONE)).toBe("var(--touch)");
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
  const line = { form: "bulk", pro: 1, num: 7, row: "1번째", ver: "v", cate1: 3, cate1Name: "무대", cate2Name: "트러스 설치", price: 1234567, qty: 2, days: 3, execute: 7654321, expect: 7407402, company: "가나업체", remark: "비고 글", adjust: false, canAdjust: true, out: false };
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
