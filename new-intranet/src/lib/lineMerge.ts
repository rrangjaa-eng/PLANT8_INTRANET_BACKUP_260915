/**
 * 페이먼트 표 줄(components/LineCells)의 칸 묶음과 다시 저장 충돌 때 합치기 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 화면 부품과 떼어 두어 시험(tests/line-merge.test.ts)이 바로 부른다.
 */
import { fmtAmount, typedAmount } from "@/lib/money";
import { adjustPicked, countInput } from "@/lib/rules";
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { mergeMine } from "@/lib/mergeMine";

/** 줄 한 개의 화면 칸 값 */
export type Vals = { c1: number; t1: string; t2: string; price: string; qty: string; days: string; exe: string; company: string; remark: string; adj: boolean };

const numEq = (a: string, b: string, neg = false) => typedAmount(a, neg) === typedAmount(b, neg); // 읽을 수 없는 글자(NaN)는 늘 다르다

/** 수량·일: 빈칸은 1이다(저장·미리보기와 같은 규칙 rules.countInput) */
const countEq = (a: string, b: string) => numEq(String(countInput(a)), String(countInput(b)));

type Stored = Parameters<typeof adjustPicked>[0] & {
  cate1_num: number | null; cate1_name: string | null; cate2_name: string | null; quo_price: number | null; quo_soo: number | null; quo_day: number | null;
  quo_execute: number | null; quo_company: string | null; quo_remark: string | null;
};
/** 저장된 항목을 화면 칸 값으로. 화면을 그릴 때와, 겹쳐서 저장하지 못했을 때 서버가 지금 내용을 돌려줄 때 함께 쓴다 */
export const rowVals = (l: Stored): Vals => ({
  c1: Number(l.cate1_num ?? 0), t1: l.cate1_num === ETC1 ? l.cate1_name ?? "" : "", t2: l.cate2_name ?? "",
  price: fmtAmount(l.quo_price), qty: fmtAmount(l.quo_soo), days: fmtAmount(l.quo_day), exe: fmtAmount(l.quo_execute),
  company: l.quo_company ?? "", remark: l.quo_remark ?? "", adj: adjustPicked(l),
});

/** 아무것도 적지 않은 새 항목 */
export const BLANK: Vals = { c1: 0, t1: "", t2: "", price: "", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false };
/**
 * 새 항목에 무엇이든 적었나. 등록할지(서버)·적어 둘지(rowKeep)·떠날 때 물을지(화면)가 모두 이것 하나로 정한다:
 * 따로 정하면 수량만 적은 항목이 등록되지 않은 채 「등록했습니다」와 함께 사라진다.
 * adjustOnly: 조정 항목만 더하는 화면은 「조정」이 늘 켜져 있어 적은 것으로 치지 않는다
 */
export const itemTouched = (v: Vals, adjustOnly: boolean) =>
  !!(v.c1 || v.t1.trim() || v.t2.trim() || v.price.trim() || v.exe.trim() || v.company.trim() || v.remark.trim() || (v.adj && !adjustOnly)) || !countEq(v.qty, "1") || !countEq(v.days, "1");

/**
 * 줄 칸 묶음마다 같음 비교. 대분류·소분류(와 직접 적는 이름)는 한 묶음이다: 따로 합치면 한 사람의 대분류에 다른 사람의 소분류가 붙어
 * 아무도 고르지 않은 분류가 된다(1차 검토 9).
 */
