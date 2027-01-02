/**
 * 목록 칸 폭 고정(2026-12-29): 연도·쪽을 넘겨도 칸이 움직이지 않고, PC에서 표가 옆으로 밀리지 않는다.
 * 폭을 정하는 곳(globals.css 「목록 칸 폭」)과 칸 차례(components/ListCols.tsx)를 함께 읽어, 표 상자 폭을 1px 씩 바꾸며 합이 드는지 센다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LIST_COLS, ListCols, type ListName } from "@/components/ListCols";
import { keepNum } from "@/lib/keepNum";
import { hugeTotal } from "@/lib/money";
import { BREAKPOINTS } from "@/lib/breakpoints";
import { rulesOf } from "./css-dup.test";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const rules = rulesOf(read("src/app/globals.css"));

/** 표 상자의 폭(px). 창 폭이 아니다: 메뉴를 펼쳤는지, 「크게 보기」인지에 따라 같은 창에서도 달라진다 */
type View = { box: number; dues?: boolean };
/** 창 폭에서 표 상자가 쓸 수 있는 폭: 메뉴(펼침 178·접힘 50), 본문 여백, 세로 스크롤 막대 17px(윈도우)을 뺀 값. 브라우저에서 잰 값(2026-12-29) */
const room = (w: number, rail: "wide" | "mini") => (w - 17) / (w <= BREAKPOINTS.pcZoomOffMax ? 1 : w >= BREAKPOINTS.pcWideMin ? BREAKPOINTS.pcZoomWide : BREAKPOINTS.pcZoom) - (rail === "wide" ? 178 : 50) - (w <= BREAKPOINTS.tightPcMax ? 16 : w <= BREAKPOINTS.narrowPcMax ? 42 : 50);

/** 그 상자에 걸리는 @container list 인가 */
const on = (ctx: string, box: number) => {
  const m = /^@container list \((?:(min|max)-width: (\d+)px|width ([<>]) (\d+)px)\)$/.exec(ctx);
  if (!m) return false;
  return m[1] ? (m[1] === "min" ? box >= +m[2] : box <= +m[2]) : m[3] === "<" ? box < +m[4] : box > +m[4];
};
/** 목록 t 의 규칙인지와, 표 안의 어느 칸을 가리키는지. 이 파일이 아는 선택자 모양만 받는다 */
function target(sel: string, t: ListName, v: View): string | null {
  const m = /^(?::is\(([^)]*)\)|(\.cols-\w+(?:\.dues|:not\(\.dues\))?))(?: (?::is\(([^)]*)\)|(\.c-\w+)))?$/.exec(sel);
  if (!m) return null;
  const heads = (m[1] ?? m[2]).split(",").map((x) => x.trim());
  if (!heads.some((h) => h === `.cols-${t}` || h === `.cols-${t}${v.dues ? ".dues" : ":not(.dues)"}`)) return null;
  return m[3] ?? m[4] ?? "table";
}
/** 목록 폭 규칙만 추려 둔다(상자 폭마다 다시 훑는다) */
const own = rules.filter((r) => /^@container list /.test(r.ctx) && r.sel.some((s) => s.includes(".cols-")));
const weight = (sel: string) => (sel.match(/\.dues/) ? 1 : 0);
function value(t: ListName, col: string, prop: string, v: View): string | undefined {
  let best: { w: number; v: string } | undefined;
  for (const r of own) {
    if (!r.decls.some((d) => d.p === prop) || !on(r.ctx, v.box)) continue;
    for (const sel of r.sel) {
      const to = target(sel, t, v);
      if (!to || !to.split(",").some((x) => x.trim() === (col === "table" ? "table" : `.c-${col}`))) continue;
      for (const d of r.decls) if (d.p === prop && (!best || weight(sel) >= best.w)) best = { w: weight(sel), v: d.v };
    }
  }
  return best?.v;
}
/** 넓은 화면에서 칸이 늘기 시작하는 상자 폭도 CSS 에서 읽는다 */
const GROW_FROM = Number(/--grow: max\(0px, 100cqw - (\d+)px\)/.exec(read("src/app/globals.css"))?.[1]);
/** 결재 대기 표가 늘기 시작하는 상자 폭 */
const ROOM_FROM = Number(/--room: max\(0px, 100cqw - (\d+)px\)/.exec(read("src/app/globals.css"))?.[1]);
const INBOX = ["inleave", "inpay", "inpro", "stuckpro", "stuckpay", "backpay", "draftpay", "backpro", "minepay", "minepro", "draftpro", "gonepay", "gonepro", "backleave", "mineleave"] as const;
function px(raw: string, box: number): number {
  const js = raw
    .replaceAll("var(--grow)", `${Math.max(0, box - GROW_FROM)}px`)
    .replaceAll("var(--room)", `${Math.max(0, box - ROOM_FROM)}px`)
    .replace(/(\d+)cqw/g, (_, n) => `${(+n * box) / 100}px`)
    .replace(/clamp\(([^,]+),([^,]+),([^)]+)\)/, "Math.min(Math.max($1,$2),$3)")
    .replace(/(?<!\.)\bmax\(/g, "Math.max(")
    .replaceAll("calc", "")
    .replace(/(\d)px/g, "$1");
  if (!/^[\d\s.+*()\-,a-zM]*$/.test(js)) throw new Error(`모르는 폭: ${raw}`);
  return Number(new Function(`return ${js}`)());
}
const fixed = (t: ListName, v: View) => value(t, "table", "table-layout", v) === "fixed";
const minOf = (t: ListName, v: View) => px(value(t, "table", "min-width", v) ?? "0px", v.box);
function layout(t: ListName, v: View) {
  const cols = LIST_COLS[t].filter((k) => !(t === "projects" && k === "step"));
  const set = cols.map((k) => value(t, k, "width", v)).filter((x): x is string => !!x).map((x) => px(x, v.box));
  return { sum: set.reduce((a, b) => a + b, 0), free: cols.length - set.length };
}
const NAMES = Object.keys(LIST_COLS) as ListName[];
const BOXES = Array.from({ length: 1800 - 600 + 1 }, (_, i) => 600 + i).concat(869.5, 1159.5); // 「크게 보기」의 확대 때문에 소수 폭도 생긴다
const each = (t: ListName, f: (v: View, at: string) => void) => {
  for (const dues of t === "payments" ? [true, false] : [false]) for (const box of BOXES) f({ box, dues }, `상자 ${box}px${dues ? " 관리팀" : ""}`);
};

