/**
 * 목록 칸 폭 고정(2026-12-29): 연도·쪽을 넘겨도 칸이 움직이지 않고, PC에서 표가 옆으로 밀리지 않는다.
 * 폭을 정하는 곳(globals.css 「목록 칸 폭」)과 칸 차례(components/ListCols.tsx)를 함께 읽어, 화면 폭·메뉴 상태마다 합이 상자 안에 드는지 센다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIST_COLS, type ListName } from "@/components/ListCols";
import { BREAKPOINTS } from "@/lib/breakpoints";
import { rulesOf } from "./css-dup.test";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const rules = rulesOf(read("src/app/globals.css"));

type View = { w: number; rail: "wide" | "mini"; dues?: boolean };
/** 창 폭에서 표 상자가 쓸 수 있는 폭: 메뉴(펼침 168·접힘 50), 본문 여백, 세로 스크롤 막대 17px(윈도우)을 뺀 값. 브라우저에서 잰 값(2026-12-29) */
const room = ({ w, rail }: View) => w - (rail === "wide" ? 168 : 50) - (w <= BREAKPOINTS.tightPcMax ? 16 : w <= BREAKPOINTS.narrowPcMax ? 42 : 50) - 17;

/** 그 화면에 걸리는 @media 인가(화면 폭 조건만 쓴다) */
const on = (ctx: string, w: number) => {
  if (!ctx) return true;
  if (!/^@media screen/.test(ctx)) return false;
  return [...ctx.matchAll(/(min|max)-width:\s*(\d+)px/g)].every(([, k, n]) => (k === "min" ? w >= +n : w <= +n));
};
/** 목록 t 의 규칙인지와, 표 안의 어느 칸을 가리키는지. 이 파일이 아는 선택자 모양만 받는다 */
function target(sel: string, t: ListName, v: View): string | null {
  let s = sel;
  const rail = /^\.shell\[data-rail="(\w+)"\] /.exec(s);
  if (rail) {
    if (rail[1] !== v.rail) return null;
    s = s.slice(rail[0].length);
  }
  const m = /^(?::is\(([^)]*)\)|(\.cols-\w+(?:\.dues)?))(?: (?::is\(([^)]*)\)|(\.c-\w+)))?$/.exec(s);
  if (!m) return null;
  const heads = (m[1] ?? m[2]).split(",").map((x) => x.trim());
  if (!heads.some((h) => h === `.cols-${t}` || (v.dues && h === `.cols-${t}.dues`))) return null;
  return m[3] ?? m[4] ?? "table";
}
const weight = (sel: string) => (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length - (/:is\(([^)]*)\)/.exec(sel)?.[1].split(",").length ?? 1) + 1;
function value(t: ListName, col: string, prop: string, v: View): string | undefined {
  let best: { w: number; v: string } | undefined;
  for (const r of rules) {
    if (!on(r.ctx, v.w)) continue;
    for (const sel of r.sel) {
      const to = target(sel, t, v);
      if (!to || !to.split(",").some((x) => x.trim() === (col === "table" ? "table" : `.c-${col}`))) continue;
      for (const d of r.decls) if (d.p === prop && (!best || weight(sel) >= best.w)) best = { w: weight(sel), v: d.v };
    }
  }
  return best?.v;
}
function px(raw: string, w: number): number {
  const js = raw
    .replaceAll("var(--co-w)", w <= BREAKPOINTS.tightPcMax ? "130px" : "150px")
    .replaceAll("var(--grow)", `${Math.max(0, w - 1440)}px`)
    .replaceAll("100vw", `${w}px`)
    .replace(/clamp\(([^,]+),([^,]+),([^)]+)\)/, "Math.min(Math.max($1,$2),$3)")
    .replaceAll("calc", "")
    .replace(/(\d)px/g, "$1");
  if (!/^[\d\s.+*()\-,a-zM]*$/.test(js)) throw new Error(`모르는 폭: ${raw}`);
  return Number(new Function(`return ${js}`)());
}
const oneStep = (v: View) => v.w < BREAKPOINTS.stepOneBelow || (v.rail === "wide" && v.w < BREAKPOINTS.railFoldBelow);
function layout(t: ListName, v: View) {
  const cols = LIST_COLS[t].filter((k) => !(t === "projects" && ((oneStep(v) && k === "step") || (!oneStep(v) && k === "now"))));
  const fixed = cols.map((k) => value(t, k, "width", v)).filter((x): x is string => !!x).map((x) => px(x, v.w));
  const sum = fixed.reduce((a, b) => a + b, 0);
  return { sum, free: cols.length - fixed.length, min: px(value(t, "table", "min-width", v)!, v.w) };
}

const AUTO: View[] = [1024, 1093, 1280, 1366, 1440, 1536, 1920].map((w) => ({ w, rail: w < BREAKPOINTS.railFoldBelow ? "mini" : "wide" }));
const PINNED: View[] = [1280, 1366].map((w) => ({ w, rail: "wide" }));
const NAMES = Object.keys(LIST_COLS) as ListName[];

