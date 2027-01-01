import { parseYmd } from "./dates";
import { FormError } from "./form";
import { type InvoiceItem, invoiceMoneyKey } from "./invoices";
import { won } from "./money";
import { findRule, ruleCalc, TAX_NONE, type TaxRule } from "./taxFormula";

/**
 * 빠뜨린 값과 이상한 값의 기준은 모두 여기 있다. 화면과 저장이 같은 함수를 쓴다(DB를 쓰지 않는다).
 *  - 막는 것(…Problem): 글이 나오면 저장하지 않는다
 *  - 한 번 묻는 것(ask…): 글이 나오면 그 글을 보이고 묻는다. 맞다고 하면 저장한다
 * 묻는 방식은 「비슷한 이름」(partnerRules.similarMark)·「이미 등록된 리저브 계산서」(reserveRules.sameMark)와 같다: 화면은 본 글을 그대로 담은 표시(oddMark)를
 * 폼의 ODD_OK 칸으로 보내고, 저장은 다시 셈해 그 표시에 없는 글이 있으면 저장하지 않고 알린다(askOdd).
 */
export const ODD_OK = "odd_ok";
/** 확인한 글들의 표시. 값이 바뀌면 글도 바뀌어 다시 묻는다 */
export const oddMark = (asks: readonly string[]) => JSON.stringify(asks);
/** 아직 확인하지 않은 글 */
export function oddLeft(asks: readonly string[], ok: string): string[] {
  let seen: unknown = [];
  try { seen = JSON.parse(ok || "[]"); } catch { /* 읽을 수 없으면 확인하지 않은 것이다 */ }
  return asks.filter((a) => !(Array.isArray(seen) && seen.includes(a)));
}
/** 저장이 부른다. ODD_OK 칸이 없는 화면(묻는 창을 아직 붙이지 않은 곳)에서는 확인할 길이 없으므로 묻지 않고 받는다 */
export function askOdd(fd: FormData, asks: readonly string[]) {
  if (!fd.has(ODD_OK)) return;
  const left = oddLeft(asks, String(fd.get(ODD_OK) ?? ""));
  if (left.length) throw new FormError(`${left.join("\n")}\n확인한 뒤 다시 저장해 주세요.`);
}

/* ───── 막는 것 ───── */

/** 세금 구분을 고르지 않음. 새 페이먼트의 칸은 「선택」(빈 값)으로 시작한다 */
export const taxPickProblem = (tax: string) => (tax.trim() ? "" : "세금 구분을 선택해 주세요.");

/**
 * 금액은 있는데 발행일이 빈 계산서 항목의 차례들. raw: 날짜로 읽을 수 없는 옛 발행일(있으면 빈 것이 아니다).
 * 이미 발행일 없이 저장된 금액은 그대로 둘 수 있다(저장된 개수만큼)
 */
export function invoiceDateMissing(rows: readonly { money: string; date: string; raw?: string }[], saved: readonly InvoiceItem[]): number[] {
  const kept = saved.filter((x) => x.money.trim() && !x.date.trim()).map((x) => invoiceMoneyKey(x.money));
  return rows.flatMap((r, i) => {
    if (!r.money.trim() || r.date.trim() || r.raw?.trim()) return [];
    const k = kept.indexOf(invoiceMoneyKey(r.money));
    if (k < 0) return [i];
    kept.splice(k, 1);
    return [];
  });
}
export const INVOICE_DATE_NEEDED = "발행일을 선택해 주세요.";

/** 계산서 금액(total) 가운데 리저브로 전환할 금액(cut)을 뺀 나머지. 적는 동안 보일 글(text)과, 넘었을 때의 글(problem) */
export function cutSplit(total: number, cut: number): { left: number; text: string; problem: string } {
  const left = total - cut;
  return left < 0
    ? { left, text: "", problem: `리저브로 전환할 금액(${won(cut)}원)이 계산서 금액(${won(total)}원)보다 큽니다.` }
    : { left, text: `프로젝트 ${won(left)}원 · 리저브 ${won(cut)}원`, problem: "" };
}