describe("목록 칸 폭", () => {
  it("상자를 list 로 두는 것은 화면 761px 이상뿐이고, 목록 폭 규칙은 모두 그 안에서만 걸린다(휴대폰 카드와 종이는 그대로)", () => {
    const made = rules.filter((r) => r.decls.some((d) => /^container/.test(d.p) && /\blist\b/.test(d.v)));
    expect(made.map((r) => r.ctx)).toEqual([`@media screen and (min-width: ${BREAKPOINTS.phoneMax + 1}px)`]);
    expect(made[0].sel).toEqual([".tbl-wrap:has(> table > .list-cols)"]);
    const out = rules.filter((r) => r.sel.some((s) => /\.cols-|\.list-cols/.test(s)) && r !== made[0] && !/^@container list /.test(r.ctx) && !r.decls.every((d) => /^(background(-.*)?|color|font-weight|--total|--total-fg)$/.test(d.p)));
    expect(out.map((r) => r.sel.join(", "))).toEqual([]);
  });
  it.each(NAMES)("%s: 모든 칸의 폭이 정해져 있고, 긴 글 칸만 남는 폭을 받는다", (t) => {
    const v = { box: 1207 };
    expect(fixed(t, v)).toBe(true);
    const free = [...new Set(LIST_COLS[t].filter((k) => !value(t, k, "width", v) && !(t === "projects" && k === "step")))];
    expect(free.length).toBeGreaterThan(0);
    for (const k of free) expect(["name", "why", "detail", "code", "memo"]).toContain(k);
  });
  it.each(NAMES)("%s: 폭을 고정한 자리에서는 상자가 몇 px 이든 칸이 다 들어가고, 긴 글 칸이 60px 밑으로 줄지 않는다", (t) => {
    const bad: string[] = [];
    each(t, (v, at) => {
      if (!fixed(t, v)) return;
      const l = layout(t, v), have = Math.max(v.box, minOf(t, v));
      if (have - l.sum < 60 * l.free) bad.push(`${at}: 표 ${have} 칸 합 ${l.sum}`);
    });
    expect(bad.slice(0, 5)).toEqual([]);
  });
  it("메뉴를 접은 1024px 창부터, 그리고 메뉴를 직접 펼쳐 둔 1200px 창(노트북 1280·1366px 포함)부터 표가 상자를 넘지 않는다", () => {
    for (const t of NAMES)
      for (const [rail, from] of [["mini", 1024], ["wide", 1200]] as const)
        for (let w = from; w <= 1920; w++) {
          const box = room(w, rail);
          expect(minOf(t, { box }), `${t} ${rail} ${w}px`).toBeLessThanOrEqual(box);
        }
  });
  it("메뉴를 직접 펼쳐 둔 사람도 기본 배율 때문에 표가 새로 밀리지 않는다: 배율 없이 들어가던 창에서는 배율이 걸려도 들어간다", () => {
    for (let w = BREAKPOINTS.pcZoomOffMax + 1; w <= 1920; w++) {
      const box = room(w, "wide");
      for (const t of NAMES) expect(minOf(t, { box }), `${t} ${w}px`).toBeLessThanOrEqual(box);
    }
  });
  it("폭을 고정하지 않는 좁은 자리에서는 정한 칸 폭도 푼다: 자동 배치에서 col 폭은 최소 폭이 되어 표를 민다", () => {
    const loose = rules.filter((r) => r.sel.some((s) => s.endsWith("> .list-cols > col[class]")) && r.decls.some((d) => d.p === "width" && d.v === "auto"));
    expect(loose.length).toBe(2); // 업체 목록은 고정하는 자리가 달라 따로 푼다
    for (const t of NAMES) {
      if ((INBOX as readonly string[]).includes(t)) {
        each(t, (v, at) => expect(fixed(t, v) || LIST_COLS[t].every((k) => !value(t, k, "width", v)), `${t} ${at}`).toBe(true));
        continue;
      }
      if (t === "mismatch") continue; // 칸 합 510px 이라 고정하지 않는 자리(700px 미만)에서도 들어간다
      each(t, (v, at) => expect(fixed(t, v) || loose.some((r) => on(r.ctx, v.box) && r.sel[0].includes(`.cols-${t}`)), `${t} ${at}`).toBe(true));
    }
  });
  it("칸 여백은 이 파일이 아는 규칙뿐이다(아래 글자 폭 계산이 이 값을 쓴다. 바꾸면 PAD 도 고친다)", () => {
    const pads = rules.filter((r) => r.sel.some((x) => /\.cols-/.test(x)) && r.decls.some((d) => /^padding/.test(d.p)));
    expect(pads.map((r) => [r.ctx.replace("@container list ", ""), r.sel.join(), r.decls.filter((d) => /^padding/.test(d.p)).map((d) => `${d.p.slice(8)} ${d.v}`).join()])).toEqual([
      ["(width > 0px)", ":is(.cols-projects, .cols-payments, .cols-ledger) td.n", "left 0"],
      ["(width > 0px)", ".cols-projects :is(td, th).n", "right 5px"],
      ["(width > 0px)", ".cols-projects tr > th:last-child", "left 0,right 0"],
      ["(width > 0px)", ":is(.cols-projects, .cols-payments) :is(.m-step, .step-now, .m-del) .btn.mini", " 0 4px"],
      ["(min-width: 870px)", ":is(.cols-cards, .cols-carry, .cols-gaps) td.n", "left 0"],
      ["(max-width: 1189px)", ":is(.cols-projects, .cols-payments, .cols-cards, .cols-carry, .cols-partners, .cols-ledger) :is(td, th):not(.n)", "left 2px,right 2px"],
      ["(min-width: 930px)", `:is(${INBOX.map((t) => `.cols-${t}`).join(", ")}) td.n`, "left 0"],
      ["(max-width: 1029px)", ":is(.cols-projects, .cols-payments, .cols-cards, .cols-carry, .cols-partners, .cols-ledger) :is(td, th):not(.n)", "left 1px,right 1px"],
      ["(max-width: 1029px)", ".cols-projects :is(td, th).n", "right 2px"],
    ]);
    expect(read("src/app/globals.css")).toMatch(/\nth, td \{ padding: 4px 3px; [^}]*\}/);
    expect(read("src/app/globals.css")).toMatch(/\ntd\.n, th\.n \{ [^}]*padding-right: 7px; \}/);
  });
  it("한 줄로 두는 글자는 정한 크기까지 칸 안에 들어간다. 더 큰 금액은 칸 안에서 꺾인다", () => {
    const left = (box: number) => (box <= 1029 ? 1 : box <= 1189 ? 2 : 3);
    const right = (t: ListName, box: number) => (t === "projects" ? (box <= 1029 ? 2 : 5) : 7);
    // 브라우저에서 잰 글자 폭(2026-12-29)
    const money: [ListName, number, string, string?][] = [
      ["projects", 89.4, "99,999,999,999"], ["projects", 89.4, "99,999,999,999", "bill"], ["ledger", 89.4, "99,999,999,999"], ["carry", 89.4, "99,999,999,999"],
      ["payments", 82.1, "9,999,999,999"], ["cards", 80, "-999,999,999"],
      ["inpay", 82.1, "9,999,999,999"], ["inpro", 82.1, "9,999,999,999"], ["stuckpay", 82.1, "9,999,999,999"], ["backpay", 82.1, "9,999,999,999"], ["draftpay", 82.1, "9,999,999,999"], ["minepay", 82.1, "9,999,999,999"],
    ];
    const text: [ListName, string, number, string][] = [
      ["projects", "date", 69.7, "2026.10.22-"], ["payments", "date", 69.7, "2026.10.22-"], ["ledger", "date", 69.7, "2026.10.22-"], ["carry", "date", 69.7, "2026.10.22-"],
      ["cards", "date", 64.5, "2026.10.22"],
      ["cards", "used", 64.5, "2026.10.22"],
      ...INBOX.map((t): [ListName, string, number, string] => [t, "date", 69.7, "2026.10.22-"]),
      ["inpro", "team", 38.3, "기획2팀"], ["stuckpro", "team", 38.3, "기획2팀"], ["stuckpay", "team", 38.3, "기획2팀"],
      // 새 인트라넷에서 올린 페이먼트의 P.NO 는 1,000,000번부터(paymentTables.NATIVE_ID_START), 프로젝트 번호는 연도 두 자리+세 자리
      ...(["payments", "inpay", "stuckpay", "backpay", "draftpay", "minepay"] as const).map((t): [ListName, string, number, string] => [t, "no", 53, "1000123"]),
      ...(["projects", "inpro", "stuckpro", "backpro", "minepro"] as const).map((t): [ListName, string, number, string] => [t, "no", 38, "26272"]),
      // 건수를 세는 번호는 줄이 쌓이면 다섯 자리가 된다: 법인카드 목록이 1,000건을 넘자 번호가 「108/25」로 꺾였다
      ["cards", "no", 36.6, "10825"],
      ["partners", "tel", 90.7, "010-2014-9722"], ["partners", "acc", 117.8, "694-029589-04-011"], ["partners", "biz", 83.4, "123-45-67890"], ["partners", "count", 43.3, "페이먼트"], // 머리글 「페이먼트」는 nowrap 이 아니라 양쪽 여백 안에 들어야 한 줄이다(41.3 + 여백·선 2)
      ["inleave", "date", 147, "2026.12.30 ~ 2027.01.04"], ["inleave", "act", 91, "승인 반려"], ["minepay", "due", 103, "2026.12.10에서 바뀜"], ["inpay", "act", 91, "승인 반려"], ["inpro", "act", 91, "승인 반려"], ["projects", "team", 38.3, "기획2팀"], ["projects", "now", 54.6, "담당자 차례"],
    ];
    const bad: string[] = [];
    for (const [t, w, what, k = "amt"] of money)
      each(t, (v, at) => {
        if (!fixed(t, v)) return;
        const tight = t === "projects" && v.box <= 1029 ? 0.34 * what.length : 0; // 글자 폭은 자간 -.06px 로 잰 값이라, -.4px 로 좁힌 만큼. 지금 기본 자간(-.18px)은 그보다 좁아 다른 칸에는 여유로 남는다
        const have = px(value(t, k, "width", v)!, v.box) - 1 - right(t, v.box);
        if (have < w - tight) bad.push(`${t} ${what} ${at}: ${have} < ${w - tight}`);
      });
    // 가운데로 맞춘 글자는 오른쪽 여백까지 써도 옆 칸을 덮지 않는다
    for (const [t, k, w, what] of text)
      each(t, (v, at) => {
        if (!fixed(t, v)) return;
        const have = px(value(t, k, "width", v)!, v.box) - left(v.box);
        if (have < w) bad.push(`${t} ${what} ${at}: ${have} < ${w}`);
      });
    expect(bad.slice(0, 5)).toEqual([]);
    expect(rules.filter((r) => r.decls.some((d) => d.p === "letter-spacing") && r.sel.some((x) => x.includes(".cols-"))).map((r) => [r.ctx, r.sel.join(), r.decls])).toEqual([
      ["@container list (width > 0px)", ":is(.cols-projects, .cols-ledger) tr.total.huge > td.n", [{ p: "font-size", v: "var(--f-sub)" }, { p: "letter-spacing", v: "-.5px" }]],
      ["@container list (max-width: 1029px)", ".cols-projects td.n", [{ p: "letter-spacing", v: "-.4px" }]],
      ["@container list (max-width: 1029px)", ".cols-projects tr.total.huge > td.n", [{ p: "letter-spacing", v: "-.07em" }]],
    ]);
    // 합계 줄은 굵다. 12px 굵은 글자에서 「99,999,999,999」는 자간을 빼고 96.6px(브라우저에서 잼, 2027-01-02)
    for (const t of ["projects", "ledger"] as const)
      each(t, (v, at) => {
        if (!fixed(t, v)) return;
        const w = 96.6 - 14 * (t === "projects" && v.box <= 1029 ? 0.84 : 0.5);
        for (const k of t === "projects" ? ["amt", "bill"] : ["amt"]) expect(px(value(t, k, "width", v)!, v.box) - 1 - right(t, v.box), `${t} ${k} 합계 ${at}`).toBeGreaterThanOrEqual(w);
      });
    for (const f of ["src/app/(app)/projects/page.tsx", "src/app/(app)/ledger/page.tsx", "src/components/LineTotal.tsx"]) expect(read(f), f).toContain("hugeTotal(");
    expect([hugeTotal(1e9 - 1), hugeTotal(5, 1e9), hugeTotal(-1e9)]).toEqual(["", "huge", "huge"]);
    const fold = rules.filter((r) => r.sel.some((x) => /^:is\([^)]*\.cols-[^)]*\) td\.n$/.test(x)));
    expect(fold.length).toBe(3);
    // 뒤에 오는 규칙이 금액 칸을 다시 한 줄로 묶지 않는다
    const later = rules.slice(rules.indexOf(fold[0]) + 1).filter((r) => r.sel.some((x) => /td(\.[\w-]+)*\.n\b[^ ]*$/.test(x)) && r.decls.some((d) => (d.p === "white-space" && d.v !== "normal") || (d.p === "overflow-wrap" && d.v !== "anywhere")));
    expect(later.map((r) => r.sel.join())).toEqual([]);
    for (const r of fold) expect(r.decls).toEqual(expect.arrayContaining([{ p: "white-space", v: "normal" }, { p: "overflow-wrap", v: "anywhere" }]));
  });
  it("폭을 정한 목록에서 행사 기간은 두 줄로 나눠 그리고, 길이를 모르는 이름·계좌·메일 칸은 안에서 꺾는다", () => {
    for (const f of ["projects", "projects/carry", "ledger"]) {
      const s = read(`src/app/(app)/${f}/page.tsx`);
      expect(s, f).toMatch(/<td className="dates m-date">\{projectDateLines\(/);
    }
    expect(read("src/app/(app)/projects/carry/page.tsx")).not.toMatch(/nowrap[^>]*>\{showDates\(\w+\.r\.project_date/);
    const partners = read("src/app/(app)/partners/page.tsx");
    expect(partners).toContain('<td className="nowrap name-cell" data-l="은행">');
    // 전화·계좌는 칸에 드는 번호면 한 줄, 메일이 섞이거나 더 길면 칸 안에서 꺾는다. 글자 수는 위 글자 폭 표의 예와 같다
    expect([...partners.matchAll(/className=\{keepNum\(([\w.]+), (\d+)\)\}/g)].map((m) => [m[1], +m[2]])).toEqual([["p.contact_phone", "010-2014-9722".length], ["p.contact_hphone", "010-2014-9722".length], ["a.account", "694-029589-04-011".length]]);
    // 사업자등록번호는 길이가 정해져 있어 화면 어디서나 한 줄(nowrap), 종이에서도 한 줄(keep)
    expect(partners).toContain('<td className="nowrap keep" data-l="사업자등록번호">');
    const wrap = rules.filter((r) => r.sel.some((x) => x.endsWith("td.name-cell")));
    expect(wrap.length).toBe(2);
    for (const r of wrap) expect(r.decls).toEqual([{ p: "white-space", v: "normal" }, { p: "overflow-wrap", v: "anywhere" }]);
    // 결재 대기의 사람·팀 이름 칸도 프로젝트 목록과 같이 안에서 꺾는다
    expect(read("src/app/(app)/inbox/parts.tsx")).not.toMatch(/className="nowrap" data-l="(국 · 팀|등록자|결재할 팀)"/);
  });
  it("줄 번호 칸은 어느 목록에서나 꺾지 않는다(keep·nowrap): 붙이지 않으면 좁은 칸에서 숫자 가운데가 갈라진다", () => {
    const dir = path.join(ROOT, "src/app/(app)");
    const cells = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"))
      .flatMap((f) => [...read(`src/app/(app)/${f}`).matchAll(/<td(?: className="([^"]*)")?(?: data-l="(?:번호|P\.NO)")?>\{(?:total - \(page|list\.length - i|l\.num\}|code \|\||codeOf|listCode)/g)].map((m) => [f, m[1] ?? ""]));
    expect(cells.length).toBeGreaterThanOrEqual(9);
    expect(cells.filter(([, c]) => !/\b(keep|nowrap)\b/.test(c))).toEqual([]);
    const keep = rules.filter((r) => r.sel.some((x) => /td\.keep(:not\(\.nowrap\))?$/.test(x))).map((r) => `${r.ctx} ${r.sel.join()} ${r.decls[0].v}`).sort();
    expect(keep).toEqual([" td.keep nowrap", "@container list (width < 930px) .cols-partners td.keep:not(.nowrap) normal", "@media print .box:not(:has(.report)) .tbl-wrap td.keep nowrap"]);
    expect(keepNum("010-2014-9722", 13)).toBe("keep");
    expect(keepNum(null, 13)).toBe("keep");
    expect(keepNum("+82-10-2014-9722", 13)).toBe("name-cell");
    expect(keepNum("02-1234-5678 / a@b.kr", 13)).toBe("name-cell");
  });
  it("승인 네 칸과 「결재 차례」 한 칸: PC 화면은 늘 한 칸, 휴대폰과 종이는 네 칸이다", () => {
    const swap = rules.filter((r) => r.sel.some((s) => /\.step-(all|now)$/.test(s)) && r.decls.some((d) => d.p === "display") && r.ctx);
    expect([...new Set(swap.map((r) => r.ctx))]).toEqual(["@container list (width > 0px)"]);
    expect(swap.map((r) => [r.sel.join(), r.decls[0].v])).toEqual([[".m-projects .step-all", "none"], [".m-projects :is(td, th).step-now", "table-cell"], [".m-projects col.step-now", "table-column"]]);
    // 요청할 수 있는 날짜는 목록에 안내하지 않는다: 그 전에는 「미승인」, 되면 「요청」 단추(사용자 결정 2026-12-30)
    expect(read("src/app/(app)/projects/page.tsx")).not.toMatch(/projectRequestWait/);
  });
  it("칸 차례는 표 머리와 칸 수가 같다(표에 칸을 더하면 ListCols 도 고친다)", () => {
    const n: Record<ListName, [string, number]> = {
      lines: ["projects/[id]/lines/page.tsx", 13], projects: ["projects/page.tsx", 17], payments: ["payments/page.tsx", 13], cards: ["cards/page.tsx", 14], carry: ["projects/carry/page.tsx", 9],
      partners: ["partners/page.tsx", 10], clients: ["clients/page.tsx", 4], ledger: ["ledger/page.tsx", 10], gaps: ["ledger/page.tsx", 6], mismatch: ["ledger/page.tsx", 5], audit: ["settings/audit/page.tsx", 6], myleave: ["leave/page.tsx", 8], lots: ["leave/page.tsx", 4], leaves: ["leave/RequestTable.tsx", 10], leavepeople: ["leave/members/page.tsx", 12], leavelots: ["leave/members/[no]/page.tsx", 7], leavedocs: ["leave/promo/page.tsx", 8],
      inleave: ["inbox/parts.tsx", 8], inpay: ["inbox/parts.tsx", 10], inpro: ["inbox/parts.tsx", 13], stuckpro: ["inbox/parts.tsx", 6], stuckpay: ["inbox/parts.tsx", 9],
      draftpro: ["inbox/parts.tsx", 5], gonepay: ["inbox/parts.tsx", 7], gonepro: ["inbox/parts.tsx", 7], backleave: ["inbox/parts.tsx", 5], mineleave: ["inbox/parts.tsx", 5],
      backpay: ["inbox/parts.tsx", 8], draftpay: ["inbox/parts.tsx", 7], backpro: ["inbox/parts.tsx", 5], minepay: ["inbox/parts.tsx", 8], minepro: ["inbox/parts.tsx", 5],
    };
    for (const t of NAMES) {
      const s = read(`src/app/(app)/${n[t][0]}`).replace(/<SortHead [^>]*>/g, "<thead>").replaceAll("</SortHead>", "</thead>");
      expect(LIST_COLS[t].length, t).toBe(n[t][1]);
      // 폭 규칙을 고르는 이름(cols-…)과 칸 차례가 같은 표에 붙는다
      expect(s, t).toMatch(new RegExp(`<table className=[^>]*\\bcols-${t}\\b[^>]*>\\s*<ListCols of="${t}"(?: (?:skip|own)=\\{[^>]*\\})? />`));
      if (t === "ledger") {
        // 머리를 함수로 그려 여기서 못 센다. 넓게 걸친 빈 줄로 본다
        expect(s).toMatch(/!lines\.length && \(\s*<tr><td colSpan=\{10\}/);
        continue;
      }
      const table = s.slice(s.indexOf(`<ListCols of="${t}"`));
      const head = table.slice(table.indexOf("<thead>"), table.indexOf("</thead>"));
      // 묶음 머리(colSpan)는 아래 줄이 대신 센다
      expect((head.match(/<th\b/g) ?? []).length + (head.match(/<\w+Th\b/g) ?? []).length - (head.match(/colSpan/g) ?? []).length, t).toBe(n[t][1]);
    }
  });
  it("넓게 걸친 빈 줄이 보이는 칸 수와 같다: 고정 표에서 더 걸치면 없던 칸이 생겨 폭이 어긋난다", () => {
    const s = read("src/app/(app)/projects/page.tsx");
    expect(s).toMatch(/colSpan=\{16\} className="[^"]*step-all"/);
    expect(s).toMatch(/colSpan=\{13\} className="[^"]*step-now"/);
  });
  it("메뉴가 펼쳐진 1200·1366px 창의 프로젝트 목록에서 여섯 글자 클라이언트가 한 줄에 들고, 행사일·결재 차례가 옆 칸에 붙지 않는다", () => {
    for (const [w, box, name] of [[1200, 980, 95], [1366, 1017, 130]]) { // 표 상자는 브라우저에서 잰 값(2027-01-01)
      const of = (k: string) => px(value("projects", k, "width", { box })!, box) - 2;
      expect(of("client"), `${w}px`).toBeGreaterThanOrEqual(61 + 4); // 「가나다모터스」 11px 굵은 글자 60.6px(잰 값)
      expect(of("date"), `${w}px`).toBeGreaterThanOrEqual(65 + 6); // 「2026.12.05-」
      expect(of("now"), `${w}px`).toBeGreaterThanOrEqual(54 + 6); // 「관리팀 차례」
      expect(box - layout("projects", { box }).sum, `${w}px`).toBeGreaterThanOrEqual(name);
    }
  });
  it("쪽이나 연도를 넘기는 목록 화면은 모두 ListCols 를 쓴다", () => {
    const dir = path.join(ROOT, "src/app/(app)");
    const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith("page.tsx"));
    const paged = files.filter((f) => { const s = read(`src/app/(app)/${f}`); return /<Pager\b|name="g?year"/.test(s) && /tbl-wrap/.test(s); });
    expect(paged.length).toBeGreaterThan(5);
    for (const f of paged) expect(read(`src/app/(app)/${f}`), f).toContain("<ListCols");
  });
  it("결재 대기의 표는 모두 ListCols 를 쓴다: 하나라도 빠지면 그 표만 남는 폭이 한 칸에 몰려 비어 보인다", () => {
    const s = read("src/app/(app)/inbox/parts.tsx");
    expect((s.match(/<table\b/g) ?? []).length).toBe(INBOX.length);
    expect([...s.matchAll(/<ListCols of="(\w+)"/g)].map((m) => m[1]).sort()).toEqual([...INBOX].sort());
  });
  it("결재 대기의 칸 이름은 표 머리의 차례와 같다: 칸 수만 같고 차례가 바뀌면 폭이 엉뚱한 칸에 붙는다", () => {
    const s = read("src/app/(app)/inbox/parts.tsx").replace(/<SortHead [^>]*>/g, "<thead>").replaceAll("</SortHead>", "</thead>");
    const kind: [RegExp, string][] = [[/^(P\.NO|번호)$/, "no"], [/^행사명$/, "name"], [/^업체/, "co"], [/^지급예정일$/, "due"], [/(일|승인요청)$/, "date"], [/금액|계산서|일수$|남은 연차/, "amt"], [/등록자|신청자/, "writer"], [/^기간$/, "date"], [/^구분$/, "kind"], [/같은 날 일정/, "detail"], [/^다음 결재$/, "next"], [/팀$/, "team"], [/클라이언트/, "client"], [/수익률/, "rate"], [/완료보고서/, "go"], [/사유/, "why"]];
    for (const t of INBOX) {
      const table = s.slice(s.indexOf(`<ListCols of="${t}" />`));
      const head = table.slice(table.indexOf("<thead>"), table.indexOf("</thead>"));
      const names = [...head.matchAll(/<(th|\w+Th)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g)].map((m) => (/\blabel="([^"]+)"/.exec(m[0])?.[1] ?? m[2] ?? "").replace(/<span[\s\S]*?<\/span>|<[^>]*>/g, "").trim());
      expect(names.length, `${t} ${names}`).toBe(LIST_COLS[t].length);
      expect(names.map((h) => kind.find(([re]) => re.test(h))?.[1] ?? "act"), `${t} ${names}`).toEqual(LIST_COLS[t]);
    }
  });
  it("결재 대기에서 긴 글 칸 하나가 표의 절반(칸이 많은 표는 40%)을 넘게 가져가지 않는다", () => {
    const bad: string[] = [];
    for (const t of INBOX)
      each(t, (v, at) => { const l = layout(t, v); if (v.box >= 1000 && (v.box - l.sum) / l.free > v.box * (LIST_COLS[t].length < 7 ? 0.5 : 0.4)) bad.push(`${t} ${at}: ${v.box - l.sum}`); });
    expect(bad.slice(0, 5)).toEqual([]);
  });
  it("결재 대기의 결재 칸에서 글과 단추는 한 줄로 묶이지 않는다: 사람 이름·날수·단계에 따라 글이 길어지면 단추가 표 밖으로 나간다", () => {
    const s = read("src/app/(app)/inbox/parts.tsx");
    // 한 줄로 묶는 칸(td.step)은 글을 .step-set 안에 두거나, 단추만 담는다
    const cells = [...s.matchAll(/<table className="cols-(\w+)">|<td className="(?:[^"]* )?step(?: [^"]*)?"[^>]*>([\s\S]*?)<\/td>/g)];
    let t = "";
    const sets = new Set<string>();
    // PayRow 는 표보다 위에 적혀 있다
    for (const m of cells) {
      if (m[1]) { t = m[1]; continue; }
      if (m[2].includes('className="step-set"')) sets.add(t || "inpay");
      else expect(m[2].trim(), t).toMatch(/^<div className="row-actions tight">/);
    }
    expect([...sets].sort()).toEqual(["inpay", "minepay", "minepro"]);
    const sel = `:is(${[...sets].sort().map((x) => `.cols-${x}`).join(", ")}) .step-set`;
    const of = (x: string) => rules.filter((r) => r.sel.includes(x) && r.ctx === "@container list (width > 0px)").flatMap((r) => r.decls);
    expect(of(sel)).toEqual(expect.arrayContaining([{ p: "display", v: "flex" }, { p: "flex-wrap", v: "wrap" }, { p: "--step-gap", v: "0px" }]));
    expect(of(`${sel} > *`)).toContainEqual({ p: "white-space", v: "normal" });
  });
  it("폭을 고정하지 않는 좁은 자리에서 결재 대기의 지급예정일은 「저장」을 날짜 아래에 둔다: 나란히 두면 표가 45px쯤 더 밀린다", () => {
    const r = rules.filter((x) => x.sel.includes(".cols-inpay td.due .due-edit"));
    expect(r.map((x) => [x.ctx, x.decls[0]])).toEqual([["@container list (max-width: 929px)", { p: "grid-template-columns", v: "auto" }]]);
  });
  it("「삭제」 칸은 지울 줄이 없어도 줄마다 그린다: 쪽마다 칸 수가 다르면 폭이 흔들린다", () => {
    for (const f of ["projects", "payments", "cards"]) {
      const s = read(`src/app/(app)/${f}/page.tsx`);
      expect(s, f).toMatch(/<td className="[^"]*\bm-del print-drop"/);
      expect(s, f).not.toMatch(/(&&|\?)\s*\(?\s*<t[dh] className="[^"]*\bm-del\b/);
    }
  });
});

describe("목록의 승인·반려 단추", () => {
  it("나란히 놓이면 28px 높이·좌우 8px·사이 5px이고, 그 칸(.c-own)이 두 단추와 사이를 다 담으며 행사명 칸이 60px 밑으로 줄지 않는다", () => {
    const side = rules.find((x) => x.sel.join() === "td.step .row-actions.tight")!;
    const v = Object.fromEntries(side.decls.map((d) => [d.p, d.v]));
    expect([v["--act-h"], v["--act-pad"], v["--act-gap"]]).toEqual(["var(--l26)", "8px", "5px"]); // 줄 높이 26 + 위아래 테두리 2 = 28
    // 쌓아 놓는 자리는 세 값을 모두 줄인다
    const stacked = rules.filter((x) => x.sel.some((s) => s.endsWith(".row-actions.tight")) && x !== side && x.decls.some((d) => d.p === "--act-h"));
    expect(stacked.length).toBe(3);
    for (const r of stacked) { expect(r.decls).toContainEqual({ p: "flex-direction", v: "column" }); expect(r.decls.filter((d) => d.p.startsWith("--act-")).length).toBe(3); }
    const both = 2 * (22.7 + 16 + 2) + 5; // 「승인」「반려」 글자 22.7px(잰 값) + 좌우 여백 + 테두리
    for (const dues of [true, false]) for (const box of BOXES) {
      const w = value("payments", "own", "width", { box, dues }), pile = box <= (dues ? 1131 : 1029);
      expect(!!w, `상자 ${box}px${dues ? " 관리팀" : ""}`).toBe(!pile);
      if (!w) continue;
      expect(px(w, box)).toBeGreaterThanOrEqual(both + 4);
      const l = layout("payments", { box, dues }), step = px(value("payments", "step", "width", { box, dues })!, box);
      // 관리팀장은 팀장 칸과 관리팀 칸 둘 다 결재한다
      expect(box - l.sum - (dues ? 2 : 1) * (px(w, box) - step), `상자 ${box}px${dues ? " 관리팀" : ""}`).toBeGreaterThanOrEqual(60);
    }
  });
  it("넓은 칸은 보는 사람이 결재하는 단계에 붙는다: 팀장·관리팀·대표 차례대로", () => {
    const cols = (own?: boolean[]) => [...renderToStaticMarkup(createElement("table", null, createElement(ListCols, { of: "payments", own }))).matchAll(/<col class="([^"]*)"/g)].map((m) => m[1]);
    const at = LIST_COLS.payments.indexOf("step" as never);
    expect(cols([false, true, false]).map((c, i) => (c.includes("c-own") ? i - at : -1)).filter((i) => i >= 0)).toEqual([1]);
    expect(cols([false, false, true])[at + 2]).toBe("c-step c-own");
    expect(cols().join()).not.toContain("c-own");
    expect(read("src/app/(app)/payments/page.tsx")).toContain("own={[roleOf(me).leader && !isCeo(me), adminTeam, isCeo(me)]}");
  });
  it("PC에서만 「견적」 단추처럼 좁힌다(휴대폰 단추 크기는 그대로)", () => {
    const r = rules.filter((x) => x.sel.some((s) => /cols-projects.*\.btn\.mini/.test(s)));
    expect(r.length).toBe(1);
    expect(r[0].ctx).toMatch(/^@container list /);
    expect(r[0].decls).toContainEqual({ p: "min-width", v: "0" });
  });
});

describe("법인카드 사용 목록의 등록일", () => {
  it("사용일 아래에 등록한 날짜만 보이고(「등록」 글자는 없다), 등록일이 없는 자료는 사용일만 보인다", () => {
    expect(read("src/app/(app)/cards/page.tsx")).toContain('data-l="사용일">{showDates(c.used_date)}{c.app_date ? <span className="sub reg"><span className="sr">등록일 </span>{showDate(c.app_date)}</span> : null}</td>');
  });
});
