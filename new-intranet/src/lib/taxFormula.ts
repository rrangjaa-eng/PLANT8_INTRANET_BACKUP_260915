/**
 * 세금 구분별 계산식 (시스템 설정에서 식을 직접 적는다).
 * 방식은 셋: 식이 낸 세액을 공급가에 더하기(부가세) · 빼기 · 식이 곧 지급 금액(예: 공급가 * 0.967).
 * 아무 코드나 실행하지 않도록 아래 문법만 읽는 계산기를 따로 둔다 (eval 을 쓰지 않는다).
 *
 *   쓸 수 있는 것: 공급가 · 숫자(소수 가능, 뒤에 % 를 붙이면 100으로 나눈 값) · + - * / · 괄호
 *                  반올림( ) 올림( ) 버림( ) 절사10( ) 절사100( ) 절사1000( )
 *
 * 순수 함수라 화면(브라우저)과 서버가 같은 계산을 한다.
 */
import { taxKind, type TaxKind } from "./rules";
import { josa } from "./josa";
import { MAX_BIG } from "./money";

export type TaxMode = "add" | "sub" | "pay" | "none";
/** was: 이 구분이 예전에 쓰던 이름들. 그 이름으로 저장된 페이먼트도 이 구분의 식으로 계산한다 */
export type TaxRule = { name: string; mode: TaxMode; formula: string; was?: string[] };

export const TAX_MODE_LABEL: Record<TaxMode, string> = { add: "세액을 더하기", sub: "세액을 빼기", pay: "지급 금액을 식으로", none: "계산 없음" };
export const FORMULA_MAX = 200;

export const FORMULA_VAT = "반올림(공급가 * 10%)";
/** 사업소득 3.3% 공제 · 기타소득 22% 공제: 사용자가 쓰는 계산 그대로 지급 금액을 낸다 */
export const FORMULA_BUSINESS = "공급가 * 0.967";
export const FORMULA_OTHER = "공급가 * 0.78";
export const OTHER_INCOME = "기타소득";

class FormulaError extends Error {}

/** 0.1 * 3 같은 소수 계산의 끝자리 오차를 지운 뒤 자른다 (29999.999999 를 30000 으로) */
const tidy = (x: number) => Math.round(x * 1e6) / 1e6;
const FUNCS: Record<string, (x: number) => number> = {
  반올림: (x) => Math.round(tidy(x)),
  올림: (x) => Math.ceil(tidy(x)),
  버림: (x) => Math.floor(tidy(x)),
  내림: (x) => Math.floor(tidy(x)),
  절사10: (x) => Math.floor(tidy(x) / 10) * 10,
  절사100: (x) => Math.floor(tidy(x) / 100) * 100,
  절사1000: (x) => Math.floor(tidy(x) / 1000) * 1000,
};
const FUNC_NAMES = Object.keys(FUNCS).sort((a, b) => b.length - a.length);

type Tok = { t: "num"; v: number } | { t: "op"; v: string } | { t: "fn"; v: string } | { t: "var" };

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (num) {
      i += num[0].length;
      let v = Number(num[0]);
      if (s[i] === "%") { v /= 100; i++; }
      out.push({ t: "num", v });
      continue;
    }
    if ("+-*/()".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (s.startsWith("공급가", i)) { out.push({ t: "var" }); i += 3; continue; }
    const fn = FUNC_NAMES.find((f) => s.startsWith(f, i));
    if (fn) { out.push({ t: "fn", v: fn }); i += fn.length; continue; }
    if (c === ",") throw new FormulaError("숫자에 쉼표를 쓰지 말아 주세요. (예: 1000000)");
    if (c === "%") throw new FormulaError("% 는 숫자 바로 뒤에만 쓸 수 있습니다. (예: 공급가 * 10%)");
    throw new FormulaError(`「${s.slice(i, i + 6)}」 부분을 읽을 수 없습니다. 공급가·숫자·+ - * /·괄호·반올림·올림·버림·절사10 만 쓸 수 있습니다.`);
  }
  return out;
}

