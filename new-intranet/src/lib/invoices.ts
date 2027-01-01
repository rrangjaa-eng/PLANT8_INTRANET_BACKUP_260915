/**
 * 프로젝트 계산서 (fone_project.invoice_money · invoice_date · invoice_price) 읽기·쓰기 규칙. DB를 쓰지 않는다.
 * 2026-12-17 근원 정리: 계산서를 읽고 쓰는 모든 곳은 이 파일만 쓴다.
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
 *   프로젝트에 리저브를 쓰면(전환 뒤) 그 금액도 그 프로젝트의 계산서 합계다: 화면·검색·정렬·결재는 billedTotalOf·billedTotalSql 을 쓴다.
 *     invoiceTotalOf·invoiceTotalSql 은 프로젝트에 직접 적은 줄만의 합이라 이 파일 밖에서는 삭제 확인 글만 쓴다(tests/no-bypass.test.ts).
 *   항목마다 적는 발행처·메모는 app_invoice_extra 에 따로 있다(sql/107). 읽는 쪽이 그 칸(invoice_extra, INVOICE_EXTRA_SQL)을 함께 가져오면 항목에 붙여 준다.
 *   JSON으로 읽을 수 없는 값은 「없음」과 구분해 broken 으로 알린다(관리팀 화면에 원문을 보인다).
 */
import { parseYmd } from "./dates";
import { leadingAmount } from "./money";
import { reserveUsedSql } from "./reserveRules";

/** issuer(발행처)·memo(메모): 적은 것이 있을 때만 있다 */
export type InvoiceItem = { money: string; date: string; issuer?: string; memo?: string };
export type InvoiceSource = { invoice_money: string | null; invoice_date: string | null; invoice_price?: number | string | null; /** app_invoice_extra.items */ invoice_extra?: string | null };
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

/** 발행처·메모의 글자 수 한도 */
export const ISSUER_MAX = 100, INVOICE_MEMO_MAX = 200;

/** SQL: 프로젝트의 발행처·메모 칸. a: 프로젝트 별칭과 점 */
export const invoiceExtraSql = (a: string) => `(SELECT ix.items FROM app_invoice_extra ix WHERE ix.pro_num = ${a}pro_num)`;

/** 저장된 발행처·메모. 읽을 수 없는 값은 빈 목록 */
export function extraItems(v: string | null | undefined): Required<InvoiceItem>[] {
  try {
    const x: unknown = JSON.parse(v || "[]");
    const s = (y: unknown) => (typeof y === "string" ? y : "");
    return Array.isArray(x) ? x.map((y) => ({ money: s(y?.money), date: s(y?.date), issuer: s(y?.issuer), memo: s(y?.memo) })) : [];
  } catch {
    return [];
  }
}

const oneText = (i: Required<InvoiceItem>) => `${i.money || "금액 없음"} (${i.date || "발행일 없음"}): ${[i.issuer && `발행처 ${i.issuer}`, i.memo && `메모 ${i.memo}`].filter(Boolean).join(", ")}`;
const noted = (v: string | null | undefined) => extraItems(v).filter((i) => i.issuer || i.memo);
/** 변경 기록에 보일 글: 어느 계산서의 발행처·메모인지. 저장된 꼴이 아니면(이미 글로 적힌 기록 등) 그대로 */
export function extraText(v: string): string {
  const l = noted(v);
  return l.length ? l.map(oneText).join(" / ") : v;
}

/**
 * 변경 기록에 남길 발행처·메모의 [전, 후]: 바뀐 항목만 글로. 바뀐 것이 없으면 둘 다 빈 글.
 * 저장된 값에는 항목을 찾는 데 쓰는 금액·발행일이 모든 항목분 들어 있어, 통째로 견주면 발행일만 바꿔도 발행처가 바뀐 것으로 남는다.
 * 금액·발행일이 바뀐 항목은 발행처·메모가 그대로면 뺀다(금액·발행일은 제 칸의 기록에 남는다).
 */
export function extraChange(before: string | null | undefined, after: string | null | undefined): [string, string] {
  let b = noted(before), a = noted(after);
  const drop = (same: (x: Required<InvoiceItem>, y: Required<InvoiceItem>) => boolean) => {
    b = b.filter((x) => {
      const k = a.findIndex((y) => same(x, y));
      if (k >= 0) a = a.filter((_, i) => i !== k);
      return k < 0;
    });
  };
  drop((x, y) => oneText(x) === oneText(y));
  const at = (i: InvoiceItem) => `${invoiceMoneyKey(i.money)}|${dateKey(i.date)}`;
  // 금액·발행일이 같은 계산서가 여럿일 수 있어 있고 없음이 아니라 몇 장인지로 본다
  const was = extraItems(before).map(at), is = extraItems(after).map(at);
  const grew = (k: string) => is.filter((i) => i === k).length - was.filter((i) => i === k).length;
  drop((x, y) => x.issuer === y.issuer && x.memo === y.memo && grew(at(x)) < 0 && grew(at(y)) > 0);
  return [b.map(oneText).join(" / "), a.map(oneText).join(" / ")];
}

