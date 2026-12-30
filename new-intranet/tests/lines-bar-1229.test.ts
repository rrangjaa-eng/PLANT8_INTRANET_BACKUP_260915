/** 실행가·페이먼트 등록 화면: 아래 단추 줄의 차례와 끌어서 순서 바꾸기 (사용자 요청·결정 2026-12-29) */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dropAt, edgeScroll, scrollEnds } from "@/lib/lineDrag";

const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

describe("아래 단추 줄", () => {
  const page = read("src/app/(app)/projects/[id]/lines/page.tsx");
  const bar = page.slice(page.indexOf('className="btnbar lines-bar"'));
  it("일괄 저장 → 그룹페이먼트 → 항목 추가 → 다른 화면으로 가는 단추 차례다", () => {
    const at = ["<BulkSave", "group-go", "<AddRowButton", "프로젝트 목록보기"].map((x) => bar.indexOf(x));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
  it("안내문은 잠긴 때만 표 바로 밑에 한 줄로 나오고, 인쇄에는 나오지 않는다", () => {
    expect(page.match(/className="note"/g)).toHaveLength(1);
    expect(page).toMatch(/<\/table>\s*<\/div>\s*<\/LineCates>\s*<\/form>\s*<\/div>\s*(\{\/\*.*\*\/\}\s*)?\{locked && \(\s*<div className="lines-note">\s*<p className="note">/);
    expect(read("src/app/globals.css")).toMatch(/@media print \{[^}]*\.lines-note[^}]*display: none/);
  });
  it("위·아래 「항목 추가」는 같은 부품이고, 주 단추 색에 + 를 붙인다", () => {
    expect(page.match(/<AddRowButton /g)).toHaveLength(2);
    expect(read("src/components/NewLineRows.tsx")).toContain('className="btn primary add"');
    expect(read("src/app/globals.css")).toMatch(/\.btn\.add::before \{ content: "\+"/);
  });
});

describe("끌어서 놓을 자리", () => {
  const rows = [11, 12, 13, 14].map((num, i) => ({ num, top: i * 40, bottom: i * 40 + 40 }));
  it("위로 여러 칸: 가운데를 넘은 줄의 바로 위에 놓는다", () => {
    expect(dropAt(rows, 3, 5)).toEqual({ by: -1, beside: 11, to: 1 });
    expect(dropAt(rows, 3, 50)).toEqual({ by: -1, beside: 12, to: 2 });
  });
  it("아래로 여러 칸: 가운데를 넘은 줄의 바로 아래에 놓는다. 표 밖이면 맨 끝이다", () => {
    expect(dropAt(rows, 0, 105)).toEqual({ by: 1, beside: 13, to: 3 });
    expect(dropAt(rows, 0, 9999)).toEqual({ by: 1, beside: 14, to: 4 });
    expect(dropAt(rows, 3, -50)).toEqual({ by: -1, beside: 11, to: 1 });
  });
  it("제자리(제 줄 위, 옆 줄의 가운데를 넘지 않음)이거나 끌던 줄이 없어졌으면 옮기지 않는다", () => {
    for (const y of [25, 45, 75, 95]) expect(dropAt(rows, 1, y)).toBeNull();
    expect(dropAt(rows, -1, 5)).toBeNull();
  });
  it("화면 위·아래 끝에 다가갈수록 빨리 굴리고, 가운데서는 멈춘다", () => {
    expect(edgeScroll(400, 0, 800)).toBe(0);
    expect(edgeScroll(-20, 0, 800)).toBe(-18);
    expect(edgeScroll(830, 0, 800)).toBe(18);
    expect(Math.abs(edgeScroll(60, 0, 800))).toBeLessThan(edgeScroll(790, 0, 800));
  });
});

describe("굴림을 부르는 끝", () => {
  it("창이 굴러가는 표는 표가 짧아도 창의 끝이 기준이다(표 끝에 손이 가도 굴리지 않는다). 표 틀이 굴러가면 틀의 끝이다", () => {
    const short = { lo: 100, hi: 498 };
    expect(edgeScroll(450, ...scrollEnds(false, short, 700))).toBe(0);
    expect(edgeScroll(450, ...scrollEnds(true, short, 700))).toBeGreaterThan(0);
  });
});

describe("순서 바꾸는 단추", () => {
  it("손잡이는 마우스를 쓰는 PC 폭에서만 나온다. 그때도 ▲▼ 는 키보드·화면 읽기 프로그램에 남아 있고, 손잡이는 초점을 받지 않는다", () => {
    const css = read("src/app/globals.css");
    const off = css.indexOf(".line-move > .line-grip { display: none; }");
    expect(off).toBeGreaterThan(0);
    const at = css.indexOf("@media screen and (min-width: 761px) and (hover: hover) and (pointer: fine)", off);
    expect(at).toBeGreaterThan(off);
    const pc = css.slice(at, css.indexOf("\n}", at));
    expect(pc).toContain(".line-move > .line-grip { display: inline-flex;");
    expect(pc).toContain(".line-move > button:not(:focus-visible) { opacity: 0;");
    expect(pc).not.toMatch(/\.line-move > button[^{]*\{[^}]*(display: none|visibility: hidden)/);
    expect(read("src/components/LineOrder.tsx")).toMatch(/<span className="line-grip"[^\n]* aria-hidden="true"/);
  });
  it("항목을 체크해 「그룹페이먼트」가 숨어도 자리는 남아 「항목 추가」가 움직이지 않는다", () => {
    expect(read("src/app/globals.css")).toMatch(/\.lines-bar \.group-go \{ visibility: hidden; \}/);
  });
});
