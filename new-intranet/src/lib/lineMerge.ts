/**
 * 페이먼트 표 줄(components/LineCells)의 칸 묶음과 다시 저장 충돌 때 합치기 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 화면 부품과 떼어 두어 시험(tests/merge-mine.test.ts)이 바로 부른다.
 */
import { CATE1_ETC as ETC1 } from "@/lib/cateRules";
import { mergeMine } from "@/lib/mergeMine";
import { typedAmount } from "@/lib/money";
import { adjustStatusOf, countInput, LINE_STATUS } from "@/lib/rules";
import { sameAmount as numEq } from "@/lib/sameSaved";

/** 줄 한 개의 화면 칸 값. n1: 고를 때의 대분류 이름(그 뒤 사용 중지되어 목록에서 빠져도 무엇을 골랐는지 안다. 견줄 때는 보지 않는다) */
export type Vals = { c1: number; n1?: string; t1: string; t2: string; price: string; qty: string; days: string; exe: string; company: string; remark: string; adj: boolean };

/** 수량·일수: 빈칸은 1로 저장된다(rules.countInput). 저장과 같은 규칙으로 견준다(2차 검토 7) */
const countEq = (a: string, b: string) => numEq(String(countInput(a)), String(countInput(b)));

/**
 * 줄 칸 묶음마다 같음 비교. 대분류·소분류(와 직접 적는 이름)는 한 묶음이다: 따로 합치면 한 사람의 대분류에 다른 사람의 소분류가 붙어
 * 아무도 고르지 않은 분류가 된다(1차 검토 9).
 */
export type Key = "cate" | "price" | "qty" | "days" | "exe" | "company" | "remark";
/**
 * 이 값이 조정 항목으로 저장되는가: 「조정」을 골랐거나 실행가가 마이너스다(rules.adjustStatusOf 와 같은 규칙).
 * 실행가와 「조정」은 함께 지급 여부를 정하므로 한 묶음으로 견주고 합친다. 따로 합치면 한 사람의 실행가에 다른 사람의 「조정」(마이너스라서 켜진 것 포함)이 붙어
 * 아무도 정하지 않은 「지급 없는 200원」이 됐다(5차 검토 20).
 */
export const isAdjust = (v: Pick<Vals, "exe" | "adj">) => adjustStatusOf(v.adj, typedAmount(v.exe, true) || 0) === LINE_STATUS.adjust;
/** 대분류 이름: 지금 목록(name)에 있으면 그 이름, 없으면 고를 때의 이름 */
export const cate1Of = (v: Vals, name?: (n: number) => string | undefined) => (v.c1 === ETC1 ? v.t1 : name?.(v.c1) || v.n1 || (v.c1 ? "선택한 대분류" : ""));
export const KEYS: { k: Key; label: string; same: (a: Vals, b: Vals) => boolean; take: (to: Vals, from: Vals) => Vals; show: (x: Vals, cateName?: (n: number) => string | undefined) => string }[] = [
  {
    k: "cate", label: "대분류·소분류",
    same: (a, b) => a.c1 === b.c1 && (a.c1 !== ETC1 || a.t1.trim() === b.t1.trim()) && a.t2.trim() === b.t2.trim(),
    take: (t, f) => ({ ...t, c1: f.c1, n1: f.n1, t1: f.t1, t2: f.t2 }),
    show: (x, name) => [cate1Of(x, name), x.t2].map((v) => v.trim()).filter(Boolean).join(" · "),
  },
  { k: "price", label: "단가", same: (a, b) => numEq(a.price, b.price, true), take: (t, f) => ({ ...t, price: f.price }), show: (x) => x.price },
  { k: "qty", label: "수량", same: (a, b) => countEq(a.qty, b.qty), take: (t, f) => ({ ...t, qty: f.qty }), show: (x) => x.qty },
  { k: "days", label: "일수", same: (a, b) => countEq(a.days, b.days), take: (t, f) => ({ ...t, days: f.days }), show: (x) => x.days },
  {
    k: "exe", label: "실행가",
    same: (a, b) => numEq(a.exe, b.exe, true) && isAdjust(a) === isAdjust(b),
    take: (t, f) => ({ ...t, exe: f.exe, adj: f.adj }),
    show: (x) => [x.exe, isAdjust(x) ? "조정 항목" : ""].filter(Boolean).join(" · "),
  },
  { k: "company", label: "업체명", same: (a, b) => a.company.trim() === b.company.trim(), take: (t, f) => ({ ...t, company: f.company }), show: (x) => x.company },
  { k: "remark", label: "비고", same: (a, b) => a.remark.trim() === b.remark.trim(), take: (t, f) => ({ ...t, remark: f.remark }), show: (x) => x.remark },
];
const keyOf = (k: Key) => KEYS.find((x) => x.k === k)!;

/** 두 사람이 다르게 고쳐 아직 어느 쪽으로 할지 정하지 않은 칸 묶음들 */
export type Clash = Key[];