/** 식을 계산한다. 읽을 수 없으면 FormulaError */
function evaluate(src: string, supply: number): number {
  const tk = tokens(src);
  if (!tk.length) throw new FormulaError("계산식을 적어 주세요.");
  let p = 0;
  let depth = 0;
  const peekOp = (v: string) => { const t = tk[p]; return !!t && t.t === "op" && t.v === v; };
  const need = (v: string) => {
    if (!peekOp(v)) throw new FormulaError(v === ")" ? "닫는 괄호 ) 가 빠졌습니다." : `「${v}」 가 있어야 할 자리입니다.`);
    p++;
  };
  const expr = (): number => {
    let a = term();
    while (peekOp("+") || peekOp("-")) {
      const op = (tk[p++] as { v: string }).v;
      const b = term();
      a = op === "+" ? a + b : a - b;
    }
    return a;
  };
  const term = (): number => {
    let a = unary();
    while (peekOp("*") || peekOp("/")) {
      const op = (tk[p++] as { v: string }).v;
      const b = unary();
      if (op === "/" && b === 0) throw new FormulaError("0으로 나눌 수 없습니다.");
      a = op === "*" ? a * b : a / b;
    }
    return a;
  };
  const unary = (): number => {
    if (peekOp("-")) { p++; return -unary(); }
    return primary();
  };
  const primary = (): number => {
    const t = tk[p];
    if (!t) throw new FormulaError("식이 중간에 끝났습니다.");
    if (++depth > 50) throw new FormulaError("괄호가 너무 깊습니다.");
    try {
      if (t.t === "num") { p++; return t.v; }
      if (t.t === "var") { p++; return supply; }
      if (t.t === "fn") {
        p++;
        if (!peekOp("(")) throw new FormulaError(`${t.v} 뒤에는 괄호가 와야 합니다. (예: ${t.v}(공급가 * 10%))`);
        p++;
        const v = expr();
        need(")");
        return FUNCS[t.v](v);
      }
      if (t.t === "op" && t.v === "(") {
        p++;
        const v = expr();
        need(")");
        return v;
      }
      throw new FormulaError(`「${t.v}」 가 올 자리가 아닙니다.`);
    } finally {
      depth--;
    }
  };
  const v = expr();
  if (p < tk.length) {
    const t = tk[p];
    throw new FormulaError(t.t === "op" && t.v === ")" ? "여는 괄호 ( 가 빠졌습니다." : "식 사이에 + - * / 가 빠진 곳이 있습니다.");
  }
  if (!Number.isFinite(v)) throw new FormulaError("계산 결과가 숫자가 아닙니다.");
  return v;
}

/**
 * 식 검사. 문제가 있으면 안내 문구, 없으면 "".
 * mode 가 「세액을 빼기」면 빼는 세액이 공급가보다 커서 지급 금액이 0보다 작아지는 식도 거른다 (예: 「공급가*2」).
 */
export function checkFormula(src: string, mode?: TaxMode): string {
  if (src.length > FORMULA_MAX) return `계산식이 너무 깁니다. ${FORMULA_MAX}자 안으로 적어 주세요.`;
  try {
    for (const n of [0, 1, 9, 12_345, 1_000_000, 987_654_321]) {
      const v = evaluate(src, n);
      if (v < 0) return `공급가 ${n.toLocaleString("ko-KR")}원일 때 계산 결과가 0보다 작게 나옵니다. 식을 확인해 주세요.`;
      if (Math.abs(v) > MAX_BIG) return "계산 결과가 너무 큽니다. 식을 확인해 주세요.";
      if (mode === "sub" && Math.round(tidy(v)) > n)
        return `공급가 ${n.toLocaleString("ko-KR")}원일 때 빼는 세액이 공급가보다 커서 지급 금액이 0보다 작게 나옵니다. 식을 확인해 주세요.`;
    }
    return "";
  } catch (e) {
    if (e instanceof FormulaError) return e.message;
    throw e;
  }
}

const KIND: Record<TaxMode, TaxKind> = { add: "vat", sub: "withhold", pay: "withhold", none: "none" };

/** 구분 이름만 있을 때의 기본 규칙 (옛 요청서에 적힌, 목록에서 빠진 구분도 이 규칙으로 계산한다) */
export function defaultRuleFor(name: string | null | undefined): TaxRule {
  const n = (name ?? "").trim();
  const kind = taxKind(n);
  if (kind === "vat") return { name: n, mode: "add", formula: FORMULA_VAT };
  if (kind === "withhold") return { name: n, mode: "pay", formula: FORMULA_BUSINESS };
  if (n.replace(/\s/g, "").startsWith(OTHER_INCOME)) return { name: n, mode: "pay", formula: FORMULA_OTHER };
  return { name: n, mode: "none", formula: "" };
}

export const findRule = (rules: readonly TaxRule[], tax: string | null | undefined): TaxRule =>
  rules.find((r) => r.name === (tax ?? "").trim()) ?? rules.find((r) => r.was?.includes((tax ?? "").trim())) ?? defaultRuleFor(tax);

/**
 * 규칙대로 세액과 지급액을 낸다. kind 는 화면 문구용(vat = 더하기, withhold = 빼기).
 * 「지급 금액을 식으로」는 식이 지급액이고 세액 = 공급가 - 지급액. 원 미만은 반올림한다(식에 버림·절사를 쓰면 그대로).
 * 공급가가 음수(환불·차감)면 절댓값으로 계산한 뒤 부호를 붙인다 (예전엔 세금이 0이 됐다).
 * 저장된 식을 읽을 수 없으면(저장 때 검사하므로 드물다) 계산 없음으로 계산하되 broken 을 붙이고 서버 기록에 남긴다.
 * broken 이면 페이먼트 저장은 payAmountProblem 이 막는다(조용히 세금 0원으로 저장되지 않게).
 */
