/**
 * 휴대폰 화면 균형(12-24 점검 균형-01·07·19·21·27·28)이 다시 어긋나지 않게.
 *   - 손가락 크기 단추·입력 칸 규칙이 일부 화면(.m-page)에만 걸려 휴대폰에 디자인 두 벌이 섞이던 것(균형-01)
 *   - 카드로 안 바뀌는 표는 옆으로 밀어 보는 한 방식, 칸 글자는 세로로 쪼개지지 않게(균형-01, 사용자 결정 12-24)
 *   - 금액 「원」을 붙이는 곳이 두 군데라 표시가 붙은 카드만 「원」이 빠지던 것(균형-07)
 *   - 쪽 번호 현재 쪽이 흰 칸에 흰 글자, 열 개가 두 줄로 갈라지던 것(균형-21)
 *   - 프로젝트 금액 칸을 화면마다 따로 적어 합계 상자·카드 배치가 달랐던 것(균형-28)
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PHONE_PAGES, Pager, phoneWindow } from "@/components/Pager";
import { ProjectFigureCells } from "@/components/ProjectFigures";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));
const files = walk(SRC).map((f) => ({ f: path.relative(SRC, f), s: fs.readFileSync(f, "utf8") }));
const css = fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** 휴대폰 폭(max-width: 760px) 묶음 안의 규칙만 모은다 */
function phoneRules(): string {
  const out: string[] = [];
  const re = /@media[^{]*max-width:\s*760px[^{]*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    out.push(css.slice(re.lastIndex, i - 1));
  }
  return out.join("\n");
}
const phone = phoneRules();

describe("휴대폰: 모든 화면이 한 가지 모양 (균형-01)", () => {
  it("단추·입력 칸 크기는 .main 전체에 걸고 .m-page 에만 걸지 않는다", () => {
    expect(phone).toMatch(/\.main \.btn[^{]*\{[^}]*min-height:\s*var\(--touch\)/);
    expect(phone).toMatch(/\.main :is\(input[^{]*\{[^}]*height:\s*var\(--touch\)[^}]*max-width:\s*100%/);
    // 예전 꼴: 크기 규칙이 .m-page 로만 시작
    expect(phone).not.toMatch(/(^|\n)\s*\.m-page \.btn, \.m-page \.btn\.small/);
    expect(phone).not.toMatch(/\.m-page \.pager/);
  });
  it("카드로 안 바뀌는 표는 칸 글자를 한 줄로 두고(옆으로 밀어 봄), 긴 글 칸만 줄을 바꾼다", () => {
    expect(phone).toMatch(/:is\(\.tbl-wrap:not\(\.m-cards\), \.taxrules\) :is\(th, td\)\s*\{\s*white-space:\s*nowrap/);
    expect(phone).toMatch(/td\.wrap\s*\{[^}]*white-space:\s*normal/);
  });
  it("한국어 낱말 가운데서 줄을 바꾸지 않는다", () => {
    expect(phone).toMatch(/\.main\s*\{[^}]*word-break:\s*keep-all/);
  });
  it("경로 줄 옆 단추(「항목 추가」)는 줄어들어 두 줄로 꺾이지 않는다 (화면 용어 12-24)", () => {
    // .main .btn 이 휴대폰에서 white-space: normal 이라, 경로 글자와 한 줄에 있으면 단추가 줄어들며 「항목 / 추가」로 꺾였다
    expect(css).toMatch(/\n\.crumbbar > \.btn\s*\{\s*flex:\s*none/); // PC·휴대폰 공통
    expect(phone).toMatch(/\.crumbbar > \.btn\s*\{[^}]*white-space:\s*nowrap/);
  });
});

describe("금액 「원」은 한 곳에서 (균형-07)", () => {
  it("휴대폰 금액 칸(.m-money)은 금액을 늘 .amt 로 감싼다", () => {
    const bad = files.flatMap((x) =>
      [...x.s.matchAll(/<td className="[^"]*\bm-money\b[^"]*">([\s\S]*?)<\/td>/g)].filter((m) => !/className="amt"/.test(m[1])).map(() => x.f),
    );
    expect(bad).toEqual([]);
    expect(files.some((x) => /\bm-money\b/.test(x.s))).toBe(true);
  });
  it("칸 끝에 「원」을 붙였다 뺐다 하는 규칙이 없다", () => {
    expect(css).not.toMatch(/td\.m-money(:has\([^)]*\))?::after/);
    expect(phone).toMatch(/td\.m-money \.amt::after\s*\{[^}]*content:\s*"원"/);
  });
});

describe("쪽 번호 (균형-21)", () => {
  it("휴대폰 창은 늘 현재 쪽을 담고 다섯 쪽을 넘지 않는다", () => {
    for (const pages of [1, 2, 5, 6, 7, 13, 40])
      for (let page = 1; page <= pages; page++) {
        const [lo, hi] = phoneWindow(page, pages);
        expect(lo).toBeGreaterThanOrEqual(1);
        expect(hi).toBeLessThanOrEqual(pages);
        expect(page >= lo && page <= hi).toBe(true);
        expect(hi - lo + 1).toBe(Math.min(PHONE_PAGES, pages));
      }
  });
  it("PC 묶음 밖 번호는 .mo, 휴대폰 창 밖 번호는 .far 로 갈린다", () => {
    const html = renderToStaticMarkup(createElement(Pager, { base: "/x", page: 11, total: 300, per: 10, params: {} }));
    // PC 묶음 11~20, 휴대폰 창 9~13: 9·10은 휴대폰에서만, 14~20은 PC에서만
    expect(html).toMatch(/class="mo"[^>]*>9</);
    expect(html).toMatch(/class="far"[^>]*>14</);
    expect(html).toMatch(/<span class="cur" aria-current="page">11<\/span>/);
  });
  it("현재 쪽 칸 바탕을 흰색으로 덮는 휴대폰 규칙이 없다", () => {
    expect(phone).toMatch(/\.pager span\.cur\s*\{[^}]*background:\s*var\(--act\)/);
    expect(phone).not.toMatch(/\.pager a, [^{]*\.pager span\s*\{[^}]*background/);
  });
});

describe("프로젝트 금액 칸은 부품 하나 (균형-28)", () => {
  it("「계산서」 이름표 칸을 화면 코드가 따로 적지 않는다", () => {
    expect(files.filter((x) => /data-l="계산서"/.test(x.s)).map((x) => x.f)).toEqual(["components/ProjectFigures.tsx"]);
  });
  it("다섯 칸이면 셋·둘, 네 칸이면 둘·둘로 빈 자리가 없다", () => {
    const row = (f: Parameters<typeof ProjectFigureCells>[0]["f"]) =>
      renderToStaticMarkup(createElement("tr", null, createElement(ProjectFigureCells, { f })));
    const five = row({ invoice: 1, quotation: 2, expect: 3, execute: 4 });
    expect((five.match(/m-fig3/g) ?? []).length).toBe(3);
    expect((five.match(/m-fig2/g) ?? []).length).toBe(2);
    const four = row({ invoice: 1, expect: 3, execute: 4 });
    expect((four.match(/m-fig2/g) ?? []).length).toBe(4);
    expect(phone).toMatch(/td\.m-fig3\s*\{\s*grid-column:\s*span 4/);
    expect(phone).toMatch(/td\.m-fig2\s*\{\s*grid-column:\s*span 6/);
    // 「팀」이 계산서와 한 줄을 나누는 목록 카드는 다섯 칸 모두 반씩: 사전견적·견적금액과 실행금액·수익률의 세로줄이 맞는다
    expect(phone).toContain('.m-cards tr > td[data-l="팀"] ~ td.m-fig3 { grid-column: span 6; }');
    expect(phone).toContain(".m-cards tr.total > td.m-fig2 { grid-column: span 4; }");
  });
});

describe("보기 탭(.seg-tabs)은 좁은 폭에서도 탭 이름이 한 줄", () => {
  it("탭 이름은 줄바꿈하지 않고, 모자라면 탭 줄을 옆으로 민다", () => {
    expect(css).toMatch(/\.seg-tabs a \{[^}]*flex:\s*none[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(/\.seg-tabs \{[^}]*overflow-x:\s*auto/);
  });
});
