/**
 * 미관 균형(12-24, 균형-02~26)에서 정한 화면 규칙이 다시 흩어지지 않게 막는다.
 * - 버튼 색은 .btn(흰 바탕+회색 테두리)·.btn.primary(초록)·.btn.approve(승인만 초록)·.btn.danger(반려·취소) 넷뿐(사용자 결정 12-24 「버튼은 C안」)
 * - 「승인」 단추 색은 components/btnTone.ts 한 곳에서 정한다
 * - 날짜 칸은 DateInput 한 부품(브라우저마다 다른 「mm/dd/yyyy」 대신 「연도.월.일」)
 * - 견적서 두 표는 QuoteCols 한 곳의 칸 폭을 함께 쓴다
 * - 「삭제」 칸은 지울 줄이 없는 쪽에도 늘 같은 자리에 둔다(쪽을 넘길 때 다른 칸이 밀리지 않게, 2026-12-29에 균형-06을 바꿈)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { projectStepNow } from "@/lib/rules";
import { BREAKPOINTS, RAIL_FOLD_QUERY, RAIL_FOLD_QUERY_BIG, RAIL_FOLD_SCRIPT, railFor } from "@/lib/breakpoints";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
function files(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) ? [p] : [];
  });
}
const TSX = [...files(path.join(ROOT, "src/app")), ...files(path.join(ROOT, "src/components"))].map((f) => ({
  rel: path.relative(ROOT, f),
  src: fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\{\/\*[\s\S]*?\*\/\}|\/\/.*$/gm, ""),
}));

describe("버튼 색 네 가지", () => {
  it("없앤 버튼 색(ok·teal·navy·line-danger)을 다시 쓰지 않는다", () => {
    const bad = TSX.filter((f) => /\bbtn\b[^"`]*\b(ok|teal|navy|line-danger)\b/.test(f.src)).map((f) => f.rel);
    expect(bad).toEqual([]);
    const css = read("src/app/globals.css");
    expect(css).not.toMatch(/\.btn\.(ok|teal|navy|line-danger)\b/);
    expect(css).not.toMatch(/--(ok|teal|navy)\s*:/);
  });

  it("누를 수 없는 단추의 모양은 공용 단추 규칙 한 곳에만 있고, 색 단추의 규칙보다 앞선다", () => {
    const css = read("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const off = css.match(/^[^\n{}]*(\.btn|\.row-save)[^\n{}]*disabled[^\n{}]*\{[^}]*\}/gm)?.filter((r) => !/:not\([^)]*:disabled/.test(r)) ?? []; // 막힌 단추를 「빼는」 규칙은 모양을 정하는 것이 아니다
    expect(off).toHaveLength(1);
    expect(off[0]).toMatch(/^\.btn\.btn:is\(:disabled, \[aria-disabled="true"\]\) \{ background: var\(--off-bg\); border-color: transparent; box-shadow: none; filter: none; color: var\(--off-fg\); cursor: not-allowed; \}/);
    for (const c of [".btn:hover", ".btn.primary:hover", ".btn.approve:hover", ".btn.danger:hover"]) expect(css.indexOf(`${c} {`), c).toBeLessThan(css.indexOf(off[0] ?? "없음"));
  });

  it("「승인」 단추 색은 btnTone 한 곳에서 정한다", () => {
    const bad = TSX.filter((f) => (f.src.match(/className=\{?["`][^"`]*["`]/g) ?? []).some((c) => /["`\s]approve["`\s]/.test(c))).map((f) => f.rel);
    expect(bad).toEqual([]);
    for (const f of ["src/components/PaymentButtons.tsx", "src/components/ProjectApprove.tsx"]) {
      expect(read(f), f).toMatch(/from "(\.\/|@\/components\/)btnTone"/);
    }
  });
});

describe("결재 끝난 줄", () => {
  it("빨강 링크 규칙이 버튼 모양 링크에 닿지 않는다(버튼마다 예외를 덮지 않는다)", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/tr\.done td a:not\(\.btn\) \{ color:/);
    expect(css).not.toMatch(/tr\.done td a \{/);
    const rest = css.replaceAll(":not(.btn)", "");
    expect(rest).not.toMatch(/tr\.done [^{]*\.btn[^{]*\{[^}]*color/);
    expect(rest).not.toMatch(/tr\.done [^{]*\.pay\.[a-z]+[^{]*\{[^}]*color/);
    // 같은 뿌리: 글자 링크 색 규칙이 버튼까지 칠하고 「a.btn」으로 되덮는 짝을 두지 않는다
    expect(rest).not.toMatch(/ a\.btn[^{]*\{[^}]*color/);
  });
});

describe("좁은 PC 왼쪽 메뉴", () => {
  it("기본 글자 12.8px 에서는 1281px 창부터, 「크게 보기」는 1500px 창부터 펼쳐 둔다", () => {
    // 사용자가 글자 크기와 함께 고른 값(2027-01-02). 글자를 키우면 펼친 메뉴 옆의 행사명이 좁아지므로 하나만 바꾸지 않는다
    expect([Math.round(13 * BREAKPOINTS.pcZoom * 10) / 10, BREAKPOINTS.railFoldBelow, BREAKPOINTS.railFoldBelowBig]).toEqual([12.8, 1281, 1500]);
    expect(BREAKPOINTS.railFoldBelow).toBe(BREAKPOINTS.pcZoomOffMax + 1);
    expect([RAIL_FOLD_QUERY, RAIL_FOLD_QUERY_BIG]).toEqual(["(min-width: 761px) and (max-width: 1280px)", "(min-width: 761px) and (max-width: 1499px)"]);
  });
  it("창 크기를 바꾸거나 「크게 보기」를 켜고 꺼도 따라간다", () => {
    const src = read("src/components/RailToggle.tsx");
    expect(src).toMatch(/normal\.addEventListener\("change", apply\)/);
    expect(src).toMatch(/big\.addEventListener\("change", apply\)/);
    expect(src).toMatch(/attributeFilter: \["data-big"\]/);
    expect(src).toMatch(/railFor\(!!shell\.dataset\.big, \(q\) => window\.matchMedia\(q\)\.matches\)/);
    expect(src).toMatch(/\n {4}apply\(\);\n/); // 로그인 뒤처럼 화면만 갈아 끼운 때
    expect(src).not.toMatch(/innerWidth/);
  });
  it("처음 여는 화면은 그리기 전에 접는다: 스크립트가 메뉴 틀 바로 안 맨 앞에, 직접 고르지 않은 사람에게만 있다", () => {
    expect(read("src/app/(app)/layout.tsx")).toMatch(/<div className="shell"[^>]*suppressHydrationWarning>\s*\{!railChosen && <script dangerouslySetInnerHTML=\{\{ __html: RAIL_FOLD_SCRIPT \}\} \/>\}/);
    const run = (width: number, big?: string) => {
      const shell: Record<string, string | undefined> = { rail: "wide", big };
      const fits = (q: string) => ({ matches: width >= Number(/min-width: (\d+)/.exec(q)![1]) && width <= Number(/max-width: (\d+)/.exec(q)![1]) });
      new Function("matchMedia", "document", RAIL_FOLD_SCRIPT)(fits, { currentScript: { parentElement: { dataset: shell } } });
      // 켜진 뒤에 정하는 것(RailToggle)과 첫 그림 전 스크립트가 늘 같다
      expect(railFor(!!big, (q) => fits(q).matches)).toBe(shell.rail);
      return shell.rail;
    };
    expect([760, 761, 1280, 1281, 1366, 1536].map((w) => run(w))).toEqual(["wide", "mini", "mini", "wide", "wide", "wide"]);
    expect([760, 1280, 1366, 1499, 1500].map((w) => run(w, "1"))).toEqual(["wide", "mini", "mini", "mini", "wide"]);
  });
});

describe("좁은 PC 규칙", () => {
  it("좁은 화면 규칙이 줄이는 값을, 그 뒤에 오는 기본 규칙이 다시 덮지 않는다", () => {
    const css = read("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
    // 맨 바깥 규칙과 「좁은 PC」 @media 안 규칙을 위치와 함께 모은다
    type R = { sel: string; props: string[]; at: number };
    const top: R[] = [];
    const narrow: R[] = [];
    const props = (body: string) => body.split(";").map((d) => d.split(":")[0].trim()).filter(Boolean);
    let i = 0;
    while (i < css.length) {
      const open = css.indexOf("{", i);
      if (open < 0) break;
      const head = css.slice(i, open).trim();
      if (head.startsWith("@media")) {
        let depth = 1, j = open + 1;
        while (depth && j < css.length) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++; }
        if (/min-width: 761px\) and \(max-width: \d+px\)/.test(head)) {
          for (const m of css.slice(open + 1, j - 1).matchAll(/([^{}]+)\{([^}]*)\}/g)) narrow.push({ sel: m[1].trim(), props: props(m[2]), at: open });
        }
        i = j;
      } else {
        const close = css.indexOf("}", open);
        top.push({ sel: head, props: props(css.slice(open + 1, close)), at: open });
        i = close + 1;
      }
    }
    const late = narrow.flatMap((n) => top.filter((t) => t.at > n.at && t.sel === n.sel && t.props.some((p) => n.props.includes(p))).map((t) => `${t.sel} (${n.props.join(",")})`));
    expect(late).toEqual([]);
  });
});

describe("좁은 PC 결재 차례 한 칸", () => {
  it("지금 차례는 승인 순서(담당자→팀장→관리팀→대표)를 따른다", () => {
    const f = (m: string, k: string, a: string, c: string) => ({ confirm_manager: m, confirm_kuckjang: k, confirm_admin: a, confirm_ceo: c });
    expect(projectStepNow(f("N", "N", "N", "N"))).toBe("manager");
    expect(projectStepNow(f("Y", "N", "N", "N"))).toBe("leader");
    expect(projectStepNow(f("Y", "Y", "N", "N"))).toBe("admin");
    expect(projectStepNow(f("Y", "Y", "Y", "N"))).toBe("ceo");
    expect(projectStepNow(f("Y", "Y", "Y", "Y"))).toBe("done");
  });
  it("승인 4칸과 결재 차례 칸은 같은 내용(step)을 쓰고, 표가 놓인 자리가 좁을 때만 바뀐다", () => {
    const page = read("src/app/(app)/projects/page.tsx");
    expect(page.match(/className="c m-step[^"]*step-all"/g)?.length).toBe(4);
    expect(page).toMatch(/className="c step-now"/);
    expect(read("src/app/globals.css")).toContain(`@container list (width > 0px) {\n  .m-projects .step-all { display: none; }`);
  });
});

describe("날짜 칸", () => {
  it("type=\"date\" 칸은 DateInput 안에만 있다", () => {
    const bad = TSX.filter((f) => !f.rel.endsWith("DateInput.tsx") && /type=["']date["']/.test(f.src)).map((f) => f.rel);
    expect(bad).toEqual([]);
  });
  it("잠긴 양식은 칸마다 선을 긋고, 정하지 않은 칸의 입력 안내를 비운다. 입력하는 양식에는 걸리지 않는다", () => {
    const css = read("src/app/globals.css");
    // 입력 상자를 투명하게 만들면서 대신할 선이 없어 이름과 값의 짝이 가려지지 않았다(12-29 페이먼트 창)
    expect(css).toMatch(/\.fields\[disabled\] > :not\(\.keep-own\), [^{]*\.keep-own > \* \{[^}]*box-shadow: var\(--sh-grid\)/);
    expect(css).toMatch(/\.fields\[disabled\] select:has\(> option\[value=""\]:checked\) \{ color: transparent/);
    expect(css).toMatch(/\.fields\[disabled\] \.date-show\.empty \{ display: none/);
    expect(css).toMatch(/\.meta > :is\(dt, dd\) \{[^}]*border-bottom: var\(--ln-1\) solid var\(--line\)/);
    // 휴대폰에서 칸 사이 틈이 다시 생기면 선이 끊긴다
    expect(css).toMatch(/\.m-page \.meta \{[^}]*gap: 0;/);
  });
  it("브라우저 날짜 글자는 잠긴 양식에서도 투명하다(겹친 「연도.월.일」 표기와 두 벌로 보이지 않게)", () => {
    const css = read("src/app/globals.css");
    // 잠긴 양식 규칙이 -webkit-text-fill-color 를 칠하면, color 만 투명으로 둔 날짜 칸은 브라우저 글자가 다시 보인다
    expect(css).toMatch(/\.date-in > input\[type=date\] \{ color: transparent; -webkit-text-fill-color: transparent;/);
    expect(css).toMatch(/\.date-in > input\[type=date\]:focus \{ color: inherit; -webkit-text-fill-color: currentColor; \}/);
  });
});

describe("견적서 두 표", () => {
  it("입력 표와 목록 표가 QuoteCols 한 곳의 칸 폭을 쓴다", () => {
    expect(read("src/components/QuoteRows.tsx")).toMatch(/<QuoteCols entry \/>/);
    expect(read("src/app/(app)/projects/[id]/quotation/page.tsx")).toMatch(/<QuoteCols \/>/);
  });
});

describe("삭제 칸", () => {
  it.each(["src/app/(app)/projects/page.tsx", "src/app/(app)/payments/page.tsx", "src/app/(app)/cards/page.tsx"])("%s: 지울 줄이 있든 없든 삭제 칸을 늘 그린다", (f) => {
    const s = read(f);
    expect(s).not.toMatch(/delCol/);
    const ths = s.match(/.{0,12}<th[^>]*>(?:취소·)?삭제<\/th>/g) ?? [];
    expect(ths.length).toBe(1);
    for (const t of ths) {
      expect(t).not.toMatch(/&& <th/);
      expect(t).toMatch(/className="print-drop"/); // 인쇄 땐 버튼 칸이 빠진다(출력 스레드 규칙 .print-drop)
    }
  });
});

describe("양식 이름 칸 (화면 용어 12-24)", () => {
  it("이름 칸을 고정 폭으로 두지 않는다: 긴 이름(「비밀번호 최소 글자 수」)이 낱말 가운데서 꺾이지 않게 그 양식의 가장 긴 이름 폭", () => {
    const css = read("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toMatch(/(^|\n)\.form \{[^}]*grid-template-columns:\s*minmax\(96px, max-content\) minmax\(0, 1fr\)/);
  });
});
