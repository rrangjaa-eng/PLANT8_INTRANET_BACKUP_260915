/**
 * 프로젝트 계산서 (fone_project.invoice_money · invoice_date · invoice_price) 읽기·쓰기 규칙. DB를 쓰지 않는다.
 * 2026-12-17 근원 정리(G1-07 · G2-01 · G6-04): 계산서를 읽고 쓰는 모든 곳은 이 파일만 쓴다.
 *
 *   원본은 계산서 줄(금액·발행일 JSON 배열)이다. 합계(invoice_price)는 저장할 때 줄에서 계산해 같이 적는다.
 *   계산서가 없으면 세 칸 모두 「없음」 한 모양(NULL · NULL · 0)으로 적는다.
 *     예전 인트라넷은 빈 계산서를 NULL · [""] · ["",""] 로 적어 가져온 자료에는 그 모양이 남아 있다.
 *     읽을 때는 invoiceItems 가, SQL 에서는 invoiceEmptySql 이 그 모양을 모두 「없음」으로 본다(이 두 곳에만 있다).
 *   줄 금액 없이 합계만 남은 옛 자료(예전 인트라넷이 합계만 적은 것)는 읽을 때 「발행일 없는 한 줄」로 본다.
 *     그래서 화면·대조표·두 기준 매출이 모두 같은 줄 목록을 쓰고, 합계만 있다고 가짜 차이가 나지 않는다.
 *   보이고 셈하는 계산서 합계는 늘 줄 금액의 합이다(JS: invoiceTotalOf, SQL: invoiceTotalSql — 두 벌은 시험으로 맞춘다).
 *     저장된 합계 칸(invoice_price)은 줄 금액이 없는 옛 자료에서만 쓴다. 예전 인트라넷이 줄과 다른 합계를 적어도
 *     목록·검색·합계·대조표·두 기준 매출이 모두 같은 숫자를 본다.
 *     옛 표의 값은 바꾸지 않는다(전환 전에는 예전 인트라넷과 같이 쓰는 표라서).
 *   JSON으로 읽을 수 없는 값은 「없음」과 구분해 broken 으로 알린다(관리팀 화면에 원문을 보인다).
 */
import { leadingAmount } from "./money";

export type InvoiceItem = { money: string; date: string };
export type InvoiceSource = { invoice_money: string | null; invoice_date: string | null; invoice_price?: number | string | null };
export type InvoiceRead = {
  items: InvoiceItem[];
  /** 줄 없이 합계만 있어 합계를 한 줄로 본 경우 */
  fromTotal: boolean;
  /** JSON으로 읽을 수 없는 칸이 있다 (원문은 raw) */
  broken: boolean;
  raw: string;
};

/** JSON 배열 글자 → 글자 목록. 빈 값은 [], 읽을 수 없으면 null */
function arr(v: string | null | undefined): string[] | null {
  const s = (v ?? "").trim();
  if (!s) return [];
  try {
    const x = JSON.parse(s);
    return Array.isArray(x) ? x.map((y) => String(y ?? "")) : null;
  } catch {
    return null;
  }
}

/** 프로젝트의 계산서 줄. 금액·발행일이 모두 빈 줄은 없는 것으로 본다 */
export function readInvoices(p: InvoiceSource): InvoiceRead {
  const money = arr(p.invoice_money);
  const dates = arr(p.invoice_date);
  const broken = money === null || dates === null;
  const raw = broken ? [p.invoice_money, p.invoice_date].filter((x) => (x ?? "").trim()).join(" / ") : "";
  // 금액·발행일 가운데 긴 쪽 길이로 읽는다: 발행일만 남은 옛 자료의 날짜를 버리지 않는다(버리면 그대로 저장할 때 지워졌다. K3-11)
  const n = Math.max(money?.length ?? 0, dates?.length ?? 0);
  const items = Array.from({ length: n }, (_, i) => ({ money: (money?.[i] ?? "").trim(), date: (dates?.[i] ?? "").trim() }))
    .filter((i) => i.money || i.date);
  const total = Math.trunc(Number(p.invoice_price ?? 0)) || 0;
  // 줄 금액이 하나도 없으면(빈 값·읽을 수 없는 값 포함) 저장된 합계를 금액으로 본다. invoiceTotalSql 과 같은 규칙.
  // 발행일만 적힌 줄이 있으면 첫 줄에 합계를 넣고 발행일은 그대로 둔다(그대로 저장해도 발행일이 지워지지 않게)
  if (!items.some((i) => i.money) && total) {
    const money = total.toLocaleString("ko-KR");
    return { items: items.length ? items.map((i, k) => (k === 0 ? { ...i, money } : i)) : [{ money, date: "" }], fromTotal: true, broken, raw };
  }
  return { items, fromTotal: false, broken, raw };
}

