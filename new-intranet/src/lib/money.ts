/**
 * 금액 글자를 읽는 규칙은 여기 한 곳에만 둔다. 화면(입력 칸)과 서버(저장)가 같은 함수를 쓴다.
 *
 *   적을 수 있는 것: 숫자와 쉼표. 마이너스를 받는 칸만 맨 앞에 - 하나.
 *   받지 않는 것: 소수점, 글자. 조용히 지우지 않고 적은 그대로 두어 저장 때 알려 준다.
 *     (지우면 "1000000.50"이 100,000,050이 되고 "500만원"이 500이 된다)
 */

const PLAIN = /^[0-9,]*$/;
const SIGNED = /^-?[0-9,]*$/;

/** 금액으로 읽을 수 있는 글자인가 (빈 칸 포함) */
export const isAmountText = (s: string, neg = false) => (neg ? SIGNED : PLAIN).test(s.trim());

/** 입력 칸에 붙이는 속성: 금액이 아니면 브라우저가 저장을 막고 안내한다. 마이너스를 받는 칸은 글자판에 - 가 있어야 한다 */
export const amountInput = (neg = false) => ({
  pattern: neg ? "\\s*-?[0-9,]*\\s*" : "\\s*[0-9,]*\\s*",
  title: neg ? "숫자만 적어 주세요. 소수점이나 글자는 쓸 수 없습니다. (할인·취소·환불은 앞에 - 를 붙입니다)" : "숫자만 적어 주세요. 소수점이나 글자는 쓸 수 없습니다.",
  inputMode: neg ? ("text" as const) : ("numeric" as const),
});

/** 적는 중인 글자를 숫자로. 빈 칸과 "-"는 0, 금액으로 읽을 수 없으면 NaN */
export function typedAmount(s: string, neg = false): number {
  const t = s.trim();
  if (!isAmountText(t, neg)) return NaN;
  const d = t.replace(/[^0-9]/g, "");
  if (!d) return 0;
  return (t.startsWith("-") ? -1 : 1) * Number(d);
}

export const fmtAmount = (n: number | null | undefined) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString("ko-KR") : "");

/** 적는 대로 쉼표를 다시 넣는다. 금액으로 읽을 수 없는 글자는 적은 그대로 둔다(저장은 막힌다) */
export function tidyAmount(raw: string, neg = false): string {
  const t = raw.trim();
  if (!isAmountText(t, neg)) return raw;
  const minus = neg && t.startsWith("-") ? "-" : "";
  const d = t.replace(/[^0-9]/g, "").slice(0, 15);
  return d ? minus + Number(d).toLocaleString("ko-KR") : minus;
}

/** 저장할 때: 쉼표·공백과 끝의 '원'만 떼고 읽는다. 빈 칸은 null, 금액이 아니면 NaN */
export function readAmount(raw: unknown): number | null {
  const s = String(raw ?? "").replace(/[,\s]/g, "").replace(/원$/, "");
  if (!s) return null;
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

/**
 * DB에 저장된 값(옛 자료는 글자 칸에 쉼표와 함께 들어 있다)을 숫자로. 읽을 수 없으면 0.
 * 쉼표·띄어쓰기를 뗀 뒤 처음 나오는 숫자 덩어리만 읽는다 (점검 B-13: 예전엔 숫자를 모두 이어 붙여
 * 「22,629,017(카결 28,999,000)」이 2262901728999000이 됐다). 「1,000원」「₩1,000」도 1000.
 */
export function toInt(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : 0;
  const hit = /-?\d+/.exec(String(v ?? "").replace(/[,\s]/g, ""));
  if (!hit) return 0;
  const n = parseInt(hit[0], 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 계산서 금액 칸: 맨 앞 숫자와 뒤에 붙은 메모를 나눈다. 예) 22,629,017(카결 28,999,000)
 * 메모는 괄호로 시작해야 한다. "500만원"처럼 숫자 뒤에 바로 글자가 오면 금액이 잘못 읽히므로 null.
 */
export function splitInvoiceAmount(v: string): { amount: string; memo: string } | null {
  const hit = /^\s*(-?[\d,]*\d[\d,]*)\s*(.*)$/.exec(v);
  if (!hit) return null;
  const memo = hit[2].trim();
  if (memo && !/^[(（]/.test(memo)) return null;
  return { amount: hit[1], memo };
}

/** 저장된 계산서 금액 칸의 맨 앞 숫자 (뒤에 붙은 메모는 뺀다). 옛 자료도 읽어야 하므로 메모 꼴은 따지지 않는다 */
export function leadingAmount(v: string): number {
  const hit = /^\s*(-?[\d,]+)/.exec(v);
  if (!hit) return 0;
  const n = parseInt(hit[1].replace(/,/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
}
