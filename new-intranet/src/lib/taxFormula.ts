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
import { josa } from "./josa";
import { MAX_BIG } from "./money";
import { logError } from "./log";

export type TaxMode = "add" | "sub" | "pay" | "none";
/** 화면 문구용 종류: vat = 세액을 더함, withhold = 세액을 뺌 */
export type TaxKind = "vat" | "withhold" | "none";
/**
 * 세금 구분 하나.
 *  - id: 바뀌지 않는 번호. 이름을 바꿔도 같은 구분임을 서버가 이 번호로 안다(화면이 보낸 「예전 이름」을 믿지 않는다).
 *  - was: 이 구분이 예전에 쓰던 이름들. 페이먼트(옛 표)에는 이름 글자가 적혀 있어, 그 이름으로 저장된 페이먼트도 이 구분의 식으로 계산한다.
 *    서버가 id 로 이름이 바뀐 것을 보고 채운다(mergeTaxRules).
 *  - off: 목록에서 지운 구분. 고를 수 없지만, 그 이름으로 저장된 페이먼트는 지우기 전 식으로 계산한다.
 */
export type TaxRule = { id?: string; name: string; mode: TaxMode; formula: string; was?: string[]; off?: true };

/** 세금 구분 빈 값은 「없음」으로 읽는다 (옛 자료에 빈칸으로 저장된 건). 빈 값을 읽는 곳은 모두 이 함수를 쓴다 */
export const TAX_NONE = "없음";
export const taxNameOf = (v: string | null | undefined) => (v ?? "").trim() || TAX_NONE;

export const TAX_MODE_LABEL: Record<TaxMode, string> = { add: "세액 가산", sub: "세액 차감", pay: "지급 금액 계산식", none: "계산 없음" };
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
    if (c === ",") throw new FormulaError("숫자에 쉼표를 사용하지 말아 주세요. (예: 1000000)");
    if (c === "%") throw new FormulaError("% 는 숫자 바로 뒤에만 사용할 수 있습니다. (예: 공급가 * 10%)");
    throw new FormulaError(`「${s.slice(i, i + 6)}」 부분을 읽을 수 없습니다. 공급가·숫자·+ - * /·괄호·반올림·올림·버림·절사10 만 사용할 수 있습니다.`);
  }
  return out;
}

/** 식을 계산한다. 읽을 수 없으면 FormulaError */
function evaluate(src: string, supply: number): number {
  const tk = tokens(src);
  if (!tk.length) throw new FormulaError("계산식을 입력해 주세요.");
  let p = 0;
  let depth = 0;
  const peekOp = (v: string) => { const t = tk[p]; return !!t && t.t === "op" && t.v === v; };
  const need = (v: string) => {
    if (!peekOp(v)) throw new FormulaError(v === ")" ? "닫는 괄호 ) 가 누락되었습니다." : `「${v}」 가 있어야 할 자리입니다.`);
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
    throw new FormulaError(t.t === "op" && t.v === ")" ? "여는 괄호 ( 가 누락되었습니다." : "식 사이에 + - * / 가 누락된 곳이 있습니다.");
  }
  if (!Number.isFinite(v)) throw new FormulaError("계산 결과가 숫자가 아닙니다.");
  return v;
}

/**
 * 식 검사. 문제가 있으면 안내 문구, 없으면 "".
 * mode 가 「세액을 빼기」면 빼는 세액이 공급가보다 커서 지급 금액이 0보다 작아지는 식도 거른다 (예: 「공급가*2」).
 */
export function checkFormula(src: string, mode?: TaxMode): string {
  if (src.length > FORMULA_MAX) return `계산식이 너무 깁니다. ${FORMULA_MAX}자 안으로 입력해 주세요.`;
  try {
    for (const n of [0, 1, 9, 12_345, 1_000_000, 987_654_321]) {
      const v = evaluate(src, n);
      if (v < 0) return `공급가 ${n.toLocaleString("ko-KR")}원일 때 계산 결과가 0보다 작게 표시됩니다. 식을 확인해 주세요.`;
      if (Math.abs(v) > MAX_BIG) return "계산 결과가 너무 큽니다. 식을 확인해 주세요.";
      if (mode === "sub" && Math.round(tidy(v)) > n)
        return `공급가 ${n.toLocaleString("ko-KR")}원일 때 차감하는 세액이 공급가보다 커서 지급 금액이 0보다 작게 표시됩니다. 식을 확인해 주세요.`;
    }
    return "";
  } catch (e) {
    if (e instanceof FormulaError) return e.message;
    throw e;
  }
}

const KIND: Record<TaxMode, TaxKind> = { add: "vat", sub: "withhold", pay: "withhold", none: "none" };

