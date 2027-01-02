/**
 * 금액 글자를 읽는 규칙. 화면(입력 칸)과 서버(저장)가 이 파일의 같은 함수를 쓴다.
 * 저장된 금액 읽기는 storedAmount 하나다: toInt(숫자)·won(화면 글자)이 쓰고, DB에서 정렬·합계할 때 쓰는 SQL 짝 sqlMoney 도 이 파일에 함께 둔다.
 *
 *   적을 수 있는 것: 숫자와 쉼표. 마이너스를 받는 칸만 맨 앞에 - 하나.
 *   받지 않는 것: 소수점, 글자. 조용히 지우지 않고 적은 그대로 두어 저장 때 알려 준다.
 *     (지우면 "1000000.50"이 100,000,050이 되고 "500만원"이 500이 된다)
 *   전각 글자(한글 입력기가 전각 상태일 때 나오는 「１,０００」「－」「，」)는 읽기 전에 반각으로 바꾼다(halfWidth).
 *     금액을 읽는 함수는 모두 이 바꾸기를 거친다: 화면(isAmountText·typedAmount·tidyAmount·editAmount)과 서버(readAmount).
 */

import { EDGE_SPACE } from "./roles";

/** 저장된 금액에서 떼는 글자(쉼표·빈칸)의 SQL 정규식 모음. SQL 글자 안에 들어가므로 역슬래시를 두 겹으로 */
const MONEY_STRIP_SQL = `[,${EDGE_SPACE}]`.replace(/\\/g, "\\\\");

const PLAIN = /^[0-9,]*$/;
const SIGNED = /^-?[0-9,]*$/;

/**
 * 전각 글자를 반각으로. 「１２３」→「123」, 「－」→「-」, 「，」→「,」, 전각 띄어쓰기 → 띄어쓰기.
 * 글자 수가 바뀌지 않게 한 글자씩 바꾼다(editAmount 의 커서 자리가 어긋나지 않게).
 */
export const halfWidth = (s: string) =>
  s.replace(/[\uFF01-\uFF5E\u3000]/g, (c) => (c === "\u3000" ? " " : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));

/** 금액으로 읽을 수 있는 글자인가 (빈 칸 포함) */
export const isAmountText = (s: string, neg = false) => (neg ? SIGNED : PLAIN).test(halfWidth(s).trim());

/** 입력 칸에 붙이는 속성: 금액이 아니면 브라우저가 저장을 막고 안내한다. 마이너스를 받는 칸은 글자판에 - 가 있어야 한다 */
export const amountInput = (neg = false) => ({
  pattern: neg ? "\\s*-?[0-9,]*\\s*" : "\\s*[0-9,]*\\s*",
  title: neg ? "숫자만 입력해 주세요. 소수점이나 글자는 사용할 수 없습니다. (할인·취소·환불은 앞에 - 를 붙입니다)" : "숫자만 입력해 주세요. 소수점이나 글자는 사용할 수 없습니다.",
  inputMode: neg ? ("text" as const) : ("numeric" as const),
});

/** 적는 중인 글자를 숫자로. 빈 칸과 "-"는 0, 금액으로 읽을 수 없으면 NaN */
export function typedAmount(s: string, neg = false): number {
  const t = halfWidth(s).trim();
  if (!isAmountText(t, neg)) return NaN;
  const d = t.replace(/[^0-9]/g, "");
  if (!d) return 0;
  return (t.startsWith("-") ? -1 : 1) * Number(d);
}

/** 계산된 금액을 쉼표 넣어 보인다. 빈 값·읽을 수 없는 값은 0 */
export const fmtAmount = (n: number | null | undefined) => (Number(n) || 0).toLocaleString("ko-KR");

/** 건수를 화면에 쓰는 글자: 1234 → 「1,234건」. 화면 파일은 toLocaleString 을 직접 부르지 않는다(tests/colors-1229.test.ts) */
export const cases = (n: number | string) => `${count(n)}건`;
/** 「건」을 붙이지 않는 개수(칸 이름에 이미 건수라고 적힌 표) */
export const count = (n: number | string) => Number(n).toLocaleString("ko-KR");

