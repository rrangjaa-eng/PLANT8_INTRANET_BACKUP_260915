import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { waitWord } from "@/components/ActionForm";

/**
 * 색은 globals.css 맨 위 묶음 한 곳에서 정한다(12-29). 화면 규칙마다 색을 직접 적어 두어(142곳)
 * 색 조합을 바꾸면 일부 화면만 예전 색으로 남던 것을 막는다.
 */
const ROOT = path.join(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

/** 종이에만 쓰는 규칙(@media print)은 뺀다: 종이는 늘 흑백 한 벌이다 */
function screenOnly(src: string) {
  let out = src;
  for (const m of [...src.matchAll(/@media print\b[^{]*\{/g)]) {
    let i = m.index + m[0].length, depth = 1;
    while (depth > 0 && i < src.length) { if (src[i] === "{") depth++; else if (src[i] === "}") depth--; i++; }
    out = out.slice(0, m.index) + src.slice(m.index, i).replace(/[^\n]/g, " ") + out.slice(i);
  }
  return out;
}
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^)]*\)|(?<=[:\s,(])(?:white|black|red|blue|green|gray|grey|orange|yellow)(?=[\s;,)])/gi;
/** 그림자·뒤 가림처럼 밝기만 바꾸는 검정·하양은 색 조합과 상관없다 */
const shade = (c: string) => /^rgba\(\s*(0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)\s*,/.test(c);

describe("화면 색은 한 곳에서 정한다", () => {
  it("화면 규칙은 색을 직접 적지 않고 이름(var)만 쓴다", () => {
    const bad = screenOnly(css).split("\n").flatMap((line, i) => {
      const rule = line.replace(/--[\w-]+\s*:[^;}]*/g, "").replace(/#[\w-]+(?=[^{};]*\{)/g, "");
      return (rule.match(COLOR) ?? []).filter((c) => !shade(c)).map((c) => `${i + 1}줄 ${c}`);
    });
    expect(bad).toEqual([]);
  });

  it("쓰는 이름은 모두 정해져 있다", () => {
    const made = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[\w-]+)\s*\)/g)].map((m) => m[1]);
    const set = tsx().map((f) => f.src).join("\n");
    expect([...new Set(used)].filter((n) => !made.has(n) && !set.includes(n))).toEqual([]);
  });

  it("화면 파일도 색을 직접 적지 않는다", () => {
    const bad = tsx().flatMap((f) => (f.src.match(/(?:color|background|borderColor|fill|stroke)\s*[:=]\s*["'{]+\s*(?:#[0-9a-f]{3,8}|rgba?\()/gi) ?? []).map((c) => `${f.rel} ${c}`));
    expect(bad).toEqual([]);
  });
});

describe("색 말고도 한 곳에서 정하는 것", () => {
  const rules = screenOnly(css).slice(screenOnly(css).indexOf("* { box-sizing"));
  const raw = (prop: string, ok: RegExp) => [...rules.matchAll(new RegExp(`(?<![\\w-])${prop}\\s*:\\s*([^;}]+)`, "g"))].map((m) => m[1].trim()).filter((v) => !ok.test(v));
  it("글자 크기·줄 높이", () => {
    expect(raw("font-size", /^(var\(--f-[\w]+\)( !important)?|inherit|clamp\(var\(--f-sub\), .*, var\(--f-body\)\))$/)).toEqual([]);
    expect(raw("line-height", /^(var\(--[\w-]+\)|inherit|1)$/)).toEqual([]);
  });
  it("모서리·그림자·창 뒤 막", () => {
    expect(raw("border-radius", /^(0|50%|((0|var\(--r[\w-]*\)) ?)+)$/)).toEqual([]);
    expect(raw("box-shadow", /^(none|var\(--sh-\w+\)|inset .*)$/)).toEqual([]);
    expect(rules.match(/::backdrop[^}]*rgba/g) ?? []).toEqual([]);
  });
  it("겹치는 순서는 순서표의 이름만 쓰고, 순서표는 아래에서 위로 적혀 있다", () => {
    expect(raw("z-index", /^(auto|var\(--z-\w+\))$/)).toEqual([]);
    const order = [...css.matchAll(/--z-\w+:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(order.length).toBeGreaterThan(5);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it("메뉴 그림은 Icon 부품 하나로 그린다", () => {
    expect(tsx().filter((f) => /<svg[^>]*viewBox="0 0 20 20"/.test(f.src)).map((f) => f.rel)).toEqual(["src/components/Icon.tsx"]);
  });
  it("화면 파일은 건수·숫자를 money.ts 의 함수로 적는다", () => {
    expect(tsx().filter((f) => /toLocaleString\(/.test(f.src)).map((f) => f.rel)).toEqual([]);
  });
});

describe("저장하는 동안 누른 단추", () => {
  it("적은 것을 남기는 단추는 「저장 중」, 나머지는 「처리 중」", () => {
    for (const s of ["저장", "일괄 저장", "수정", "등록", "항목 추가"]) expect(waitWord(s), s).toBe("저장 중");
    for (const s of ["승인", "반려", "삭제", "승인요청", ""]) expect(waitWord(s), s).toBe("처리 중");
  });
});

function tsx() {
  const out: { rel: string; src: string }[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".tsx")) out.push({ rel: path.relative(ROOT, p), src: fs.readFileSync(p, "utf8") }); } };
  walk(path.join(ROOT, "src"));
  return out;
}

describe("안내문구는 최소로(사용자 결정 12-29)", () => {
  const lines = fs.readFileSync(path.join(ROOT, "src/app/(app)/projects/[id]/lines/page.tsx"), "utf8");
  it("실행가 표 밑 안내는 잠긴 때에만 나온다", () => {
    expect(lines).toMatch(/\{locked && \(\s*<div className="lines-note">/);
  });
  it("단추·칸 이름을 되풀이하는 설명을 화면에 다시 두지 않는다", () => {
    const again = [/누르면 다시 결재가 시작됩니다/, /실행가 입력은 실행가·페이먼트 등록 화면에서 합니다/, /영수증마다 한 항목씩 입력/, /사유를 보고 수정한 뒤/];
    expect(tsx().flatMap((f) => again.filter((r) => r.test(f.src)).map((r) => `${f.rel} ${r}`))).toEqual([]);
  });
});

describe("바탕과 글자가 같은 색이 되지 않는다", () => {
  it("고르기 칸의 화살표(배경 그림)를 화면 규칙이 지우지 않는다", () => {
    const bad = [...screenOnly(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, d]) => (/\bselect\b/.test(sel.replace(/:not\([^)]*select[^)]*\)+/g, "")) || (/\.cell(?![\w-])/.test(sel) && !/input\.cell|\.calc|:where\(select\)/.test(sel))) && /(^|;)\s*background:/.test(d) && !/appearance: none/.test(d) && sel.trim() !== "input, select, textarea" && !sel.includes("fieldset[disabled]"));
    expect(bad.map((m) => m[1].trim())).toEqual([]);
  });
  it("잠긴 칸은 마우스를 올려도 그대로이고, 휴대폰 고르기 칸은 화살표 자리를 비우고, 좁은 단추는 「…」만 보인다", () => {
    // :where 라야 오류·겹침 테두리 규칙이 이 규칙에 덮이지 않는다
    expect(css).toMatch(/textarea\):not\(:where\(:disabled, \[readonly\]\)\):hover \{/);
    expect(css).toMatch(/padding: 6px var\(--arrow-room, 10px\) 6px 10px/);
    expect(css).toMatch(/select \{ --arrow-room: 26px; \}/);
    expect(fs.readFileSync(path.join(ROOT, "src/components/ActionForm.tsx"), "utf8")).toMatch(/offsetWidth < WAIT_ROOM \? "…"/);
  });
  it("표 안의 연한 주 단추와 로그인 단추의 처리 중 글자, 끌기 안내", () => {
    expect(css).toMatch(/td \.btn\.primary:not\(\.row-save\)\[data-wait\] \{ --wait-fg: var\(--act-dark\)/);
    expect(css).toMatch(/\.login button\[data-wait\] \{ --wait-fg: var\(--on-act\)/);
    // 흰 글자(--on-fill)를 흰색일 수 있는 이름 위에 놓지 않는다
    const white = new Set([...css.matchAll(/(--[\w-]+)\s*:\s*#ffffff/g)].map((m) => m[1]));
    const bad = [...css.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((d) => /(?<!-)color:\s*var\(--on-fill\)/.test(d) && white.has(/background(?:-color)?:\s*var\((--[\w-]+)\)/.exec(d)?.[1] ?? ""));
    expect(bad).toEqual([]);
  });
});

describe("노랑 조합(12-29). 다른 조합으로 바꾸면 이 묶음을 그 조합에 맞춘다", () => {
  const val = (src: string) => new Map([...src.slice(0, src.indexOf("\n}")).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const now = val(css.slice(css.indexOf(":root")));
  const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a: string, b: string) => { const [x, y] = [light(now.get(a)!), light(now.get(b)!)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it("바탕과 글자의 짝은 모두 읽힌다(4.5 이상)", () => {
    const pairs = [["--on-act", "--act"], ["--on-act", "--act-hover"], ["--act-dark", "--act-soft"], ["--nav-on-fg", "--nav-on"], ["--ink", "--btn"], ["--ink", "--hover"], ["--ink", "--clash"], ["--clash-line", "--surface"], ["--note-bad", "--bg"], ["--note-bad", "--note-mark"], ["--off-fg", "--off-bg"], ["--on-fill", "--approve"], ["--on-fill", "--count"], ["--warn", "--warn-soft"], ["--muted", "--bg"], ["--link", "--bg"], ["--act-text", "--surface"]];
    expect(pairs.filter(([f, b]) => ratio(f, b) < 4.5)).toEqual([]);
    expect(ratio("--btn-line", "--surface")).toBeGreaterThan(3);
    expect(ratio("--accent", "--surface")).toBeGreaterThan(3);
  });
  it("노란 주 단추 색 위에 흰 글자를, 흰 바탕에 노랑 글자를 놓지 않는다", () => {
    const rules = [...css.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
    expect(rules.filter((d) => /background(?:-color)?:\s*var\(--act(?:-hover)?\)/.test(d) && /(?<!-)color:\s*var\(--on-fill\)/.test(d))).toEqual([]);
    expect(rules.filter((d) => /(?<![\w-])color:\s*var\(--act\)/.test(d))).toEqual([]);
    expect(rules.filter((d) => /box-shadow:[^;]*var\(--act\)/.test(d))).toEqual([]);
    // 노랑 선은 노란 바탕 둘레에만 둔다. 놓을 자리 선처럼 바탕으로 그린 선도 짙어야 한다
    expect(rules.filter((d) => /border[\w-]*:[^;]*var\(--act\)/.test(d) && !/background(?:-color)?:\s*var\(--act\)/.test(d))).toEqual([]);
    expect(css).toMatch(/\.line-drop \{[^}]*background: var\(--accent\)/);
  });
  it("남겨 둔 파랑 조합은 지금 쓰는 색 이름을 모두 갖고 있다(되돌릴 수 있다)", () => {
    const blue = val(fs.readFileSync(path.join(ROOT, "docs/design/palettes/2026-12-29-blue.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[\s\S]*?(?=:root)/, ""));
    const color = [...now].filter(([k, v]) => /^(#|rgba?\()/.test(v) && k !== "--veil").map(([k]) => k);
    expect(color.length).toBeGreaterThan(40);
    expect(color.filter((k) => !blue.has(k))).toEqual([]);
    expect(createHash("sha256").update([...blue].map(([k, v]) => `${k}:${v}`).sort().join(";")).digest("hex").slice(0, 16)).toBe("683d2efc88e25159"); // 운영에 있던 값 그대로인지
  });
  it("합계·고른 항목·새 항목의 바탕이 서로 다르고, 주의 글자는 형광펜을 함께 칠한다", () => {
    expect(new Set(["--total", "--pick", "--pick-soft", "--surface"].map((n) => now.get(n))).size).toBe(4);
    // 누르면 까닭이 펼쳐지는 주의 글자는 점선 밑줄 규칙(button.why:not(…))을 이겨야 한다
    expect(css).toMatch(/\.chip\.warn, button\.why\.chip\.warn:not\(\.btn, \.adjust-tag\), \.due-unsaved, \.warn-text \{ text-decoration: underline var\(--note-mark\)/);
    expect(now.get("--pick-soft")).not.toBe(now.get("--off-bg"));
  });
  it("표 안 주 단추에는 선이 있고, 올린 주 단추의 선은 바탕과 같고, 종이의 합계 줄은 회색이다", () => {
    expect(css).toMatch(/td \.btn\.primary:not\(:where\(\.row-save\)\) \{[^}]*border-color: var\(--btn-line\)/);
    expect(css).toMatch(/\.btn\.primary:hover \{ background: var\(--act-hover\); border-color: var\(--act-hover\)/);
    expect(css).toMatch(/@media print \{ :root \{ --total: #f3f3f3; --total-gold: #ececec;/);
  });
  it("누를 수 있는 보조 단추는 막힌 단추와 바탕이 다르다", () => {
    expect(now.get("--btn")).not.toBe(now.get("--off-bg"));
    expect(css).toMatch(/\.btn \{[^}]*border: 1px solid var\(--btn-line\)/);
  });
});

describe("종이에는 화면 색이 비치지 않는다", () => {
  it("실행가 상태 색은 화면에서만 칠한다", () => {
    const print = screenOnly(css);
    expect(print).toMatch(/@media screen \{\s*\.lines-tbl \.btn\.pay\.primary\.wait/);
  });
  it("글자색 이름을 종이에서 검정 계열로 되돌린다", () => {
    const paper = css.match(/@media print \{ :root \{([^}]*)\}/)?.[1] ?? "";
    for (const n of ["--fg", "--ink", "--muted", "--th-fg", "--th-gold-fg"]) expect(paper).toMatch(new RegExp(`${n}: #(\\w\\w)\\1\\1;`));
  });
});