/** 새로 적는 클라이언트 코드의 글자. was: 저장된 코드(그대로 두면 보지 않는다) */
export const clientCodeProblem = (code: string, was = "") =>
  code.trim() === was.trim() || /^[A-Za-z0-9_-]+$/.test(code.trim()) ? "" : "코드에는 영문, 숫자, _, - 만 입력할 수 있습니다.";
/** 적는 동안 보일 겹침: 이 코드를 이미 쓰는 클라이언트. DB 처럼 대소문자를 가리지 않는다. 저장할 때는 masters.clientByCode 가 다시 본다 */
export const clientCodeOwner = <T extends { code: string }>(code: string, list: readonly T[], was = ""): T | undefined => {
  const k = (v: string) => v.trim().toLowerCase();
  return k(code) && k(code) !== k(was) ? list.find((c) => k(c.code) === k(code)) : undefined;
};

/* ───── 한 번 묻는 것 ───── */

const TAX_SAMPLE = 1_000_000;
/** 지급액이 공급가의 절반보다 작거나 1.5배보다 큰 세금 계산식. was: 저장된 구분들(계산이 그대로인 것은 다시 묻지 않는다) */
export function askTaxRules(rules: readonly TaxRule[], was: readonly TaxRule[] = []): string[] {
  return rules.filter((r) => !r.off && !was.some((o) => o.id === r.id && o.mode === r.mode && o.formula === r.formula)).flatMap((r) => {
    const { pay, broken } = ruleCalc(r, TAX_SAMPLE);
    return !broken && (pay < TAX_SAMPLE / 2 || pay > TAX_SAMPLE * 1.5) ? [`「${r.name}」: 공급가 ${won(TAX_SAMPLE)}원이면 지급액 ${won(pay)}원입니다.`] : [];
  });
}

/** 올해와 2년 넘게 차이 나는 행사일. was: 저장된 행사일(그대로면 묻지 않는다). 날짜는 화면 칸의 모양(2026-12-01)과 저장된 모양(2026.12.01) 모두 읽는다 */
export function askEventYear(start: string, end: string, thisYear: number, was: { start: string; end: string } = { start: "", end: "" }): string[] {
  const year = (v: string) => parseYmd(v)?.y;
  const far = (v: string, old: string) => { const y = year(v); return y !== undefined && y !== year(old) && Math.abs(y - thisYear) > 2 ? y : 0; };
  const s = far(start, was.start), e = far(end, was.end);
  return [s && `행사일이 ${s}년입니다. 맞습니까?`, e && e !== s && `행사 종료일이 ${e}년입니다. 맞습니까?`].filter((x): x is string => !!x);
}

/** 지급예정일 없이 관리팀 승인. 막지 않는다: 같은 확인 창에 날짜 칸을 두고 고르게 한다 */
export const askNoDue = (action: string, due: string | null | undefined): string[] => (action === "adminApprove" && !due?.trim() ? ["지급예정일이 비어 있습니다."] : []);
/** 그 창의 단추. save: 주 단추, later: 보조 단추 */
export const NO_DUE_BUTTONS = { save: "날짜 저장하고 승인", later: "나중에 정하기" } as const;

/* ───── 보이기만 하는 것 ───── */

/**
 * 결재가 끝나지 않은 페이먼트의 지급 금액이 지금 세금 계산식과 다르면 지금 식으로 낸 금액. 같거나(1원은 반올림) 견줄 수 없으면 null. 금액은 저절로 바꾸지 않는다.
 * supply: 저장할 때 확정한 공급가(없는 옛 페이먼트는 모른다). done: 대표 승인까지 끝남
 */
export function nowFormulaPay(o: { rules: readonly TaxRule[]; tax: string | null; supply: number | string | null | undefined; pay: number; done: boolean }): number | null {
  if (o.done || o.supply === null || o.supply === undefined) return null;
  const rule = findRule(o.rules, o.tax);
  // 설정에 없는 이름은 계산식을 모른다
  if (!o.rules.includes(rule) && rule.name !== TAX_NONE) return null;
  const { pay, broken } = ruleCalc(rule, Number(o.supply));
  return broken || Math.abs(pay - o.pay) <= 1 ? null : pay;
}
export const nowFormulaText = (pay: number) => `지금 계산식이면 ${won(pay)}원`;