/**
 * 처음 설치했을 때의 세금 구분 (옛 인트라넷에 박혀 있던 이름과 계산).
 * 설정에 없는 이름으로 저장된 옛 페이먼트도 이 표에 같은 이름이 있으면 이 식으로 계산한다. 이름 글자로 종류를 짐작하지 않는다.
 */
export const DEFAULT_TAX_RULES: TaxRule[] = [
  { id: "none", name: TAX_NONE, mode: "none", formula: "" },
  { id: "vat", name: "부가세", mode: "add", formula: FORMULA_VAT },
  { id: "withhold", name: "원천징수세액(당사자)", mode: "pay", formula: FORMULA_BUSINESS },
  { id: "client", name: "원천징수세액(Client)", mode: "none", formula: "" },
  { id: "helper", name: "도우미 세액징수", mode: "none", formula: "" },
  { id: "other", name: OTHER_INCOME, mode: "pay", formula: FORMULA_OTHER },
];

/**
 * 페이먼트에 적힌 세금 구분 이름 → 계산 규칙. 지금 이름(지운 구분 포함) → 예전 이름 → 처음 설치 때 이름 순으로 찾고,
 * 어디에도 없으면 계산 없음으로 본다.
 * 처음 설치 때 이름으로 찾았으면 그 구분의 번호(id)로 지금 설정을 다시 찾는다: 관리팀이 그 구분의 이름·식을 바꿨으면 바꾼 식으로 계산한다
 * (예전엔 처음 설치 때 식을 그대로 써서, 설정에서 고친 세율과 다른 금액이 나올 수 있었다).
 */
export function findRule(rules: readonly TaxRule[], tax: string | null | undefined): TaxRule {
  const name = taxNameOf(tax);
  const first = DEFAULT_TAX_RULES.find((r) => r.name === name);
  return (
    rules.find((r) => r.name === name) ??
    rules.find((r) => r.was?.includes(name)) ??
    (first && rules.find((r) => r.id === first.id)) ??
    first ?? { name, mode: "none", formula: "" }
  );
}

/**
 * 규칙대로 세액과 지급액을 낸다. kind 는 화면 문구용(vat = 더하기, withhold = 빼기).
 * 「지급 금액을 식으로」는 식이 지급액이고 세액 = 공급가 - 지급액. 원 미만은 반올림한다(식에 버림·절사를 쓰면 그대로).
 * 공급가가 음수(환불·차감)면 절댓값으로 계산한 뒤 부호를 붙인다 (예전엔 세금이 0이 됐다).
 * 저장된 식을 읽을 수 없으면(저장 때 검사하므로 드물다) 계산 없음으로 계산하되 broken 을 붙이고 서버 기록에 남긴다.
 * broken 이면 페이먼트 저장은 payAmountProblem 이 막는다(조용히 세금 0원으로 저장되지 않게).
 */
/**
 * 세 금액의 관계는 이 두 함수 한 곳에서만 정한다 (화면 입력 부품·서버 저장 확인·인쇄가 모두 쓴다).
 * vat = 공급가 + 세액, withhold = 공급가 − 세액, none = 공급가 그대로.
 */
export const payOf = (kind: TaxKind, supply: number, amount: number) => (kind === "vat" ? supply + amount : kind === "withhold" ? supply - amount : supply);
/** 세액을 따로 저장하지 않은 옛 요청서: 공급가와 지급 금액에서 세액을 거꾸로 낸다 */
export const taxAmountOf = (kind: TaxKind, supply: number, pay: number) => (kind === "vat" ? pay - supply : kind === "withhold" ? supply - pay : 0);

export function ruleCalc(rule: TaxRule, supply: number): { kind: TaxKind; amount: number; pay: number; broken?: true } {
  const whole = Math.trunc(supply) || 0;
  if (rule.mode === "none") return { kind: "none", amount: 0, pay: whole };
  const sign = whole < 0 ? -1 : 1;
  let raw: number;
  try {
    raw = Math.round(tidy(evaluate(rule.formula, Math.abs(whole))));
  } catch (e) {
    raw = NaN;
    logError("세금 계산", `「${rule.name}」 식을 읽지 못해 세금 없이 계산함: ${rule.formula}`, e);
  }
  if (!Number.isFinite(raw)) return { kind: "none", amount: 0, pay: whole, broken: true };
  const amount = sign * raw;
  if (rule.mode === "pay") return { kind: "withhold", amount: whole - amount, pay: amount };
  return { kind: KIND[rule.mode], amount, pay: payOf(KIND[rule.mode], whole, amount) };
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
  // 세액이 없는 구분은 세액도 0이어야 한다. 예전엔 지급 금액만 봐서 세액 칸에 숫자가 남은 채 저장되면 인쇄본·확정 금액에 그 세액이 찍혔다
  if (r.kind === "none") {
    if (amount !== 0) return `세금 구분 「${rule.name}」${josa(rule.name, "은는")} 세액이 없어 세액은 0원이어야 합니다. 지금 세액은 ${won(amount)}입니다.`;
    return pay === supply ? "" : `세금 구분 「${rule.name}」${josa(rule.name, "은는")} 세액이 없어 지급 금액이 공급가(${won(supply)})와 같아야 합니다. 지금 지급 금액은 ${won(pay)}입니다.`;
  }
  const want = payOf(r.kind, supply, amount);
  return pay === want ? "" : `공급가 ${won(supply)} ${r.kind === "vat" ? "+" : "−"} 세액 ${won(amount)} = ${won(want)}인데 지급 금액이 ${won(pay)}입니다. 금액을 맞춰 주세요.`;
}

