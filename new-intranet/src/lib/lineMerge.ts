/**
 * 페이먼트 표 줄(components/LineCells)의 칸 묶음과 다시 저장 충돌 때 합치기 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 화면 부품과 떼어 두어 시험(tests/merge-mine.test.ts)이 바로 부른다.
 */
import { typedAmount } from "@/lib/money";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { mergeMine } from "@/lib/mergeMine";

/** 줄 한 개의 화면 칸 값 */
export type Vals = { c1: number; t1: string; t2: string; price: string; qty: string; days: string; exe: string; company: string; remark: string; adj: boolean };

const numEq = (a: string, b: string, neg = false) => typedAmount(a, neg) === typedAmount(b, neg); // 읽을 수 없는 글자(NaN)는 늘 다르다

/** 줄 칸 묶음마다 같음 비교. 대분류는 직접 적는 이름(t1)과 한 묶음 */
export type Key = "cate1" | "t2" | "price" | "qty" | "days" | "exe" | "company" | "remark" | "adj";
export const KEYS: { k: Key; label: string; same: (a: Vals, b: Vals) => boolean; take: (to: Vals, from: Vals) => Vals; show: (x: Vals) => string }[] = [
  { k: "cate1", label: "대분류", same: (a, b) => a.c1 === b.c1 && (a.c1 !== ETC1 || a.t1.trim() === b.t1.trim()), take: (t, f) => ({ ...t, c1: f.c1, t1: f.t1 }), show: (x) => (x.c1 === ETC1 ? x.t1 : String(x.c1)) },
  { k: "t2", label: "소분류", same: (a, b) => a.t2.trim() === b.t2.trim(), take: (t, f) => ({ ...t, t2: f.t2 }), show: (x) => x.t2 },
  { k: "price", label: "단가", same: (a, b) => numEq(a.price, b.price, true), take: (t, f) => ({ ...t, price: f.price }), show: (x) => x.price },
  { k: "qty", label: "수량", same: (a, b) => numEq(a.qty, b.qty), take: (t, f) => ({ ...t, qty: f.qty }), show: (x) => x.qty },
  { k: "days", label: "일수", same: (a, b) => numEq(a.days, b.days), take: (t, f) => ({ ...t, days: f.days }), show: (x) => x.days },
  { k: "exe", label: "실행가", same: (a, b) => numEq(a.exe, b.exe, true), take: (t, f) => ({ ...t, exe: f.exe }), show: (x) => x.exe },
  { k: "company", label: "업체명", same: (a, b) => a.company.trim() === b.company.trim(), take: (t, f) => ({ ...t, company: f.company }), show: (x) => x.company },
  { k: "remark", label: "비고", same: (a, b) => a.remark.trim() === b.remark.trim(), take: (t, f) => ({ ...t, remark: f.remark }), show: (x) => x.remark },
  { k: "adj", label: "조정", same: (a, b) => a.adj === b.adj, take: (t, f) => ({ ...t, adj: f.adj }), show: (x) => (x.adj ? "조정 항목" : "조정 아님") },
];

/**
 * 줄을 화면에 띄운 뒤(orig) 내가 적은 것(mine)과 서버의 새 내용(now)을 칸 묶음마다 합친다 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 내가 안 고친 칸은 새 값, 나만 고친 칸은 내 값, 둘 다 다르게 고친 칸은 내 값을 두고 clash 에 다른 사람 값을 적는다.
 */
export function mergeRow(orig: Vals, mine: Vals, now: Vals): { vals: Vals; clash: Partial<Record<Key, string>> } {
  let vals = now;
  const clash: Partial<Record<Key, string>> = {};
  for (const x of KEYS) {
    const m = mergeMine<Vals>(orig, mine, now, x.same);
    if (m.value === mine) vals = x.take(vals, mine);
    if (m.clash) clash[x.k] = x.show(now);
  }
  return { vals, clash };
}

/** 줄의 모든 칸이 같은가 (칸 묶음 비교를 그대로 모아 쓴다 — 고친 칸 판단과 합치기가 다른 기준을 쓰지 않게) */
export const sameVals = (a: Vals, b: Vals) => KEYS.every((x) => x.same(a, b));
