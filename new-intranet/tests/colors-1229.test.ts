import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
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
  it("화면 읽기 프로그램이 읽는 말: 적은 것을 남기는 단추는 「저장 중」, 나머지는 「처리 중」", () => {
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
  it("잠긴 칸은 마우스를 올려도 그대로이고, 휴대폰 고르기 칸은 화살표 자리를 비운다", () => {
    // :where 라야 오류·겹침 테두리 규칙이 이 규칙에 덮이지 않는다
    expect(css).toMatch(/textarea\):not\(:where\(:disabled, \[readonly\]\)\):hover \{/);
    expect(css).toMatch(/padding: 6px var\(--arrow-room, 10px\) 6px 10px/);
    expect(css).toMatch(/select \{ --arrow-room: 26px; \}/);
  });
  it("표 안의 연한 주 단추와 로그인 단추의 도는 동그라미, 끌기 안내", () => {
    expect(css).toMatch(/td \.btn\.primary:not\(\.row-save\)\[data-wait\] \{ --wait-fg: var\(--act-dark\); \}\s*\[data-wait\]\[data-wait\]:is\(:disabled[^{]*\{ --wait-fg: var\(--act-dark\)/);
    expect(css).toMatch(/\.login button\[data-wait\][^{]* \{ --wait-fg: var\(--on-fill\)/);
    // 흰 글자(--on-fill)를 흰색일 수 있는 이름 위에 놓지 않는다
    const white = new Set([...css.matchAll(/(--[\w-]+)\s*:\s*#ffffff/g)].map((m) => m[1]));
    const bad = [...css.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((d) => /(?<!-)color:\s*var\(--on-fill\)/.test(d) && white.has(/background(?:-color)?:\s*var\((--[\w-]+)\)/.exec(d)?.[1] ?? ""));
    expect(bad).toEqual([]);
  });
});

describe("색 조합: 먹색과 초록(사용자 결정 27-01-01, 12-29 파랑 B안 대체)", () => {
  const top = css.slice(css.indexOf(":root"));
  const now = new Map([...top.slice(0, top.indexOf("\n}")).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const rgb = (n: string) => [1, 3, 5].map((i) => parseInt(now.get(n)!.slice(i, i + 2), 16));
  const light = (n: string) => { const [r, g, b] = rgb(n).map((c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it("바탕과 글자의 짝은 모두 읽힌다(4.5 이상)", () => {
    const pairs = [["--ink", "--btn"], ["--act", "--field-set"], ["--act-dark", "--field-set"], ["--nav-fg", "--nav"], ["--nav-sub", "--nav"], ["--nav-on-fg", "--nav-on"], ["--nav-on-icon", "--nav-on"], ["--nav-on-fg", "--nav-tip"], ["--nav-me-fg", "--nav-me"],
      ["--th-fg", "--th"], ["--th-sub", "--th"], ["--th-fg", "--th-on"], ["--th-sub", "--th-on"], ["--th-soft-fg", "--th-soft"], ["--muted", "--th-soft"], ["--th-side", "--surface"], ["--th-side", "--soft"],
      ["--go-fg", "--go"], ["--go-fg", "--go-over"], ["--no-fg", "--no"], ["--on-fill", "--no-over"], ["--on-fill", "--note"], ["--note-tag-fg", "--note-tag"], ["--total-fg", "--total"], ["--act", "--surface"], ["--muted", "--soft"],
      ["--title", "--surface"], ["--stamp", "--surface"], ["--muted", "--bg"], ["--off-fg", "--off-bg"], ["--on-fill", "--act"], ["--on-fill", "--count"], ["--act-dark", "--act-soft"],
      ["--warn", "--surface"], ["--warn", "--tag"], ["--warn", "--done-row"], ["--fg", "--warn-soft"], ["--clash-line", "--surface"], ["--ink", "--clash"], ["--note-bad", "--bg"],
      ["--done-text", "--surface"], ["--done-text", "--done-row"], ["--done-text", "--bad-soft"], ["--label", "--surface"], ["--label", "--total"], ["--ok-text", "--done-row"], ["--ok-text", "--ok-soft"], ["--bad-text", "--done-row"], ["--bad-text", "--bad-soft"], ["--bad-text", "--total"], ["--ok-text", "--total"], ["--bad-text", "--bg"], ["--muted", "--done-row"],
      ["--on-fill", "--act-dark"], ["--clash-line", "--pick-soft"], ["--warn", "--pick"], ["--ok-text", "--pick"], ["--bad-text", "--pick"], ["--muted", "--pick"], ["--fg", "--bad-soft"], ["--muted", "--bad-soft"], ["--ok-text", "--bad-soft"]];
    expect(pairs.filter(([f, b]) => ratio(f, b) < 4.5)).toEqual([]);
  });
  const gap = (a: string, b: string) => Math.max(...rgb(a).map((v, i) => Math.abs(v - rgb(b)[i])));
  it("사용자가 정한 색은 그대로다", () => {
    const fixed = { "--nav": "#1a1e1c", "--note": "#1a1e1c", "--nav-on": "#016f57", "--th": "#016f57", "--act": "#016f57", "--total": "#e4f4ed", "--note-tag": "#9ee8cb", "--go": "#cbe9dd", "--go-over": "#9ee8cb", "--no": "#f6e3e4", "--no-over": "#a84042", "--bad-soft": "#faeff1", "--count": "#96505a", "--btn": "#ffffff", "--btn-m": "#ffffff", "--warn-soft": "#fdf5e3" };
    expect(Object.fromEntries(Object.keys(fixed).map((n) => [n, now.get(n)]))).toEqual(fixed);
  });
  it("한 색 이름을 메뉴·표 머리·공지 띠에 나눠 쓰지 않는다: 하나를 바꾸면 다른 자리가 따라 바뀌던 것", () => {
    const rule = (sel: string) => new RegExp(`\\n${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule(".nav")).toContain("background: var(--nav)");
    expect(rule(".nav .menu li.on a")).toContain("background: var(--nav-on)");
    expect(rule("thead th")).toContain("background: var(--th)");
    expect(rule(".flash.site-note")).toContain("background: var(--note)");
    expect(rule(".btn.primary")).toContain("background: var(--act)");
  });
  it("줄의 세 단추는 평소 가라앉히고 올리거나 초점이 오면 또렷해진다. 목록이 단추 바탕을 지우는 규칙에 걸리지 않는다", () => {
    expect(css).toMatch(/\n\.btn:is\(\.go, \.approve\) \{ background: var\(--go\)/);
    expect(css).toMatch(/\n\.btn\.go:is\(:hover, :focus-visible\) \{ background: var\(--go-over\)/);
    expect(css).toMatch(/\n\.reject > summary\.btn\.danger \{ background: var\(--no\)/);
    const quiet = css.match(/\.m-cards tbody tr:not\(\.total, :hover[^{]*\.btn:not\(([^)]*)/)![1];
    for (const c of [".primary", ".go", ".approve", ".danger"]) expect(quiet).toContain(c);
  });
  it("단추는 단색이다(볼록해 보이는 색 번짐·광택 없음)", () => {
    expect([...css.matchAll(/\.btn[^{},]*\{[^}]*linear-gradient/g)].map((m) => m[0].slice(0, 60))).toEqual([]);
  });
  it("주의 글자는 갈색이 아니다(파랑이 빨강보다 적지 않다)", () => {
    for (const n of ["--warn", "--tag", "--note-bad", "--muted"]) { const [r, , b] = rgb(n); expect(b, n).toBeGreaterThanOrEqual(r); }
  });
  it("끝난 「승인」 글자는 어디서나 회색 이름값 하나이고, 초록은 누를 수 있는 「승인」 단추만 쓴다", () => {
    const [r, g, b] = rgb("--done-text");
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(12);
    const tint = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, d]) => /\.chip[^{]*\.(yes|ok)\b|\.pay[\w.]*\.ok\b/.test(sel) && /(?<![-\w])color:/.test(d));
    expect(tint.length).toBe(2);
    for (const [, sel, d] of tint) expect(d, sel).toContain("color: var(--done-text)");
    expect(css).toMatch(/\.chip:is\(\.yes, \.ok\) \{ font-weight: 500; \}/);
  });
  it("정한 색이 실제 자리에 이어져 있다", () => {
    expect(css).toMatch(/\.source-note\.bad \{ color: var\(--note-bad\)/);
    expect(css).toMatch(/\.lines-tbl \.btn\.pay\.primary\.wait \{ color: var\(--muted\)/);
    expect(css).toMatch(/\n\.clash-note \{[^}]*color: var\(--clash-line\)/);
    expect(css).toMatch(/\.flash\.warn, \.flash\.block-note \{ background: var\(--warn-soft\)/);
    // 단추처럼 누르는 것의 선은 --btn-line 하나로 이어진다(휴대폰 조건 단추는 .btn 의 선을 그대로 쓴다)
    expect(css).toMatch(/\.adjust-tag \{[^}]*solid var\(--btn-line\)/);
    expect(css).toMatch(/\.search-box \.btn \{ border: 1px solid var\(--btn-line\)/);
    expect(css.match(/\.ff-btn \{[^}]*border-color/g)).toBeNull();
    expect(css.match(/\.line-move > button[^{]*\{[^}]*--field-line/g)).toBeNull();
    expect(css.match(/\.chip\.warn[^{]*\{[^}]*font-weight/g)).toHaveLength(1);
    // 알림(--info)과 같은 남색 계열이라 굵기로 가른다
    expect(css).toMatch(/\n\.chip\.warn \{ color: var\(--warn\); font-weight: 600/);
  });
  it("테두리로 그리는 선(순서 단추·검색 단추)은 바탕에서 보이고, 입력 표 안에서는 칸 선보다 진하다", () => {
    expect(gap("--btn-line", "--btn")).toBeGreaterThan(50);
    expect(light("--btn-line-in")).toBeLessThan(light("--field-line") * 0.75);
    expect(css).toMatch(/\n\.lines-tbl, \.entry-tbl[^{]*\{[^}]*--btn-line: var\(--btn-line-in\)/);
  });
  // 12-30 사용자 결정 「B 떠 있는 층」: 단추의 선은 테두리 대신 그림자 이름(--sh-lift, 첫 겹이 1px 선)이 그린다
  it("누를 수 있는 보조 단추는 떠 있고, 막힌 단추는 그림자가 없고 바탕이 다르다", () => {
    expect(css).toMatch(/\n\.btn \{[^}]*box-shadow: var\(--sh-lift\)/);
    // 첫 겹이 실제로 보이는 선이다: 흰 단추·회색 묶음 위에서 바탕과 얼마나 다른지 잰다
    const [, tone] = css.match(/--tone: ([\d,]+)/)!, a = Number(css.match(/--sh-lift: 0 0 0 1px rgba\(var\(--tone\),([.\d]+)\)/)![1]);
    for (const n of ["--btn", "--soft"]) expect(Math.max(...rgb(n).map((v, i) => (v - Number(tone.split(",")[i])) * a)), n).toBeGreaterThan(20);
    expect(css).toMatch(/\.btn:hover \{ box-shadow: var\(--sh-over\)/);
    expect(css).toMatch(/\.btn\.btn:is\(:disabled[^{]*\{[^}]*box-shadow: none; filter: none/);
    for (const n of ["--btn", "--btn-m"]) expect(gap(n, "--off-bg")).toBeGreaterThan(8);
    expect(css).toMatch(/\.btn\.btn:is\(:disabled[^{]*\{ background: var\(--off-bg\); border-color: transparent/);
  });
  it("두 사람이 다르게 고친 칸은 주의 색과 따로 두고, 안내 글이 부르는 대로 노란색이다", () => {
    const [r, g, b] = rgb("--clash");
    expect(r > b + 15 && g > b + 10).toBe(true);
    expect(css).toMatch(/\[data-clash\][^{]*\{ background-color: var\(--clash\); border-color: var\(--clash-line\)/);
    expect(fs.readFileSync(path.join(ROOT, "src/lib/ver.ts"), "utf8")).toContain("노란색");
  });
  it("안내 띠는 화면 바탕과 갈린다", () => {
    expect(gap("--warn-soft", "--bg")).toBeGreaterThan(8);
  });
});

describe("종이에는 화면 색이 비치지 않는다", () => {
  it("실행가 상태 색은 화면에서만 칠한다", () => {
    const print = screenOnly(css);
    expect(print).toMatch(/@media screen \{\s*\.lines-tbl \.btn\.pay\.primary\.wait/);
  });
  it("글자색 이름을 종이에서 검정 계열로 되돌린다", () => {
    const paper = css.match(/@media print \{ :root \{([^}]*)\}/)?.[1] ?? "";
    for (const n of ["--fg", "--ink", "--muted", "--th-fg", "--th-side"]) expect(paper).toMatch(new RegExp(`${n}: #(\\w\\w)\\1\\1;`));
  });
});