export const taxCalcBy = (rules: readonly TaxRule[], tax: string | null | undefined, supply: number) => ruleCalc(findRule(rules, tax), supply);

/**
 * 세금 구분 목록 검사. 문제가 있으면 안내 문구, 없으면 "".
 * strict=false 는 저장된 값을 읽을 때: 예전에 저장한 식이 새로 더한 검사(빼기 식 상한)에 걸려도 기본 식으로 바꿔치지 않는다.
 */
export function checkTaxRules(list: TaxRule[], strict = true): string {
  const active = list.filter((r) => !r.off);
  if (!active.length) return "세금 구분을 하나 이상 등록해 주세요.";
  if (active.length > 20) return "세금 구분은 20개까지 등록할 수 있습니다.";
  if (list.length > 60) return "삭제한 세금 구분이 너무 많이 쌓였습니다. 시스템 담당에게 정리를 요청해 주세요.";
  const seen = new Set<string>();
  for (const r of list) {
    if (!r.name) return "이름이 비어 있는 세금 구분이 있습니다.";
    // QUOTATION_PAYMENT.tax 칸이 45자
    if (r.name.length > 45) return `세금 구분 「${r.name}」${josa(String(r.name), "이가")} 너무 깁니다. 45자 안으로 입력해 주세요.`;
    if (seen.has(r.name)) return `세금 구분 「${r.name}」${josa(String(r.name), "이가")} 중복되어 있습니다.`;
    seen.add(r.name);
    if (!(r.mode in TAX_MODE_LABEL)) return `세금 구분 「${r.name}」의 계산 방식을 다시 선택해 주세요.`;
    if (r.mode !== "none") {
      if (!r.formula.trim()) return `세금 구분 「${r.name}」의 계산식을 입력해 주세요. 계산하지 않으려면 방식을 「계산 없음」으로 선택해 주세요.`;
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
    // 번호가 없는 예전 저장 값은 그때 이름으로 번호를 정한다 (한 번 저장하면 그 번호가 굳는다)
    const id = String(o.id ?? "").trim().slice(0, 40) || `n:${name}`;
    out.push({ id, name, mode, formula: mode === "none" ? "" : String(o.formula ?? "").trim(), ...(was.length ? { was } : {}), ...(o.off === true ? { off: true as const } : {}) });
  }
  // 예전 이름은 지금 쓰는 이름과 겹치지 않고, 한 구분에만 붙는다. 개수는 자르지 않는다:
  // 예전엔 구분마다 10개까지만 남겨, 이름을 여러 번 바꾸면 가장 오래된 이름으로 저장된 페이먼트가 다른 식(처음 설치 때 식·계산 없음)으로 계산됐다
  const taken = new Set(out.map((r) => r.name));
  for (const r of out) {
    if (!r.was) continue;
    const keep = [...new Set(r.was)].filter((w) => !taken.has(w));
    keep.forEach((w) => taken.add(w));
    if (keep.length) r.was = keep;
    else delete r.was;
  }
  return out;
}

/** 화면에서 받은 세금 구분 한 줄: id 는 고친 구분이면 원래 번호, 새로 더한 구분이면 빈 값 */
export type TaxRuleInput = { id: string; name: string; mode: TaxMode; formula: string };

/** 화면이 보낸 목록 읽기 (모양이 틀리면 null). 「예전 이름」·지운 표시는 받지 않는다: 서버가 mergeTaxRules 에서 정한다 */
export function taxInputsOf(v: unknown): TaxRuleInput[] | null {
  if (!Array.isArray(v)) return null;
  const out: TaxRuleInput[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") return null;
    const o = x as Record<string, unknown>;
    const mode = String(o.mode ?? "") as TaxMode;
    if (!(mode in TAX_MODE_LABEL)) return null;
    out.push({ id: String(o.id ?? "").trim().slice(0, 40), name: String(o.name ?? "").trim(), mode, formula: mode === "none" ? "" : String(o.formula ?? "").trim() });
  }
  return out;
}

/** 이름·방식·식이 같은가(번호는 보지 않는다) */
const sameTaxRule = (a: Omit<TaxRule, "id">, b: Omit<TaxRule, "id">) =>
  a.name.trim() === b.name.trim() && a.mode === b.mode && (a.mode === "none" || a.formula.trim() === b.formula.trim());
/** 저장되는 모습이 같은 목록인가. 아직 번호를 받지 않은 새 구분은 내용이 같으면 같다(mergeTaxRules 가 번호를 이어 준다) */
export const sameTaxRules = (a: readonly TaxRule[], b: readonly TaxRule[]) =>
  a.length === b.length && a.every((x, i) => sameTaxRule(x, b[i]) && (!x.id || !b[i].id || x.id === b[i].id));

/**
 * 지금 목록(cur)과 화면에서 고친 목록(next)을 합친다.
 *  - 같은 번호의 구분은 이어진다. 이름이 바뀌었으면 옛 이름을 was 에 더한다 (그 이름으로 저장된 페이먼트가 계속 이 식을 쓴다).
 *  - 화면에서 지운 구분은 off 로 남긴다 (그 이름으로 저장된 페이먼트를 지우기 전 식으로 계산한다). 같은 이름을 새로 만들면 새 것이 이긴다.
 *  - 새 구분에는 새 번호를 준다. 다만 이름·방식·식이 같은 구분이 지금 목록에 있으면 그 번호를 이어받는다:
 *    두 사람이 같은 구분을 더하거나 지웠다 똑같이 다시 적은 것은 같은 구분이다(5차 검토 27).
 */
export function mergeTaxRules(cur: readonly TaxRule[], next: readonly TaxRuleInput[]): TaxRule[] {
  const byId = new Map(cur.filter((r) => r.id).map((r) => [r.id as string, r]));
  const used = new Set(cur.map((r) => r.id ?? ""));
  let n = 1;
  const freshId = () => {
    while (used.has(`t${n}`)) n++;
    used.add(`t${n}`);
    return `t${n}`;
  };
  const taken = new Set(next.map((x) => x.id).filter(Boolean));
  const out: TaxRule[] = next.map((x) => {
    const old = x.id ? byId.get(x.id) : cur.find((r) => !r.off && !!r.id && !taken.has(r.id) && sameTaxRule(r, x));
    if (!x.id && old?.id) taken.add(old.id);
    if (!old) return { id: freshId(), name: x.name, mode: x.mode, formula: x.formula };
    const was = [...new Set([...(old.was ?? []), ...(old.name !== x.name ? [old.name] : [])])].filter((w) => w !== x.name);
    return { id: old.id, name: x.name, mode: x.mode, formula: x.formula, ...(was.length ? { was } : {}) };
  });
  const kept = new Set(out.map((r) => r.id));
  const names = new Set(out.map((r) => r.name));
  for (const r of cur) if (!kept.has(r.id) && !names.has(r.name)) out.push({ ...r, off: true });
  // 예전 이름 정리(겹침 빼기)는 rulesOf 와 같은 규칙으로
  return rulesOf(out) ?? out;
}

/**
 * 세금 구분 설정을 바꾸면 이미 저장된 페이먼트의 계산이 달라지는가: 그때만 바꾸기 전 금액을 적어 둔다(freezePayCalcs).
 * 페이먼트에는 세금 구분 「이름 글자」가 적혀 있어 findRule 이 이름으로 규칙을 찾는다. 그래서 번호(id)가 아니라
 * 페이먼트에 적힐 수 있는 모든 이름마다 바꾸기 전·후 findRule 결과(방식·식)를 견준다.
 * (예전엔 번호로만 견줘, 「부가세」를 「부가세(10%)」로 바꾸고 같은 저장에서 새 구분 「부가세」(5%)를 만들면
 *  옛 「부가세」 페이먼트가 5%로 바뀌는데도 「안 바뀜」으로 보고 바꾸기 전 금액을 적지 않았다)
 * used: 페이먼트에 실제로 적힌 세금 구분 이름들(설정 저장이 DB에서 읽어 넘긴다). 없으면 두 목록·처음 표에 나오는 모든 이름을 본다
 * (그 밖의 이름은 앞뒤 모두 「계산 없음」이라 견줄 필요가 없다).
 */
export function taxCalcChanged(cur: readonly TaxRule[], next: readonly TaxRule[], used?: Iterable<string | null>): boolean {
  const names = new Set<string>();
  if (used) for (const u of used) names.add(taxNameOf(u));
  else {
    names.add(TAX_NONE);
    for (const r of [...cur, ...next, ...DEFAULT_TAX_RULES]) {
      names.add(r.name);
      r.was?.forEach((w) => names.add(w));
    }
  }
  const calc = (r: TaxRule) => `${r.mode}|${r.mode === "none" ? "" : r.formula}`;
  return [...names].some((n) => calc(findRule(cur, n)) !== calc(findRule(next, n)));
}
