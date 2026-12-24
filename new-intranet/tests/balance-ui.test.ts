/**
 * 미관 균형(12-24, 균형-02~26)에서 정한 화면 규칙이 다시 흩어지지 않게 막는다.
 * - 버튼 색은 .btn(흰 바탕+회색 테두리)·.btn.primary(파랑)·.btn.approve(승인만 초록)·.btn.danger(반려·취소) 넷뿐(사용자 결정 12-24 「버튼은 C안」)
 * - 「승인」 단추 색은 components/btnTone.ts 한 곳에서 정한다
 * - 날짜 칸은 DateInput 한 부품(브라우저마다 다른 「mm/dd/yyyy」 대신 「연도.월.일」)
 * - 견적서 두 표는 QuoteCols 한 곳의 칸 폭을 함께 쓴다
 * - 지울 줄이 없으면 「삭제」 칸을 만들지 않는다(빈 칸이 표 오른쪽을 차지하지 않게)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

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

  it("「승인」 단추 색은 btnTone 한 곳에서 정한다", () => {
    const bad = TSX.filter((f) => (f.src.match(/className=\{?["`][^"`]*["`]/g) ?? []).some((c) => /["`\s]approve["`\s]/.test(c))).map((f) => f.rel);
    expect(bad).toEqual([]);
    for (const f of ["src/components/PaymentButtons.tsx", "src/app/(app)/projects/page.tsx", "src/app/(app)/inbox/parts.tsx"]) {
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
  it("직접 고르지 않았으면 1440px 미만에서 접히고, 창 크기를 바꿔도 따라간다", () => {
    const src = read("src/components/RailToggle.tsx");
    expect(src).toMatch(/export const RAIL_FOLD_BELOW = 1440;/);
    expect(src).toMatch(/matchMedia\(FOLD_QUERY\)/);
    expect(src).toMatch(/addEventListener\("change"/);
    expect(src).not.toMatch(/innerWidth/);
    expect(read("src/app/globals.css")).toMatch(/\.m-projects td\.m-step \{ width: 54px;/);
  });
});

describe("날짜 칸", () => {
  it("type=\"date\" 칸은 DateInput 안에만 있다", () => {
    const bad = TSX.filter((f) => !f.rel.endsWith("DateInput.tsx") && /type=["']date["']/.test(f.src)).map((f) => f.rel);
    expect(bad).toEqual([]);
  });
});

describe("견적서 두 표", () => {
  it("입력 표와 목록 표가 QuoteCols 한 곳의 칸 폭을 쓴다", () => {
    expect(read("src/components/QuoteRows.tsx")).toMatch(/<QuoteCols entry \/>/);
    expect(read("src/app/(app)/projects/[id]/quotation/page.tsx")).toMatch(/<QuoteCols \/>/);
  });
});

describe("삭제 칸", () => {
  it.each(["src/app/(app)/projects/page.tsx", "src/app/(app)/payments/page.tsx", "src/app/(app)/cards/page.tsx"])("%s: 지울 줄이 있을 때만 삭제 칸을 만든다", (f) => {
    const s = read(f);
    expect(s).toMatch(/const delCol = /);
    const ths = s.match(/.{0,12}<th[^>]*>삭제<\/th>/g) ?? [];
    expect(ths.length).toBeGreaterThan(0);
    for (const t of ths) expect(t).toMatch(/delCol && <th[^>]*className="print-drop"/);  // 인쇄 땐 버튼 칸이 빠진다(출력 스레드 규칙 .print-drop)
  });
});