/**
 * 저장된 금액(숫자 칸이나 옛 글자 칸)을 화면에 보인다. 소수점 뒤는 버린다: 옛 자료 "1000.50"이 100,050으로 보이지 않게.
 * 읽을 수 없으면 빈 글자.
 */
export const won = (v: number | string | null | undefined) => {
  const n = storedAmount(v);
  return n === null ? "" : n.toLocaleString("ko-KR");
};

/** 차이 금액: −12,210,000 · +70,000,000 · 0 (마이너스는 모든 화면에서 같은 글자 −) */
export function signedAmount(n: number): string {
  if (!n) return "0";
  return (n < 0 ? "−" : "+") + Math.abs(n).toLocaleString("ko-KR");
}

/**
 * 적는 대로 쉼표를 다시 넣는다. 금액으로 읽을 수 없는 글자는 적은 그대로 둔다(저장은 막힌다).
 * 자릿수는 자르지 않는다: 예전엔 앞 15자리만 남겨, 앞에 0이 붙은 금액(0000000000123456)을 붙여넣으면 12,345가 됐다. 너무 큰 금액은 저장할 때 알린다(form.intOf).
 */
export function tidyAmount(raw: string, neg = false): string {
  const t = halfWidth(raw).trim();
  if (!isAmountText(t, neg)) return raw;
  const minus = neg && t.startsWith("-") ? "-" : "";
  const d = t.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "");
  return minus + d.replace(/\B(?=(\d{3})+$)/g, ",");
}

/**
 * 금액 칸에 한 글자 적거나 지운 뒤의 값과 커서 자리. 화면의 금액 칸은 모두 이것 하나로 쉼표를 다시 넣는다(components/AmountInput).
 *   prev: 바꾸기 전 칸 값, raw·pos: 브라우저가 바꾼 칸 값과 커서 자리.
 *   - 쉼표를 다시 넣어도 커서는 적던 숫자 바로 뒤에 남는다(예전엔 쉼표가 늘거나 줄면 커서가 맨 끝으로 튀었다: 「1,000」 가운데에 5 → 「15,000」 끝)
 *   - 쉼표 하나만 지웠으면 그 옆 숫자를 지운다: 지우기(Backspace)는 앞 숫자, Delete 는 뒤 숫자(예전엔 쉼표가 다시 생겨 아무 일도 안 일어났다).
 *     forward: Delete 키로 지웠는가(브라우저의 inputType 이 deleteContentForward)
 *   - 금액으로 읽을 수 없는 글자는 적은 그대로, 커서도 그대로
 */
export function editAmount(prev: string, raw: string, pos: number, neg = false, forward = false): { value: string; caret: number } {
  // 전각으로 적은 글자도 반각으로 바꾼 뒤 견준다(한 글자씩 바꾸므로 커서 자리는 그대로)
  raw = halfWidth(raw);
  prev = halfWidth(prev);
  const keep = (ch: string) => /[0-9-]/.test(ch);
  const bare = (s: string) => s.replace(/,/g, "");
  if (raw.length === prev.length - 1 && bare(raw) === bare(prev) && prev[pos] === ",") {
    // 쉼표만 지웠다: 그 옆 숫자를 지운다
    if (forward) raw = raw.slice(0, pos) + raw.slice(pos + 1);
    else if (pos > 0) {
      raw = raw.slice(0, pos - 1) + raw.slice(pos);
      pos -= 1;
    }
  }
  const value = tidyAmount(raw, neg);
  if (value === raw) return { value, caret: pos };
  let want = [...raw.slice(0, pos)].filter(keep).length;
  let caret = 0;
  while (caret < value.length && want > 0) {
    if (keep(value[caret])) want--;
    caret++;
  }
  return { value, caret };
}