export function ruleCalc(rule: TaxRule, supply: number): { kind: TaxKind; amount: number; pay: number; broken?: true } {
  const whole = Math.trunc(supply) || 0;
  if (rule.mode === "none") return { kind: "none", amount: 0, pay: whole };
  const sign = whole < 0 ? -1 : 1;
  let raw: number;
  try {
    raw = Math.round(tidy(evaluate(rule.formula, Math.abs(whole))));
  } catch (e) {
    raw = NaN;
    console.error(`[세금 계산] 「${rule.name}」 식을 읽지 못해 세금 없이 계산함: ${rule.formula} (${e instanceof Error ? e.message : String(e)})`);
  }
  if (!Number.isFinite(raw)) return { kind: "none", amount: 0, pay: whole, broken: true };
  const amount = sign * raw;
  if (rule.mode === "pay") return { kind: "withhold", amount: whole - amount, pay: amount };
  return { kind: KIND[rule.mode], amount, pay: rule.mode === "add" ? whole + amount : whole - amount };
}

/**
 * 저장 전 서버 확인: 공급가와 세액으로 지급 금액이 맞게 나오는가 (화면 계산과 같은 규칙. 2026-12-17 결정: 어긋나면 저장하지 않는다).
 * 세액은 손으로 고칠 수 있지만, 고쳐도 「공급가 ± 세액 = 지급 금액」은 맞아야 한다. 세금 식을 읽을 수 없으면 계산하지 않고 막는다.
 * 문제가 있으면 안내 문구, 없으면 "".
 */
export function payAmountProblem(rule: TaxRule, supply: number, amount: number, pay: number): string {
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  const r = ruleCalc(rule, supply);
  if (r.broken) return `세금 구분 「${rule.name}」의 계산식을 읽을 수 없어 저장하지 않았습니다. 관리팀에 시스템 설정의 계산식 확인을 요청해 주세요.`;
  if (r.kind === "none") return pay === supply ? "" : `세금 구분 「${rule.name}」은 세액이 없어 지급 금액이 공급가(${won(supply)})와 같아야 합니다. 지금 지급 금액은 ${won(pay)}입니다.`;
  const want = r.kind === "vat" ? supply + amount : supply - amount;
  return pay === want ? "" : `공급가 ${won(supply)} ${r.kind === "vat" ? "+" : "−"} 세액 ${won(amount)} = ${won(want)}인데 지급 금액이 ${won(pay)}입니다. 금액을 맞춰 주세요.`;
}

export const taxCalcBy = (rules: readonly TaxRule[], tax: string | null | undefined, supply: number) => ruleCalc(findRule(rules, tax), supply);

/**
 * 세금 구분 목록 검사. 문제가 있으면 안내 문구, 없으면 "".
 * strict=false 는 저장된 값을 읽을 때: 예전에 저장한 식이 새로 더한 검사(빼기 식 상한)에 걸려도 기본 식으로 바꿔치지 않는다.
 */
export function checkTaxRules(list: TaxRule[], strict = true): string {
  if (!list.length) return "세금 구분을 하나 이상 두어 주세요.";
  if (list.length > 20) return "세금 구분은 20개까지 둘 수 있습니다.";
  const seen = new Set<string>();
  for (const r of list) {
    if (!r.name) return "이름이 비어 있는 세금 구분이 있습니다.";
    // QUOTATION_PAYMENT.tax 칸이 45자
    if (r.name.length > 45) return `세금 구분 「${r.name}」${josa(String(r.name), "이가")} 너무 깁니다. 45자 안으로 적어 주세요.`;
    if (seen.has(r.name)) return `세금 구분 「${r.name}」${josa(String(r.name), "이가")} 두 번 들어 있습니다.`;
    seen.add(r.name);
    if (!(r.mode in TAX_MODE_LABEL)) return `세금 구분 「${r.name}」의 계산 방식을 다시 골라 주세요.`;
    if (r.mode !== "none") {
      if (!r.formula.trim()) return `세금 구분 「${r.name}」의 계산식을 적어 주세요. 계산하지 않으려면 방식을 「계산 없음」으로 골라 주세요.`;
      const bad = checkFormula(r.formula, strict ? r.mode : undefined);
      if (bad) return `세금 구분 「${r.name}」의 계산식: ${bad}`;
    }
  }
  return "";
}

/** 화면·DB에서 온 값을 규칙 목록으로 (모양이 틀리면 null) */
export function rulesOf(v: unknown): TaxRule[] | null {
  if (!Array.isArray(v)) return null;
  const out: TaxRule[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") return null;
    const o = x as Record<string, unknown>;
    const name = String(o.name ?? "").trim();
    const mode = String(o.mode ?? "") as TaxMode;
    if (!(mode in TAX_MODE_LABEL)) return null;
    const was = Array.isArray(o.was) ? o.was.map((w) => String(w ?? "").trim().slice(0, 45)).filter(Boolean) : [];
    out.push({ name, mode, formula: mode === "none" ? "" : String(o.formula ?? "").trim(), ...(was.length ? { was } : {}) });
  }
  // 예전 이름은 지금 쓰는 이름과 겹치지 않고, 한 구분에만 붙는다 (구분마다 10개까지)
  const taken = new Set(out.map((r) => r.name));
  for (const r of out) {
    if (!r.was) continue;
    const keep = [...new Set(r.was)].filter((w) => !taken.has(w)).slice(-10);
    keep.forEach((w) => taken.add(w));
    if (keep.length) r.was = keep;
    else delete r.was;
  }
  return out;
}
