/**
 * 화면 폭 기준은 src/lib/breakpoints.ts 한 곳. CSS @media 는 변수를 못 쓰므로 숫자를 적되,
 * 그 숫자가 기준 값과 같은지, 화면 코드가 폭 숫자를 따로 적지 않는지 여기서 막는다
 * (예전: 휴대폰 폭 760 이 CSS 25곳·화면 코드 4곳에 따로 적혀, 한 곳만 바꾸면 카드 모양과 새 창 열기가 어긋날 수 있었다).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BREAKPOINTS, PHONE_QUERY, PC_MIN_QUERY } from "@/lib/breakpoints";
import { rulesOf } from "./css-dup.test";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const css = read("src/app/globals.css");
const B = BREAKPOINTS;

/** @media 머리에 나오는 폭 조건 [min|max, 숫자] */
export function mediaWidths(text: string): { kind: "min" | "max"; px: number; head: string }[] {
  const out: { kind: "min" | "max"; px: number; head: string }[] = [];
  for (const m of text.matchAll(/@media[^{]*/g))
    for (const w of m[0].matchAll(/(min|max)-width:\s*(\d+)px/g)) out.push({ kind: w[1] as "min" | "max", px: Number(w[2]), head: m[0].trim() });
  return out;
}

/**
 * 좁은 폭(max-width) 규칙인데 종이에도 걸리는 것. A4 세로는 인쇄 창의 여백을 빼면 690~720px 이라, screen 을 적지 않은 휴대폰 규칙은
 * 인쇄에도 걸렸다(지급예정일만 16px, 금액 뒤 「원」, 한 칸으로 풀린 양식). 쉼표로 나뉜 조건마다 따로 본다.
 */
export const narrowOnPaper = (text: string): string[] =>
  [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@media([^{]*)\{/g)]
    .flatMap((m) => m[1].split(",").map((q) => q.trim()))
    .filter((q) => /max-width/.test(q) && !/^(only\s+)?screen\b/.test(q));

/** 종이에도 일부러 거는 좁은 폭 규칙과 그 까닭. 새로 더할 때는 A4 세로·가로로 찍어 보고 적는다 */
const PAPER_OK: Record<string, string> = {
  "print and (max-width: 900px)": "양식 칸(.form-grid·.fields)은 A4 세로에서 네 칸이면 한 칸이 150px 남짓이라 적은 글이 잘린다. 두 칸으로 찍는다",
};

describe("화면 폭 기준 한 곳", () => {
  it("globals.css 의 @media 폭 숫자는 모두 breakpoints.ts 값에서 나온다", () => {
    const maxOk = new Set<number>([B.phoneMax, B.formTwoColMax, B.narrowPcMax, B.tightPcMax, B.pcZoomOffMax]);
    const minOk = new Set<number>([B.phoneMax + 1, B.pcWideMin]);
    const ws = mediaWidths(css);
    expect(ws.length).toBeGreaterThan(20);
    const bad = ws.filter((w) => !(w.kind === "max" ? maxOk : minOk).has(w.px)).map((w) => w.head);
    expect(bad).toEqual([]);
  });
  it("PC 기본 배율은 CSS 와 여기가 같고, 휴대폰·종이에는 걸리지 않는다", () => {
    const set = rulesOf(css).filter((r) => r.decls.some((d) => d.p === "--big"));
    const pc = `@media screen and (min-width: ${B.phoneMax + 1}px)`;
    expect(set.map((r) => [r.ctx, r.sel.join(), r.decls.find((d) => d.p === "--big")!.v])).toEqual([
      [`${pc} / @supports (zoom: 1)`, ":root", String(B.pcZoom).replace(/^0/, "")],
      [`${pc} / @supports (zoom: 1)`, ":root:has(.shell[data-big])", String(B.pcZoomBig)],
      [`@media screen and (min-width: ${B.pcWideMin}px) / @supports (zoom: 1)`, ":root", String(B.pcZoomWide)],
      [`@media screen and (min-width: ${B.pcWideMin}px) / @supports (zoom: 1)`, ":root:has(.shell[data-big])", "1.28"],
      [`@media screen and (max-width: ${B.pcZoomOffMax}px)`, ":root", "1"],
    ]);
    // 배율은 이 한 줄에서만 건다: 다른 곳에 또 걸면 안쪽이 두 번 커진다
    expect(rulesOf(css).filter((r) => r.decls.some((d) => d.p === "zoom")).map((r) => r.ctx)).toEqual([pc]);
    // 화면 틀 밖에 뜨는 것은 body 바로 아래 것만 고른다: 같은 이름이 틀 안에도 놓이면(CalDialog 의 .ask-dialog) 두 번 커진다
    const sel = rulesOf(css).find((r) => r.decls.some((d) => d.p === "zoom"))!.sel.join();
    expect(sel).toBe(":is(.shell, body > :is(.toasts, .ask-dialog, .why-box, .line-drag), body > .fv :is(.fv-head, .fv-side, .fv-stage > :is(p, .fv-fail)))");
    // body 에 붙이는 부품이 새로 생기면 위 목록에 더할지 정한다(.line-drop 은 화면 좌표로 적는 선이라 뺀다)
    const dir = path.join(ROOT, "src/components");
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tsx") && /createPortal\((?!pick, slot)|document\.body\)?\.append\(/.test(fs.readFileSync(path.join(dir, f), "utf8"))).sort()).toEqual(["AskDialog.tsx", "Download.tsx", "DropList.tsx", "FileViewer.tsx", "LineOrder.tsx", "Toast.tsx", "Why.tsx"]);
    // 몸(body) 바로 아래에 띄워 스크립트가 자리를 적는 것은 배율로 나눠 적는다
    for (const f of ["Why", "LineOrder", "DropList", "RiseRows"]) expect(read(`src/components/${f}.tsx`), f).toMatch(/pageZoom\(\)/);
  });
  it("선 굵기는 --ln- 이름으로만 적고, 그 값은 쓰는 배율과 화면 밀도 모두에서 적은 굵기 밑으로 내려가지 않는다", () => {
    const line = /^(border|outline)(-(top|right|bottom|left|block|inline))?(-(start|end))?(-width)?$/;
    expect(rulesOf(css).flatMap((r) => r.decls.filter((d) => line.test(d.p) && [...d.v.matchAll(/(?<![\w.-])([\d.]+)px/g)].some((m) => Number(m[1]) > 0)).map((d) => `${r.sel.join()} ${d.p}: ${d.v}`))).toEqual([]);
    for (const [k, n] of [["1", 1], ["h", 1.5], ["2", 2], ["3", 3], ["4", 4]] as const) {
      const v = Number(new RegExp(`--ln-${k}: ([\\d.]+)px`).exec(css)![1]);
      // 브라우저는 선을 화면 점 단위로 내려 그린다
      for (const dense of [1, 1.25, 1.5, 1.75, 2, 3]) for (const z of [B.pcZoom, 1, B.pcZoomBig, 1.28]) expect(Math.floor(v * z * dense + 1e-6), `${n}px ${z}배 ${dense}`).toBeGreaterThanOrEqual(Math.floor(n * Math.max(z, 1) * dense + 1e-6));
    }
  });
  it("검사기가 어긋난 숫자를 잡는다", () => {
    expect(mediaWidths("@media (max-width: 768px) { a { b: c } }")).toEqual([{ kind: "max", px: 768, head: "@media (max-width: 768px)" }]);
  });
  it("좁은 폭 규칙은 screen 을 적어 인쇄에 섞이지 않는다(인쇄에도 쓸 것은 print 를 적고 PAPER_OK 에 까닭을 남긴다)", () => {
    const seen = narrowOnPaper(css);
    expect(seen.filter((q) => !(q in PAPER_OK))).toEqual([]);
    expect(Object.keys(PAPER_OK).filter((q) => !seen.includes(q)), "쓰지 않는 허용 줄").toEqual([]);
  });
  it("검사기가 screen 없는 좁은 폭 규칙을 잡는다", () => {
    expect(narrowOnPaper("@media (max-width: 760px) { a { b: c } }")).toEqual(["(max-width: 760px)"]);
    expect(narrowOnPaper("@media screen and (max-width: 760px), (max-width: 900px) { a { b: c } }")).toEqual(["(max-width: 900px)"]);
    expect(narrowOnPaper("@media all and (max-width: 760px) { a { b: c } }")).toEqual(["all and (max-width: 760px)"]);
    expect(narrowOnPaper("@media screen and (max-width: 760px) { a { b: c } } @media (min-width: 761px) { a { b: c } }")).toEqual([]);
  });
  it("matchMedia 조건은 breakpoints.ts 에서 만든다", () => {
    expect(PHONE_QUERY).toBe("(max-width: 760px)");
    expect(PC_MIN_QUERY).toBe("(min-width: 761px)");
  });
  it("화면 코드(.ts·.tsx)는 폭 숫자를 직접 적지 않는다", () => {
    const files = ["src"].flatMap((d) =>
      fs.readdirSync(path.join(ROOT, d), { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => path.join(d, f)),
    );
    const bad = files
      .filter((f) => !f.endsWith(path.join("lib", "breakpoints.ts")))
      .filter((f) => /(min|max)-width:\s*\d+px/.test(read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
    expect(bad).toEqual([]);
  });
});

describe("함께 맞춰야 하는 길이는 변수 한 곳", () => {
  it("위 바 높이·메뉴 폭·업체 칸 폭·손가락 높이·아래쪽 메뉴 높이는 :root 변수로만 쓴다", () => {
    const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
    for (const v of ["--top-h: 56px", "--rail-wide: 178px", "--rail-mini: 50px", "--co-w: 150px", "--touch: 44px", "--tab-h: 56px"]) expect(root).toContain(v);
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // 예전 꼴: 틀 높이·메뉴 폭을 숫자로 따로 적음
    expect(body).not.toMatch(/grid-template-rows:\s*\d+px/);
    expect(body).not.toMatch(/--rail:\s*\d+px/);
    expect(body).not.toMatch(/\.topbar[^{]*\{[^}]*(height|line-height):\s*\d+px/);
    expect(body).not.toMatch(/\.co \{[^}]*width:\s*\d+px/);
    // 아래쪽 메뉴 위에 띄우거나 비워 두는 자리는 메뉴 높이(--tab-h)에서 잰다
    expect(body).not.toMatch(/bottom:\s*calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/);
    expect(body).not.toMatch(/\.main \{[^}]*calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/);
  });
});