/** 저장할 발행처·메모. 하나도 없으면 null(행을 두지 않는다) */
export function invoiceExtra(items: InvoiceItem[]): string | null {
  const kept = items.map((i) => ({ money: i.money.trim(), date: i.date.trim(), issuer: i.issuer?.trim() ?? "", memo: i.memo?.trim() ?? "" })).filter((i) => i.money || i.date);
  return kept.some((i) => i.issuer || i.memo) ? JSON.stringify(kept) : null;
}

/** 견줄 꼴: 쉼표·빈칸, 날짜 표기(2026-06-16·2026.06.16)만 다른 것은 같은 항목이다 */
export const invoiceMoneyKey = (v: string) => v.replace(/[,\s]/g, "");
const dateKey = (v: string) => {
  const d = parseYmd(v);
  return d ? `${d.y}-${d.m}-${d.d}` : v.trim();
};

/**
 * 저장된 발행처·메모를 지금 항목에 붙인다. 전환 전에는 예전 인트라넷에서 항목을 고치거나 지운 것이 들어와 차례가 달라질 수 있어 내용으로 찾는다.
 * ① 같은 자리의 같은 항목 ② 자리가 옮겨진 같은 항목 ③ 나머지 항목이 모두 제자리에 그대로이고 한 항목만 금액이나 발행일 한쪽이 바뀐 경우.
 * ③을 더 넓게 보면, 앞 항목을 지우고 뒤 항목을 고쳤을 때 지운 항목의 발행처가 밀려온 항목에 붙는다.
 * 셋 다 아니면 다른 계산서로 보고 붙이지 않는다(남의 발행처가 붙는 것보다 비는 쪽이 낫다).
 */
function attachExtra(items: InvoiceItem[], saved: Required<InvoiceItem>[]): InvoiceItem[] {
  if (!saved.length) return items;
  const key = (i: InvoiceItem) => ({ m: invoiceMoneyKey(i.money), d: dateKey(i.date) });
  const now = items.map(key), old = saved.map(key);
  const from = new Array<number>(items.length).fill(-1);
  const used = new Set<number>();
  const take = (i: number, k: number) => (from[i] = k, used.add(k));
  const same = (i: number, k: number) => now[i].m === old[k].m && now[i].d === old[k].d;
  now.forEach((_, i) => i < old.length && same(i, i) && take(i, i));
  const oneChanged = now.length === old.length && used.size === old.length - 1;
  now.forEach((_, i) => {
    if (from[i] >= 0) return;
    const k = old.findIndex((_, k) => !used.has(k) && same(i, k));
    if (k >= 0) take(i, k);
  });
  now.forEach((n, i) => {
    if (!oneChanged || from[i] >= 0 || used.has(i)) return;
    if ((n.m && n.m === old[i].m) || (n.d && n.d === old[i].d)) take(i, i);
  });
  return items.map((x, i) => {
    const e = from[i] >= 0 ? saved[from[i]] : undefined;
    return { ...x, ...(e?.issuer && { issuer: e.issuer }), ...(e?.memo && { memo: e.memo }) };
  });
}

/** 프로젝트의 계산서 줄. 금액·발행일이 모두 빈 줄은 없는 것으로 본다 */
export function readInvoices(p: InvoiceSource): InvoiceRead {
  const r = readItems(p);
  return p.invoice_extra ? { ...r, items: attachExtra(r.items, extraItems(p.invoice_extra)) } : r;
}
function readItems(p: InvoiceSource): InvoiceRead {
  const money = arr(p.invoice_money);
  const dates = arr(p.invoice_date);
  const broken = money === null || dates === null;
  const raw = broken ? [p.invoice_money, p.invoice_date].filter((x) => (x ?? "").trim()).join(" / ") : "";
  // 금액·발행일 가운데 긴 쪽 길이로 읽는다: 발행일만 남은 옛 자료의 날짜를 버리지 않는다(버리면 그대로 저장할 때 지워졌다.)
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

/** 프로젝트의 계산서 합계 = 직접 적은 줄 + 쓴 리저브(예정 포함). reserve_used: SQL reserveUsedSql 로 읽은 칸(전환 전에는 0) */
export const billedTotalOf = (p: InvoiceSource & { reserve_used: number | string }): number => invoiceTotalOf(p) + Number(p.reserve_used);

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
 * (예전엔 따옴표·쉼표·빈칸만 지워 보아 [null]·탭만 있는 값을 「있음」으로 봐 JS와 답이 달랐다.)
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
/** SQL: 프로젝트의 계산서 합계 (billedTotalOf 와 같은 규칙) */
export const billedTotalSql = (a: string) => `(${invoiceTotalSql(a)} + ${reserveUsedSql(a)})`;
/** SQL: 계산서가 하나라도 있는 프로젝트 (줄이 있거나, 줄 없이 합계만 있는 옛 자료) */
export const hasInvoiceSql = (a: string) => `(NOT ${invoiceEmptySql(`${a}invoice_money`)} OR NOT ${invoiceTotalEmptySql(`${a}invoice_price`)})`;