/** 계산서 줄만 (계산용) */
export const invoiceItems = (p: InvoiceSource): InvoiceItem[] => readInvoices(p).items;

/** 계산서 합계: 줄 금액(맨 앞 숫자)의 합. 줄 금액이 없는 옛 자료는 저장된 합계. 화면·계산은 모두 이것을 쓴다(저장 칸을 직접 읽지 않는다) */
export const invoiceTotalOf = (p: InvoiceSource): number => invoiceItems(p).reduce((s, i) => s + leadingAmount(i.money), 0);

/** 저장할 세 칸. 합계는 줄 금액의 맨 앞 숫자를 더한 것("22,629,017(카결 28,999,000)" → 22,629,017) */
export function invoiceRecord(items: InvoiceItem[]): { invoice_money: string | null; invoice_date: string | null; invoice_price: number } {
  const kept = items.map((i) => ({ money: i.money.trim(), date: i.date.trim() })).filter((i) => i.money || i.date);
  if (!kept.length) return { invoice_money: null, invoice_date: null, invoice_price: 0 };
  return {
    invoice_money: JSON.stringify(kept.map((i) => i.money)),
    invoice_date: JSON.stringify(kept.map((i) => i.date)),
    invoice_price: kept.reduce((s, i) => s + leadingAmount(i.money), 0),
  };
}

/**
 * SQL: 계산서 줄 칸(금액 또는 발행일)이 비었는가 = 공백 아닌 글자가 든 원소가 하나도 없다. JS(readInvoices)의 「빈 줄」 판단과 같은 규칙이다.
 * NULL · '' · [] · [""] · ["",""] · [null] · ["\t"] 모두 빈 것이다. JSON 배열이 아닌 글자(읽을 수 없는 값)는 비지 않은 것으로 본다(원문을 지우지 않게).
 * (예전엔 따옴표·쉼표·빈칸만 지워 보아 [null]·탭만 있는 값을 「있음」으로 봐 JS와 답이 달랐다. K3-11)
 * 자동 가져오기의 「모양만 다른 빈 값」 비교, 계산서 합계(invoiceTotalSql), 회계 원장의 「계산서 있는 프로젝트」가 함께 쓴다.
 */
export const invoiceEmptySql = (col: string) =>
  `(CASE WHEN COALESCE(${col}, '') REGEXP '^[[:space:]]*$' THEN TRUE
     WHEN JSON_VALID(${col}) AND JSON_TYPE(${col}) = 'ARRAY' THEN NOT EXISTS (
       SELECT 1 FROM JSON_TABLE(${col}, '$[*]' COLUMNS (v TEXT PATH '$' NULL ON ERROR)) je WHERE COALESCE(je.v, '') NOT REGEXP '^[[:space:]]*$')
     ELSE FALSE END)`;
/** SQL: 계산서 합계 칸이 비었는가 */
export const invoiceTotalEmptySql = (col: string) => `(COALESCE(${col}, 0) = 0)`;
/**
 * SQL: 계산서 합계 (invoiceTotalOf 와 같은 규칙). 목록의 검색·정렬·합계처럼 SQL 에서 금액을 써야 하는 곳이 쓴다.
 * a: 표 별칭과 점(예: "p."). 금액 칸이 비었거나 JSON 이 아니면 저장된 합계, 아니면 줄마다 맨 앞 숫자(쉼표 뺌)의 합.
 */
export const invoiceTotalSql = (a: string) =>
  `(CASE WHEN ${invoiceEmptySql(`${a}invoice_money`)} OR NOT JSON_VALID(${a}invoice_money) OR JSON_TYPE(${a}invoice_money) <> 'ARRAY' THEN COALESCE(${a}invoice_price, 0)
    ELSE (SELECT COALESCE(SUM(CAST(REPLACE(COALESCE(REGEXP_SUBSTR(REGEXP_REPLACE(j.m, '^[[:space:]]+', ''), '^-?[0-9,]+'), ''), ',', '') AS SIGNED)), 0)
          FROM JSON_TABLE(${a}invoice_money, '$[*]' COLUMNS (m TEXT PATH '$')) j) END)`;
/** SQL: 계산서가 하나라도 있는 프로젝트 (줄이 있거나, 줄 없이 합계만 있는 옛 자료) */
export const hasInvoiceSql = (a: string) => `(NOT ${invoiceEmptySql(`${a}invoice_money`)} OR NOT ${invoiceTotalEmptySql(`${a}invoice_price`)})`;