export type Key = "cate" | "price" | "qty" | "days" | "exe" | "company" | "remark" | "adj";
export const KEYS: { k: Key; label: string; same: (a: Vals, b: Vals) => boolean; take: (to: Vals, from: Vals) => Vals; show: (x: Vals, cateName?: (n: number) => string) => string }[] = [
  {
    k: "cate", label: "대분류·소분류",
    same: (a, b) => a.c1 === b.c1 && (a.c1 !== ETC1 || a.t1.trim() === b.t1.trim()) && a.t2.trim() === b.t2.trim(),
    take: (t, f) => ({ ...t, c1: f.c1, t1: f.t1, t2: f.t2 }),
    show: (x, name) => [x.c1 === ETC1 ? x.t1 : name?.(x.c1) ?? String(x.c1), x.t2].map((v) => v.trim()).filter(Boolean).join(" · "),
  },
  { k: "price", label: "단가", same: (a, b) => numEq(a.price, b.price, true), take: (t, f) => ({ ...t, price: f.price }), show: (x) => x.price },
  { k: "qty", label: "수량", same: (a, b) => countEq(a.qty, b.qty), take: (t, f) => ({ ...t, qty: f.qty }), show: (x) => x.qty },
  { k: "days", label: "일수", same: (a, b) => countEq(a.days, b.days), take: (t, f) => ({ ...t, days: f.days }), show: (x) => x.days },
  { k: "exe", label: "실행가", same: (a, b) => numEq(a.exe, b.exe, true), take: (t, f) => ({ ...t, exe: f.exe }), show: (x) => x.exe },
  { k: "company", label: "업체명", same: (a, b) => a.company.trim() === b.company.trim(), take: (t, f) => ({ ...t, company: f.company }), show: (x) => x.company },
  { k: "remark", label: "비고", same: (a, b) => a.remark.trim() === b.remark.trim(), take: (t, f) => ({ ...t, remark: f.remark }), show: (x) => x.remark },
  { k: "adj", label: "조정", same: (a, b) => a.adj === b.adj, take: (t, f) => ({ ...t, adj: f.adj }), show: (x) => (x.adj ? "조정 항목" : "조정 아님") },
];
const keyOf = (k: Key) => KEYS.find((x) => x.k === k)!;

/** 두 사람이 다르게 고쳐 아직 어느 쪽으로 할지 정하지 않은 칸 묶음들 */
export type Clash = Key[];

/**
 * 줄을 화면에 띄운 뒤(orig) 내가 적은 것(mine)과 서버의 새 내용(now)을 칸 묶음마다 합친다 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 내가 안 고친 칸은 새 값, 나만 고친 칸은 내 값, 둘 다 다르게 고친 칸은 내 값을 두고 clash 에 적는다(다른 사람 값은 now 에 있다).
 * before: 앞서 겹쳤는데 아직 정하지 않은 칸. 화면을 다시 불러와도 내 값과 저장된 값이 아직 다르면 표시를 잃지 않는다(1차 검토 10).
 */
export function mergeRow(orig: Vals, mine: Vals, now: Vals, before: Clash = []): { vals: Vals; clash: Clash } {
  let vals = now;
  const clash: Clash = [];
  for (const x of KEYS) {
    const m = mergeMine<Vals>(orig, mine, now, x.same);
    if (m.value === mine) vals = x.take(vals, mine);
    if (m.clash || (before.includes(x.k) && m.value === mine && !x.same(mine, now))) clash.push(x.k);
  }
  return { vals, clash };
}

/** 겹친 칸을 다른 사람 값으로 */
export const takeOther = (k: Key, mine: Vals, now: Vals): Vals => keyOf(k).take(mine, now);
/** 아직 보여 줄 겹침: 내가 그 값과 같게 고쳤으면 겹친 것이 아니다 */
export const openClash = (clash: Clash, mine: Vals, now: Vals): Clash => clash.filter((k) => !keyOf(k).same(mine, now));

/**
 * 적던 줄을 이 화면에서 같은 뜻으로 저장할 수 있나. 페이먼트에 묶여 「조정」을 바꿀 수 없는데(can 이 false) 내가 조정을 바꿔 둔 줄이면 아니다:
 * 화면은 그 칸을 숨기고 빈 값을 보내 조정이 말없이 빠진다. 되살릴 때와 표를 새로 불러와 합칠 때(LineCells)가 함께 쓴다
 */
export const adjustFits = (can: boolean, base: Vals, mine: Vals, now: Vals) => can || mine.adj === base.adj || mine.adj === now.adj;

/** 줄의 모든 칸이 같은가 (칸 묶음 비교를 그대로 모아 쓴다 — 고친 칸 판단과 합치기가 다른 기준을 쓰지 않게) */
export const sameVals = (a: Vals, b: Vals) => KEYS.every((x) => x.same(a, b));