describe("목록 칸 폭", () => {
  it.each(NAMES)("%s: 모든 칸의 폭이 정해져 있고, 긴 글 칸만 남는 폭을 받는다", (t) => {
    expect(value(t, "table", "table-layout", AUTO[4])).toBe("fixed");
    for (const v of AUTO) {
      const free = [...new Set(LIST_COLS[t].filter((k) => !value(t, k, "width", v)))];
      expect(free.length, `${v.w}px`).toBeGreaterThan(0);
      for (const k of free) expect(["name", "why", "detail", "code"]).toContain(k);
    }
  });
  it.each(NAMES)("%s: 어느 PC 폭에서도 표가 상자를 넘지 않고, 긴 글 칸이 60px 밑으로 줄지 않는다", (t) => {
    for (const v0 of [...AUTO, ...PINNED])
      for (const dues of t === "payments" ? [true, false] : [false]) {
        const v = { ...v0, dues }, l = layout(t, v), at = `${v.w}px ${v.rail}${dues ? " 관리팀" : ""}`;
        expect(l.min, at).toBeLessThanOrEqual(room(v));
        expect(room(v) - l.sum, at).toBeGreaterThanOrEqual(60 * l.free);
      }
  });
  it("프로젝트 목록과 회계 원장 대조표의 금액 칸은 백억대(99,999,999,999)까지 들어간다", () => {
    // 브라우저에서 잰 「44,698,464,041」 폭 84px + 양옆 여백·선(1100px 이하 4px, 그 밖 9px)
    for (const t of ["projects", "ledger"] as const) for (const v of AUTO) expect(px(value(t, "amt", "width", v)!, v.w), `${t} ${v.w}px`).toBeGreaterThanOrEqual(v.w <= BREAKPOINTS.tightPcMax ? 88 : 93);
  });
  it("칸 차례는 표 머리와 칸 수가 같다(표에 칸을 더하면 ListCols 도 고친다)", () => {
    const n: Record<ListName, [string, number]> = {
      projects: ["projects/page.tsx", 18], payments: ["payments/page.tsx", 13], cards: ["cards/page.tsx", 13], carry: ["projects/carry/page.tsx", 9],
      partners: ["partners/page.tsx", 11], clients: ["clients/page.tsx", 5], ledger: ["ledger/page.tsx", 10], gaps: ["ledger/page.tsx", 6], audit: ["settings/audit/page.tsx", 6],
    };
    for (const t of NAMES) {
      const s = read(`src/app/(app)/${n[t][0]}`);
      expect(LIST_COLS[t].length, t).toBe(n[t][1]);
      expect(s, t).toContain(`<ListCols of="${t}" />`);
      if (t === "ledger") continue; // 머리를 함수로 그린다. 빈 줄의 colSpan 으로 본다
      const table = s.slice(s.indexOf(`<ListCols of="${t}" />`));
      const head = table.slice(table.indexOf("<thead>"), table.indexOf("</thead>"));
      // 묶음 머리(colSpan)는 아래 줄이 대신 센다
      expect((head.match(/<th\b/g) ?? []).length + (head.match(/<SortTh\b/g) ?? []).length - (head.match(/colSpan/g) ?? []).length, t).toBe(n[t][1]);
    }
  });
  it("넓게 걸친 빈 줄이 보이는 칸 수와 같다: 고정 표에서 더 걸치면 없던 칸이 생겨 폭이 어긋난다", () => {
    const s = read("src/app/(app)/projects/page.tsx");
    expect(s).toMatch(/colSpan=\{17\} className="[^"]*step-all"/);
    expect(s).toMatch(/colSpan=\{14\} className="[^"]*step-now"/);
  });
  it("쪽이나 연도를 넘기는 목록 화면은 모두 ListCols 를 쓴다", () => {
    const dir = path.join(ROOT, "src/app/(app)");
    const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith("page.tsx"));
    const paged = files.filter((f) => { const s = read(`src/app/(app)/${f}`); return /<Pager\b/.test(s) && /tbl-wrap/.test(s); });
    expect(paged.length).toBeGreaterThan(3);
    for (const f of paged) expect(read(`src/app/(app)/${f}`), f).toContain("<ListCols");
  });
});

describe("목록의 승인·반려 단추", () => {
  it("PC에서만 「견적」 단추처럼 좁힌다(휴대폰 단추 크기는 그대로)", () => {
    const r = rules.filter((x) => x.sel.some((s) => /cols-projects.*\.btn\.mini/.test(s)));
    expect(r.length).toBe(1);
    expect(r[0].ctx).toBe(`@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px)`);
    expect(r[0].decls).toContainEqual({ p: "min-width", v: "0" });
  });
});
