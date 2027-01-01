/**
 * 엑셀에서 복사한 여러 칸을 견적 입력 표(견적서·실행가)에 채우기. 화면 부품과 떼어 두어 시험(tests/paste-cells.test.ts)이 바로 부른다.
 * 화면에 보이는 칸의 차례 그대로 누른 칸부터 오른쪽·아래로 채운다. 견적가·매출이익은 단가·수량·일·실행가로 셈하는 칸이라 넣지 않고, 셈과 다르면 알린다.
 */
import { isFreeCate2 } from "@/lib/cateRules";
import type { Vals } from "@/lib/lineMerge";
import { halfWidth, tidyAmount, typedAmount } from "@/lib/money";
import { previewAmounts } from "@/lib/rules";

export type C1 = { cate_num: number; cate_title: string };
export type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

/** 표의 칸 이름(td 의 data-l)과 차례. 견적서 표는 실행가·매출이익·업체명이 없다 */
export const ENTRY_COLS = ["대분류", "소분류", "단가", "수량", "일", "견적가", "실행가", "매출이익", "업체명", "비고"] as const;
export type EntryCol = (typeof ENTRY_COLS)[number];
export const QUOTE_ENTRY = ENTRY_COLS.filter((c) => c !== "실행가" && c !== "매출이익" && c !== "업체명");

/** 엑셀이 글자로 넘긴 표를 칸으로 나눈다. 칸 안에 줄바꿈·탭이 있으면 따옴표로 감싸 온다. 칸이 하나뿐이면 null: 지금처럼 그 칸에 그대로 붙인다 */
export function readCells(text: string): string[][] | null {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') (cell += '"', i++);
      else quoted = false;
    } else if (c === '"' && !cell && closes(s, i)) quoted = true;
    else if (c === "\t" || c === "\n") {
      rows[rows.length - 1].push(cell);
      cell = "";
      if (c === "\n") rows.push([]);
    } else cell += c;
  }
  rows[rows.length - 1].push(cell);
  const out = rows.map((r) => r.map((x) => x.replace(/\s+/g, " ").trim()));
  return out.length > 1 || out[0].length > 1 ? out : null;
}
/** 여는 따옴표의 짝이 칸 끝에 있는가: 「"특가" 조명」처럼 글자로 쓴 따옴표는 그대로 둔다 */
const closes = (s: string, i: number) => /^"(?:[^"]|"")*"(?=[\t\n]|$)/.test(s.slice(i));

/** 금액 글자에서 통화 표시와 빈칸만 뗀다. 나머지(소수점·「식」)는 그대로 두어 금액 칸이 빨갛게 알린다 */
const amount = (s: string, neg = false) => tidyAmount(halfWidth(s).replace(/[\s₩￦\\]/g, "").replace(/원$/, ""), neg);

/** 소분류 이름이 한 대분류에만 있으면 그 대분류. 없거나 여럿이면 짐작하지 않는다 */
export function onlyCate1(name: string, c2: C2[]): number {
  const at = new Set(c2.filter((x) => !isFreeCate2(x.NUM) && (x.SUBCATE_TIT ?? "").trim() === name).map((x) => Number(x.CATE_NUM)));
  return name && at.size === 1 ? [...at][0] : 0;
}

/** 대분류 글을 못 맞춘 줄인가: 고른 번호 없이 붙인 글(n1)만 있다 */
export const cate1Unread = (v: Pick<Vals, "c1" | "n1">) => !v.c1 && !!v.n1;

/** 한 줄 채우기. off: 견적가·매출이익 칸에 온 값이 셈과 다르다 */
export function fillRow(was: Vals, cells: string[], cols: readonly EntryCol[], from: EntryCol, c1: C1[], c2: C2[]): { v: Vals; off: boolean } {
  const v = { ...was };
  const at = cols.indexOf(from), calc: [EntryCol, string][] = [];
  cells.forEach((s, i) => {
    switch (cols[at + i]) {
      case "대분류": {
        const hit = c1.filter((c) => c.cate_title.trim() === s);
        Object.assign(v, hit.length === 1 ? { c1: hit[0].cate_num, n1: hit[0].cate_title } : { c1: 0, n1: s || undefined }, { t1: "" });
        break;
      }
      case "소분류": v.t2 = s; break;
      case "단가": v.price = amount(s, true); break;
      case "수량": v.qty = amount(s); break;
      case "일": v.days = amount(s); break;
      case "실행가": v.exe = amount(s, true); break;
      case "업체명": v.company = s; break;
      case "비고": v.remark = s; break;
      case "견적가": case "매출이익": if (s) calc.push([cols[at + i], s]); break;
    }
  });
  if (!v.c1 && !v.n1) {
    const only = c1.find((c) => c.cate_num === onlyCate1(v.t2, c2));
    if (only) Object.assign(v, { c1: only.cate_num, n1: only.cate_title, t1: "" });
  }
  const a = previewAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.exe });
  return { v, off: calc.some(([k, s]) => typedAmount(amount(s, true), true) !== (k === "견적가" ? a.expect : a.benefit)) };
}
