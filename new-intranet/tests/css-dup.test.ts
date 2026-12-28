/**
 * CSS에 효과 없는 선언(뒤에서 덮이는 앞 선언)이 남지 않게 한다.
 * 앞 줄을 고쳐도 화면이 그대로라 고칠 사람이 헛수고를 하고, 엉뚱한 곳을 다시 덮어쓰게 된다.
 *
 * 막는 것 (같은 @media 안에서):
 * 1. 한 규칙 안에 같은 속성 두 번.
 * 2. 같은 선택자의 같은 속성을 뒤 규칙이 다시 적어, 앞 선언이 아무 일도 안 하는 것.
 *    단 「여러 선택자 묶음의 공통 값 → 뒤에서 한 선택자만 좁혀 바꿈」(예: `th, td { padding }` 뒤 `th { padding }`)은
 *    묶음의 다른 선택자에는 앞 값이 쓰이므로 허용한다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");

type Rule = { sel: string[]; decls: { p: string; v: string }[]; ctx: string; line: number };

/** 괄호·대괄호 밖의 쉼표로만 나눈다(`:is(a, b)`는 한 선택자) */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean);
}

export function rulesOf(css: string): Rule[] {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const rules: Rule[] = [];
  const stack: { head: string; at: number }[] = [];
  let buf = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "{") {
      stack.push({ head: buf.trim(), at: i });
      buf = "";
    } else if (c === "}") {
      const top = stack.pop();
      if (top && !top.head.startsWith("@")) {
        const decls = buf
          .split(";")
          .map((d) => d.trim())
          .filter((d) => d.includes(":"))
          .map((d) => ({ p: d.slice(0, d.indexOf(":")).trim().toLowerCase(), v: d.slice(d.indexOf(":") + 1).trim() }));
        rules.push({ sel: splitTop(top.head), decls, ctx: stack.map((x) => x.head).join(" / "), line: s.slice(0, top.at).split("\n").length });
      }
      buf = "";
    } else buf += c;
  }
  return rules;
}

export function deadDecls(css: string): string[] {
  const out: string[] = [];
  const last = new Map<string, { rule: Rule; v: string }>();
  for (const r of rulesOf(css)) {
    const inRule = new Set<string>();
    for (const d of r.decls) {
      if (inRule.has(d.p)) out.push(`${r.line}줄 ${r.sel[0]} 한 규칙 안에 ${d.p} 두 번`);
      inRule.add(d.p);
    }
    for (const sel of r.sel) {
      for (const d of r.decls) {
        const key = `${r.ctx}|${sel}|${d.p}`;
        const prev = last.get(key);
        const prevImportant = prev && /!important/.test(prev.v) && !/!important/.test(d.v);
        const narrowing = prev && prev.rule.sel.length > 1 && r.sel.length === 1;
        if (prev && prev.rule !== r && !prevImportant && !narrowing)
          out.push(`${prev.rule.line}줄 ${sel} { ${d.p}: ${prev.v} } → ${r.line}줄에서 덮임`);
        last.set(key, { rule: r, v: d.v });
      }
    }
  }
  return out;
}

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? cssFiles(p) : n.endsWith(".css") ? [p] : [];
  });
}

describe("CSS 덮어쓰기", () => {
  it("검사가 덮인 선언을 찾는다", () => {
    expect(deadDecls("h1 { font-weight: 700 } th, h1 { font-weight: 600 }")).toHaveLength(1);
    expect(deadDecls(".a, .b { color: red } .a, .b { color: blue }")).toHaveLength(2);
    expect(deadDecls(".a { display: block; display: flex }")).toHaveLength(1);
    // 묶음 공통 값 뒤 한 선택자만 좁혀 바꾸기, 다른 @media, :is() 안 쉼표는 덮임이 아니다
    expect(deadDecls("th, td { padding: 1px } th { padding: 2px } @media (max-width: 9px) { th { padding: 3px } } :is(.x, .y) td { color: red } :is(.x, .z) td { color: blue }")).toEqual([]);
  });

  it("src의 CSS에 효과 없는 앞 선언이 없다", () => {
    const found = cssFiles(path.join(ROOT, "src")).flatMap((f) => deadDecls(fs.readFileSync(f, "utf8")).map((x) => `${path.relative(ROOT, f)} ${x}`));
    expect(found).toEqual([]);
  });

  it("눈에만 숨기는 클래스는 하나(.sr)다: 두 벌이면 한쪽만 고쳐져 어긋난다", () => {
    const hide = rulesOf(fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8"))
      .filter((r) => r.ctx === "" && r.decls.some((d) => d.p === "width" && d.v === "1px") && r.decls.some((d) => d.p === "position" && d.v === "absolute"))
      .flatMap((r) => r.sel)
      .filter((s) => /^\.[\w-]+$/.test(s));
    expect(hide).toEqual([".sr"]);
  });
});
