/** 입력·상세·출력 화면의 새 모양(12-31 사용자 결정)이 다시 어긋나지 않게 막는 규칙 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FieldName } from "@/components/FieldName";
import { ReserveState } from "@/components/ReserveState";
import { rulesOf } from "./css-dup.test";

const SRC = path.resolve(__dirname, "../src");
const read = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));
const rules = rulesOf(read("app/globals.css"));
const all = (sel: string, p: string) => rules.filter((r) => r.sel.includes(sel)).flatMap((r) => r.decls.filter((d) => d.p === p).map((d) => d.v));

describe("필수·선택 표시", () => {
  it("이름표·묶음 이름·표 머리의 「 *」「 (선택)」은 FieldName 으로만 적는다", () => {
    const bad: string[] = [];
    let seen = 0;
    for (const f of walk(SRC).filter((x) => !x.endsWith("FieldName.tsx"))) {
      const s = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const m of s.matchAll(/<(label|legend|th)\b[\s\S]*?<\/\1>/g)) {
        seen++;
        if (/[가-힣)] \*\s*[<{\n]|[가-힣] \(선택\)\s*[<{\n]/.test(m[0])) bad.push(`${path.relative(SRC, f)}: ${m[0].slice(0, 60)}`);
      }
    }
    expect(seen).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
  it("표시는 이름과 한 덩어리이고, 칸 이름을 읽는 곳이 그 덩어리를 읽는다", () => {
    expect(renderToStaticMarkup(createElement(FieldName, { req: true, children: "행사명" }))).toBe('<span class="f-name">행사명<span class="req"> *</span></span>');
    expect(read("components/FormKeeper.tsx")).toContain('"f-name"');
  });
});

describe("모양", () => {
  it("법인카드 목록: 대분류와 소분류는 다른 칸이고, 행사명은 한 줄로 줄이되 전체 이름을 띄운다. 종이와 휴대폰에서는 줄이지 않는다", () => {
    const page = read("app/(app)/cards/page.tsx");
    for (const k of ["cate", "cate2"]) expect(page).toContain(`<SortTh k="${k}"`);
    expect(page.match(/className="one-line"[^>]*title=/g)?.length).toBe(2);
    const cut = rules.filter((r) => r.sel.some((s) => s.includes(".one-line")));
    expect(cut.map((r) => r.ctx)).toEqual(["@container list (min-width: 930px)"]);
  });
  it("합계 줄의 이름은 둥근 바탕 가장자리에서 띄운다", () => expect(all(":is(tr.total, tfoot tr) > td:first-child", "padding-left")).toEqual(["12px"]));
  it("종류를 가리지 않고 모든 입력 칸의 높이를 정하는 규칙은 체크 칸과 고르는 동그라미를 뺀다(「없음」 체크 칸이 세로로 길쭉해졌다)", () => {
    // 체크 칸이 없는 자리만 둔다: 로그인, 고르는 목록의 검색 칸, 회계 원장 표
    const only = [".login input", ".drop input"];
    const bad = rules.filter((r) => r.ctx !== "@media print" && r.decls.some((d) => /^(min-)?height$/.test(d.p) && !/^(auto|0)$/.test(d.v)))
      .flatMap((r) => r.sel).filter((s) => /(^|[\s>(,])input(?![\w-]|[.[])/.test(s) && !/checkbox/.test(s) && !only.includes(s) && !/ledger-tbl/.test(s) && s !== "input");
    expect(bad).toEqual([]);
    expect(all("input[type=checkbox]", "height")).toEqual(["auto", "16px"]);
  });
  it("메뉴에서 연차는 리저브 바로 아래다", () => {
    const hrefs = [...read("app/(app)/layout.tsx").split("const tabs")[0].matchAll(/href: "(\/[^"]+)"/g)].map((x) => x[1]);
    expect(hrefs.indexOf("/leave")).toBe(hrefs.indexOf("/reserve") + 1);
  });
  it("체크 칸의 크기를 auto 로 되돌리는 화면 규칙이 없다(모양을 직접 그려 auto 이면 점처럼 줄어든다)", () => {
    const size = rules.filter((r) => r.ctx !== "@media print" && r.sel.some((s) => /checkbox/.test(s.replace(/:not\([^)]*\)/g, "")))).flatMap((r) => r.decls.filter((d) => d.p === "width").map((d) => d.v));
    expect(size.length).toBeGreaterThan(1);
    expect(size).not.toContain("auto");
  });
  it("도는 동그라미는 띄워 놓아 옆의 글자·건수를 밀지 않는다", () => {
    for (const s of [".link-wait", "[data-wait]::after"]) expect(all(s, "position"), s).toEqual(["absolute"]);
    for (const r of rules.filter((x) => x.sel.some((s) => s.includes(".link-wait")))) for (const d of r.decls) expect(d.p, r.sel.join()).not.toMatch(/^margin/);
  });
  it("기다리는 단추·칸은 「저장 중」 같은 글자로 바꾸지 않고 도는 동그라미(data-wait)를 보인다", () => {
    expect(all("[data-wait]::after", "animation")).toEqual(["link-wait-spin .7s linear infinite"]);
    expect(all("[data-wait]::after", "content")).not.toContain("attr(data-wait)");
    // 단추 안 글자가 「…중」으로 바뀌는 곳: 폭이 달라져 옆 단추가 밀리고, 화면마다 말이 달라진다
    const bad = walk(SRC).flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/<(button|a|Link|Download)\b(?:(?!<\/\1>)[\s\S])*?>\s*\{[^{}<]*"[^"]* 중"[^{}<]*\}/g)].filter((m) => !/class(Name)?="sr"[^>]*>[^<]*$/.test(m[0])).map((m) => `${path.relative(SRC, f)}: ${m[0].slice(-60)}`));
    expect(bad).toEqual([]);
  });
  it("로그인 화면의 배경 로고는 화면 안에 전체가 들어간다", () => {
    for (const p of ["width", "height"]) expect(all(".login-back .site-logo", p), p).toEqual(["100%"]);
    expect(all(".login-back .site-logo", "object-fit")).toEqual(["contain"]);
    expect(rules.filter((r) => r.sel.includes(".login-back")).map((r) => r.ctx)).toEqual(["", "@media screen and (max-width: 760px)"]); // 휴대폰만 양식을 피해 아래에 둔다
    for (const v of all(".login-back", "inset")) expect(v).not.toMatch(/-\d/); // 화면 밖으로 나가지 않는다
  });
  it("진한 단추의 그림자는 제 색으로 번지지 않는다", () => {
    for (const n of ["--sh-main", "--sh-today"]) expect(all(":root", n)[0], n).toMatch(/rgba\(var\(--tone\)/);
    for (const n of ["--sh-main", "--sh-today"]) expect(all(":root", n)[0], n).not.toContain("color-mix");
  });
  it("캘린더의 오늘 칸은 물들이지 않는다(일정 막대와 겹쳐 보인다)", () => {
    const now = rules.filter((r) => r.sel.some((s) => /\.now$/.test(s) && /cal-/.test(s)));
    expect(now.length).toBeGreaterThan(0);
    for (const r of now) for (const d of r.decls) expect(d.p, r.sel.join()).not.toMatch(/^background/);
  });
  it("칸의 그림자·그림은 종이에 남지 않는다", () => {
    const print = rules.filter((r) => r.ctx === "@media print" && r.sel.includes(":root")).flatMap((r) => r.decls);
    for (const n of ["--sh-field", "--sh-cell", "--sh-lift", "--sh-box"]) expect(print.find((d) => d.p === n)?.v, n).toBe("none");
  });
});

describe("연차와 합친 뒤 검토에서 고친 공통 모양", () => {
  const css = read("app/globals.css");
  it("일부만 고른 칸은 빈 칸으로 보이지 않는다", () => expect(css).toMatch(/input\[type=checkbox\]:indeterminate \{[^}]*var\(--dash\)/));
  it("불러오는 단추의 글자는 마우스를 올려도 동그라미와 겹치지 않는다", () => expect(css).toMatch(/:has\(> \.link-wait\) \{ color: transparent !important; \}/));
  it("고대비 화면에서는 기다림 동그라미를 겹치지 않는다", () => expect(css).toMatch(/forced-colors: active\) \{ \.link-wait \{ display: none; \} \[data-wait\]::after \{ display: none; \}/));
  it("휴대폰 표 머리의 「모두 선택」이 남는다", () => {
    const hide = css.indexOf(".m-cards thead { display: none; }"), show = css.indexOf(".m-cards thead:is(:has(.sort-row > td:not(:empty)), :has(input[type=checkbox])) { display: flex;");
    expect(hide).toBeGreaterThan(0);
    expect(show).toBeGreaterThan(hide); // 세기가 같아 뒤에 와야 이긴다
  });
  it("상세 화면의 이름 칸은 긴 이름에 맞춰 넓어진다", () => expect(css.match(/^ *(\.m-page )?\.meta \{[^}]*max-content/gm)).toHaveLength(2));
  it("연차 신청서 인쇄의 이름 칸은 「신청 뒤 남은 연차」가 한 줄에 들어간다", () => expect(css).toMatch(/\.leave-print \.pd-info col\.k \{ width: 21%; \}/));
  it("표 머리칸에 이름 없는 칸이 없다", () => {
    expect(walk(SRC).filter((f) => /<th\b[^>]*(\/>|><\/th>)/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
  it("경로 줄은 자리가 모자라면 단추가 아니라 경로 글이 줄바꿈된다", () => {
    expect(all(".crumbbar > .btn", "flex")).toEqual(["none", "1 1 0"]); // 휴대폰은 경로가 한 줄을 다 쓰고 단추가 그 아래에 나란히
    expect(all(".crumbbar > :first-child", "min-width")).toEqual(["0"]);
  });
  it("상세 화면의 값은 PC에서도 긴 글이 칸을 넘지 않는다", () => expect(all(".meta dd", "overflow-wrap")).toEqual(["anywhere"]));
  it("휴대폰 표 머리의 「모두 선택」에는 칸 그림자가 남지 않는다", () => expect(css).toMatch(/\.m-cards thead th:has\(input\[type=checkbox\]\) \{[^}]*box-shadow: none/));
  it("고대비 화면에서는 기다리는 동안에도 메뉴 그림이 보인다", () => expect(css).toMatch(/forced-colors: active\) \{ \.link-wait[^\n]*\.icon \{ visibility: visible; \}/));
});

describe("칸 폭 규칙", () => {
  it("입력칸을 가로로 꽉 채우는 규칙이 그 안의 체크 칸까지 눌러 없애지 않는다", () => {
    // 「리저브로 전환할 금액」의 규칙이 아래 확인 목록의 체크 칸에도 걸려 2px로 눌렸다. 표 칸(td)과 휴대폰 규칙은 체크 칸이 없는 곳이다
    const wide = rules.filter((r) => r.decls.some((d) => d.p === "width" && d.v === "100%")).flatMap((r) => r.sel);
    expect(wide.filter((s) => / input$/.test(s) && !/> input$| td|\.m-page/.test(s))).toEqual([".invoice-row > label input"]);
  });
});

describe("지금 할 일이 눈에 띈다(사용자 결정 12-31 09:17)", () => {
  const show = (left: number, uses: number) => renderToStaticMarkup(createElement(ReserveState, { left, uses }));
  it("리저브 상태는 한 부품이 그린다: 지정할 잔액이 남으면 강조색, 끝난 「소진」은 회색", () => {
    expect([show(1000, 0), show(600, 1), show(0, 1)]).toEqual(['<b class="chip info">지정 대기</b>', '<b class="chip info">잔액 지정 대기</b>', '<span class="chip no">소진</span>']);
    const users = walk(SRC).filter((f) => /\bstatusOf\(/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(SRC, f)).sort();
    expect(users).toEqual(["components/ReserveState.tsx"]);
  });
  it("결재 대기는 내가 할 일이 먼저이고 남이 결재할 것이 마지막이다: 바로가기도 같은 차례다", () => {
    const s = read("app/(app)/inbox/page.tsx");
    const view = [...s.matchAll(/<(\w+Section)\b/g)].map((m) => m[1]);
    expect(view).toEqual(["ReturnedSection", "ReturnedProSection", "ReturnedLeaveSection", "DraftSection", "DraftProSection", "LeaveSection", "PaySection", "ProSection", "GonePaySection", "GoneProSection", "StuckSection", "StuckPaySection", "InFlightSection", "InFlightProSection", "InFlightLeaveSection"]);
    const parts = read("app/(app)/inbox/parts.tsx");
    const idOf = (name: string) => /<h2 id="([\w-]+)"/.exec(parts.slice(parts.indexOf(`function ${name}(`)))![1];
    expect([...s.matchAll(/\{ id: "([\w-]+)", label/g)].map((m) => m[1])).toEqual(view.map(idOf));
  });
  it("휴대폰의 반려 칸은 반려한 단계 아래에 「수정」을 띄워 둔다", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/\.inbox \.m-cards td\.back-act \{ display: flex; flex-direction: column; \}/);
    expect(css).toMatch(/\.inbox \.m-cards td\.back-act \.btn \{ order: 1; margin-top: 6px; \}/);
    expect(read("app/(app)/inbox/parts.tsx").match(/m-first back-act"/g)).toHaveLength(6);
  });
});