/**
 * 줄을 화면에 띄운 뒤(orig) 내가 적은 것(mine)과 서버의 새 내용(now)을 칸 묶음마다 합친다 (결정 2026-12-28 동시-12, lib/mergeMine 과 같은 규칙).
 * 내가 안 고친 칸은 새 값, 나만 고친 칸은 내 값, 둘 다 다르게 고친 칸은 내 값을 두고 clash 에 적는다(다른 사람 값은 now 에 있다).
 * before: 앞서 겹쳤는데 아직 정하지 않은 칸. 화면을 다시 불러와도 내 값과 저장된 값이 아직 다르면 표시를 잃지 않는다(1차 검토 10).
 * canAdjust: 지금 「조정」을 바꿀 수 있는 줄인가. 그사이 페이먼트에 묶여 바꿀 수 없으면 저장된 「조정」을 따르고, 내가 바꾼 것이 버려졌는지를 adjLost 로 알린다:
 * 예전엔 보이지도 보내지도 않는 「조정」을 고친 것으로 계속 들고 있었다(5차 검토 9).
 */
export function mergeRow(orig0: Vals, mine0: Vals, now: Vals, before: Clash = [], canAdjust = true): { vals: Vals; clash: Clash; adjLost: boolean } {
  const adjLost = !canAdjust && mine0.adj !== orig0.adj && mine0.adj !== now.adj;
  const orig = canAdjust ? orig0 : { ...orig0, adj: now.adj }, mine = canAdjust ? mine0 : { ...mine0, adj: now.adj };
  let vals = now;
  const clash: Clash = [];
  for (const x of KEYS) {
    const m = mergeMine<Vals>(orig, mine, now, x.same);
    if (m.value === mine) vals = x.take(vals, mine);
    if (m.clash || (before.includes(x.k) && m.value === mine && !x.same(mine, now))) clash.push(x.k);
  }
  return { vals, clash, adjLost };
}

/** 겹친 칸을 다른 사람 값으로 */
export const takeOther = (k: Key, mine: Vals, now: Vals): Vals => keyOf(k).take(mine, now);
/** 아직 보여 줄 겹침: 내가 그 값과 같게 고쳤으면 겹친 것이 아니다 */
export const openClash = (clash: Clash, mine: Vals, now: Vals): Clash => clash.filter((k) => !keyOf(k).same(mine, now));
/** 실행가 묶음의 겹침 가운데 「조정」도 갈렸는가: 금액만 다르면 「조정」은 겹친 것이 아니라 칠하지 않는다(합치고 고르는 것은 그대로 한 묶음) */
export const adjClash = (open: Clash, mine: Vals, now: Vals) => open.includes("exe") && isAdjust(mine) !== isAdjust(now);

/** 줄의 모든 칸이 같은가 (칸 묶음 비교를 그대로 모아 쓴다 — 고친 칸 판단과 합치기가 다른 기준을 쓰지 않게) */
export const sameVals = (a: Vals, b: Vals) => KEYS.every((x) => x.same(a, b));

/**
 * 새 줄에 무엇이든 적었는가. 화면과 서버(일괄 저장이 빈 줄을 건너뛸 때)가 함께 쓴다: 따로 판단하면 화면은 보낸 줄을 빼고 서버는 저장하지 않아 적은 것이 사라진다(5차 검토 8).
 * 수량·일수는 처음 값 1(빈칸도 1)에서 바뀌었으면 적은 것이다. 「조정」은 잠긴 프로젝트에서 처음부터 켜져 있으므로 보지 않는다.
 */
export function newLineTouched(v: { [K in Exclude<keyof Vals, "c1" | "n1" | "adj">]: string } & { c1: unknown; /** 붙여 넣었는데 목록에 없는 대분류 글 */ n1?: string }): boolean {
  return !!(Number(v.c1) || v.n1 || [v.t1, v.t2, v.price, v.exe, v.company, v.remark].some((x) => x.trim()) || !countEq(v.qty, "1") || !countEq(v.days, "1"));
}

/** 빈 새 줄 (수량·일수의 1은 적은 것으로 치지 않는다) */
export const BLANK: Vals = { c1: 0, t1: "", t2: "", price: "", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false };
/** 줄에 적던 것을 사람이 읽는 글로: 다시 넣지 못할 때 남긴다(components/leftOver). 연 때와 달라진 칸만. 없으면 빈 글.
 * 저장되는 값은 같아도 빈칸에 0 을 적은 것은 적은 것이라 함께 보인다(5차 검토 63) */
export function tellRow(name: string, orig: Vals, mine: Vals, cateName: (n: number) => string | undefined): string {
  const zero = (k: Key) => (k === "price" || k === "exe") && !orig[k].trim() && !!mine[k].trim();
  const parts = KEYS.filter((x) => !x.same(orig, mine) || zero(x.k)).map((x) => `${x.label} ${x.show(mine, cateName) || "(미입력)"}`);
  return parts.length ? `「${name}」 항목: ${parts.join(", ")}` : "";
}