/** 저장할 때: 쉼표·공백과 끝의 '원'만 떼고 읽는다. 빈 칸은 null, 금액이 아니면 NaN */
export function readAmount(raw: unknown): number | null {
  const s = halfWidth(String(raw ?? "")).replace(/[,\s]/g, "").replace(/원$/, "");
  if (!s) return null;
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

/**
 * DB에 저장된 값(옛 자료는 글자 칸에 쉼표와 함께 들어 있다)을 숫자로. 읽을 수 없으면 0.
 * 쉼표·띄어쓰기를 뗀 뒤 처음 나오는 숫자 덩어리만 읽는다 (예전엔 숫자를 모두 이어 붙여
 * 「22,629,017(카결 28,999,000)」이 2262901728999000이 됐다). 「1,000원」「₩1,000」도 1000.
 */
export const toInt = (v: unknown): number => storedAmount(v) ?? 0;

/** 검색의 「금액」 칸 → SQL 조건. 적지 않았으면 null, 금액으로 읽을 수 없으면 한 건도 나오지 않는 조건 (P.NO 칸과 같게) */
export function amountIs(moneySql: string, raw: string | undefined): { sql: string; params: number[] } | null {
  const n = readAmount(raw);
  if (n === null) return null;
  return Number.isSafeInteger(n) ? { sql: `${moneySql} = ?`, params: [n] } : { sql: "1=0", params: [] };
}

/**
 * 저장된 금액 읽기 (toInt·won·sqlMoney 의 공통 규칙). 읽을 수 없으면 null.
 * 저장된 값은 늘 이 함수(서버)로 읽어 숫자로 넘긴다. 입력 칸용 읽기(typedAmount)는 「원」「₩」·뒤 메모가 붙은 옛 글자를 못 읽는다.
 */
export function storedAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : null;
  const hit = /-?\d+/.exec(String(v ?? "").replace(/[,\s]/g, ""));
  if (!hit) return null;
  const n = parseInt(hit[0], 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * storedAmount 의 SQL 짝: "1,650,000" 같은 글자 금액을 숫자로. 처음 나오는 숫자 덩어리만 읽는다 (읽을 수 없으면 NULL).
 * 떼는 글자는 storedAmount 의 [,\s] 와 같은 모음이다(쉼표와 JS \s = roles.EDGE_SPACE: 탭·줄바꿈·전각 빈칸 포함).
 * 예전엔 쉼표와 보통 빈칸만 떼어 「1\t000」이 화면에선 1,000, 목록 합계·정렬에선 1로 읽혔다. 같은 답인지는 tests/money-sql.test.ts 가 로컬 DB로 본다.
 */
export const sqlMoney = (col: string) => `CAST(REGEXP_SUBSTR(REGEXP_REPLACE(COALESCE(${col}, ''), '${MONEY_STRIP_SQL}', ''), '-?[0-9]+') AS SIGNED)`;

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

/* ───── 금액 상한 — 저장 칸의 크기에서 정한다(한 곳에서만 바꾼다) ───── */
/** 사전견적 금액: fone_project.project_quotation decimal(10,0) */
export const MAX_QUOTATION = 9_999_999_999;
/** 실행가 한 줄(단가·실행가·단가×수량×일수): QUOTATION_LINE decimal(15,0) 안에서 한 줄 100억 미만으로 받는다 */
export const MAX_LINE = 9_999_999_999;
/** 회계 원장 한 칸: app_ledger bigint 안에서 1조 미만으로 받는다 */
export const MAX_LEDGER = 999_999_999_999;
/** 계산서 금액 한 줄과 합계: fone_project.invoice_price int */
export const MAX_INVOICE = 2_147_483_647;
/** 법인카드 사용 금액 한 줄: CARD_USED.used_money int */
export const MAX_CARD = 2_147_483_647;
/** 그 밖의 금액(지급 금액·공급가·세액·계산식 결과): bigint 이고, 화면 숫자 계산이 정확한 범위(약 9천조) 안 */
export const MAX_BIG = 999_999_999_999_999;

/** 합계 줄의 이름: 10억을 넘는 금액이 있으면 글자를 줄여 칸 안 한 줄에 들게 한다(globals.css tr.total.huge). 합계 줄은 모두 이것을 쓴다 */
export const hugeTotal = (...n: number[]) => (n.some((x) => Math.abs(x) >= 1e9) ? "huge" : "");
