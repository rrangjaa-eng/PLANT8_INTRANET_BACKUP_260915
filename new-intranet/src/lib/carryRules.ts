/**
 * 프로젝트 이월과 회계 원장 대조표의 계산 규칙. DB를 쓰지 않는다.
 *
 * - 이월은 2026년 말(2026 → 2027)부터 쓴다. 2025년까지의 기록은 고치지 않는다.
 * - 이월된 프로젝트는 이월된 해의 목록·합계에 나온다. 번호와 행사일은 그대로다.
 * - 이월된 프로젝트에서 이월된 해보다 앞서 발행한 계산서는 선수금이다.
 * - 비용 쪽 날짜는 시스템이 관리하지 않는다(선급비용은 회계프로그램에서 처리).
 * - 회계 원장 매출은 계산서 발행일 기준. 대조표의 인트라넷 매출은 계산서 합계, 인트라넷 비용은 실행금액.
 */

/**
 * 화면이 본 이월 상태의 지문(이월된 해|그 해에 둔 해|정한 사람|정한 때: 되돌렸다가 다시 정한 것도 다른 결정이다). 단추와 함께 보내고, 프로젝트를 잠근 뒤 지금 상태와 견준다.
 * 해만 견주면, 이월했다가 되돌린 것과 「이월 안 함」으로 정해 둔 것이 모두 「2026년」으로 같아 보여
 * 먼저 열어 둔 화면의 단추가 다른 사람이 막 정한 것을 말없이 뒤집었다(2차 검토 10).
 */
export const carrySeen = (c: { to_year: number | null; kept_year: number | null; by_name: string | null; updated_at: string | null } | null | undefined): string =>
  [c?.to_year, c?.kept_year, c?.by_name, c?.updated_at].map((x) => x || "").join("|");

/**
 * 이월 후보 화면이 보여 준 판단 근거(견적금액·그 해 말까지 발행한 계산서·이월하면 선수금)의 지문.
 * 「이월 확정」「이월 안 함」 단추와 함께 보내고, 프로젝트를 잠근 뒤 지금 금액과 견준다:
 * 이월 상태만 견주면, 화면을 연 뒤 계산서가 모두 발행돼 후보가 아니게 된 프로젝트도 옛 화면에서 이월됐다(5차 검토 50).
 */
export const carryBasis = (expect: number, raw: RawInvoice[], year: number, eventYear: number | null, reserve: readonly ReserveUsed[]): string =>
  [expect, issuedThrough(raw, year, eventYear) + reserveThrough(reserve, year), advanceOf(raw, year + 1, eventYear)].join("|");

/** 이월을 쓰기 시작하는 해: 이 해의 프로젝트부터 다음 해로 넘길 수 있다 */
export const CARRY_FROM = 2026;

import { leadingAmount, signedAmount, won } from "./money";
import { splitCode } from "./projectCode";
import { kstTodayIso, parseYmd, toDot, yearInRange, yearOfDate, yearOfDateSql } from "./dates";

export { yearOfDate };


/** 회계 원장 대조표가 처음 여는 해: 1~3월은 지난해를 마감하는 때라 지난해, 그 뒤는 올해 (주소에 연도가 있으면 그 해) */
export const ledgerStartYear = (today: string = kstTodayIso()): number => {
  const d = parseYmd(today)!;
  return d.m <= 3 ? d.y - 1 : d.y;
};

export type RawInvoice = { money: string; date: string };
export type Invoice = { amount: number; date: string; year: number | null };

/**
 * 이월이 풀리는가: 행사 시작일의 해가 이월한 해와 같거나 뒤로 옮겨졌다. 행사일이 없으면 풀리지 않는다.
 * 화면에서 행사일을 고칠 때와 가져온 뒤 정리(scripts/syncMerge.ts tidyAfterMerge)가 같은 규칙을 쓴다(SQL 판: carryReleasedSql).
 */
export const carryReleased = (toYear: number | null | undefined, eventYear: number | null | undefined): boolean =>
  !!(toYear && eventYear && toYear <= eventYear);
/** carryReleased 의 SQL 판. toYear·edate 는 칸 식(예: "x.to_year", "p.project_edate") */
export const carryReleasedSql = (toYear: string, edate: string) => `(${toYear} IS NOT NULL AND ${toYear} > 0 AND ${yearOfDateSql(edate)} >= ${toYear})`;


/**
 * 이월을 빼고 본 프로젝트의 해: 행사 시작일의 해, 없으면 번호 앞 두 자리의 해([26057] → 2026).
 * 목록이 프로젝트의 해를 정하는 규칙(repo/extraTables.baseYearSql)과 같다. 이월 후보·이월 단추도 이 해를 쓴다.
 */
export function baseYearOf(edate: string | null | undefined, name: string | null | undefined): number | null {
  const y = yearOfDate(edate);
  if (y) return y;
  const { code } = splitCode(name);
  return code ? 2000 + Number(code.slice(0, 2)) : null;
}

/** 이월할 수 있는 해인가: 이월은 CARRY_FROM 해의 프로젝트부터 쓴다 (이월 단추·이월 확정·이월 후보 화면이 함께 쓴다) */
export const carryAllowed = (year: number | null | undefined): year is number => !!year && year >= CARRY_FROM && yearInRange(year + 1);

/**
 * 「N년으로 이월」 단추가 넘길 해, 없으면 null. 이월된 프로젝트는 이월된 해에서 다시 한 해 뒤로 넘긴다: 서버(projects/carryActions)는 받는데
 * 수정 화면은 이월된 적 없는 것에만 단추를 두어, 두 해째 넘길 방법이 없었다(F-07). eventYear: 이월을 빼고 본 해(baseYearOf)
 */
export const carryNext = (toYear: number | null | undefined, eventYear: number | null | undefined): number | null => {
  const year = toYear || eventYear;
  return carryAllowed(year) ? year + 1 : null;
};

/** 이월 되돌리기: 두 해 이상 넘긴 프로젝트는 한 해씩 되돌린다. null 이면 이월을 지운다(행사한 해로 돌아감) */
export const carryUndoTo = (toYear: number, eventYear: number | null): number | null =>
  eventYear && toYear - 1 > eventYear ? toYear - 1 : null;

export const toInvoices = (raw: RawInvoice[]): Invoice[] =>
  raw.map((r) => ({ amount: leadingAmount(r.money), date: r.date.trim(), year: yearOfDate(r.date) })).filter((i) => i.amount !== 0);

/**
 * 계산서 줄마다 선수금인가: 이월된 프로젝트에서 이월된 해(toYear)보다 앞서 발행한 줄. 금액이 0인 줄은 아니다.
 * 발행일이 없는 줄은 행사한 해(eventYear)에 발행한 것으로 본다. 결과는 raw 와 같은 순서·길이다.
 * 계산서 칸의 「선수금」 표시(components/InvoiceRows)와 선수금 합(advanceOf)이 이 판단 하나를 쓴다.
 */
export function advanceFlags(raw: RawInvoice[], toYear: number, eventYear: number | null): boolean[] {
  return raw.map((r) => leadingAmount(r.money) !== 0 && (yearOfDate(r.date) ?? eventYear ?? toYear) < toYear);
}

/** 선수금: 이월된 프로젝트에서 이월된 해(toYear)보다 앞서 발행한 계산서의 합 = advanceFlags 가 참인 줄의 금액 합 */
export function advanceOf(raw: RawInvoice[], toYear: number, eventYear: number | null): number {
  const flags = advanceFlags(raw, toYear, eventYear);
  return raw.reduce((s, r, i) => (flags[i] ? s + leadingAmount(r.money) : s), 0);
}

/**
 * 그 해(year) 말까지 발행한 계산서의 합. 다음 해에 발행한 계산서를 미리 적어 두어도 그 해 마감 계산에는 넣지 않는다.
 * 발행일이 없는 계산서는 행사한 해(eventYear)에 발행한 것으로 본다.
 */
export function issuedThrough(raw: RawInvoice[], year: number, eventYear: number | null): number {
  return toInvoices(raw).reduce((s, i) => ((i.year ?? eventYear ?? year) <= year ? s + i.amount : s), 0);
}

export type CarryGap = {
  /** 그 해 말까지 발행한 계산서와 쓴 리저브의 합 (해를 모르면 전체) */
  issued: number;
  /** 견적금액 − 발행한 금액 (음수면 더 발행) */
  left: number;
  reason: "" | "계산서 미발행" | "계산서 일부 미발행";
};

/**
 * 계산서 덜 발행된 금액과 그 까닭. 프로젝트 수정 화면의 「미발행」과 이월 후보 화면의 「남음·이월 사유」가 이 함수 하나를 쓴다.
 * 기준(사용자 결정 2026-12-17): 그 해(year, 이월됐으면 이월된 해) 말까지 발행한 계산서만 센다. 해를 모르는 프로젝트는 전체를 센다.
 * reserve: 이 프로젝트에 쓴 리저브(예정 포함). 계산서처럼 그 해 말까지 발행한 것만 센다. 전환 전에는 빈 목록이다.
 * 견적금액에서 계산서 합계를 직접 빼지 않는다(tests/no-bypass.test.ts 가 막는다).
 */
export function carryGap(expect: number, raw: RawInvoice[], year: number | null, eventYear: number | null, reserve: readonly ReserveUsed[]): CarryGap {
  const issued = (year === null ? toInvoices(raw).reduce((s, i) => s + i.amount, 0) : issuedThrough(raw, year, eventYear)) + reserveThrough(reserve, year);
  const reason = expect <= 0 || issued >= expect ? "" : issued <= 0 ? "계산서 미발행" : "계산서 일부 미발행";
  return { issued, left: expect - issued, reason };
}

/** 프로젝트에 쓴 리저브 한 건. date: 리저브 계산서의 발행일(YYYY-MM-DD), done: 확정(대표 완료 승인 뒤)인가 */
export type ReserveUsed = { date: string; amount: number; done: boolean };
const total = (uses: readonly ReserveUsed[]) => uses.reduce((s, u) => s + u.amount, 0);
/**
 * 쓴 리저브가 매출이 되는 해. 받을 때는 선수금이라 쓴 프로젝트가 속한 해의 매출이고,
 * 계산서를 그 뒤 해에 발행했으면(2026년 행사에 2027년 발행분 사용) 계산서 줄과 같이 발행한 해의 매출이다.
 */
export const reserveYear = (u: Pick<ReserveUsed, "date">, projYear: number | null): number => Math.max(yearOfDate(u.date) ?? 0, projYear ?? 0);
/** 화면에 적는 매출의 해(금액 정정·사용 내역 등록). 발행일 기준(회계 원장 대조표)과 행사일 기준의 해가 다르면 둘 다 적는다. 모르면 "" */
export const reserveYears = (issued: string, projYear: number | null): string => {
  const year = reserveYear({ date: issued }, projYear);
  return !year ? "" : projYear && projYear !== year ? `발행일 기준 ${year}년, 행사일 기준 ${projYear}년` : `${year}년`;
};
/** 리저브 계산서 1장에서 확정된 사용 한 건. name: 프로젝트, event: 프로젝트의 해 */
export type SettledUse = { name: string; event: number | null; amount: number };
/**
 * 리저브 계산서의 발행일을 from → to 로 고치면 매출이 다른 해로 옮겨지는 사용(확정된 것만). 한 건에 한 줄, 없으면 [].
 * 저장 단추가 이 글로 묻고(ReserveSubmit.OriginSubmit), 본 글을 그대로 보내 서버가 지금 자료로 만든 글과 견준다(repo/reserve.updateBill)
 */
export const yearMoves = (uses: readonly SettledUse[], from: string, to: string): string[] =>
  uses.filter((u) => reserveYear({ date: from }, u.event) !== reserveYear({ date: to }, u.event))
    .map((u) => `${u.name} ${won(u.amount)}원 · 매출 연도 ${reserveYears(from, u.event)} → ${reserveYears(to, u.event)}`);
/** 본 글의 지문. 줄바꿈은 전송할 때 모양이 바뀌어 쓰지 않는다 */
export const movesMark = (moves: readonly string[]) => moves.join("|");
export const YEAR_ASK = "발행일을 바꾸면 완료 승인된 프로젝트의 매출이 다른 해로 옮겨집니다. 이 화면을 연 뒤에 내용이 바뀌어 아직 저장하지 않았습니다. 확인하고, 맞으면 한 번 더 저장해 주세요.";
/** 그 해 말까지 발행한 리저브 계산서에서 쓴 금액 (해를 모르면 전체) */
export const reserveThrough = (uses: readonly ReserveUsed[], year: number | null): number => total(uses.filter((u) => year === null || (yearOfDate(u.date) ?? 0) <= year));
/** 확정된 리저브 사용을 매출의 해에 발행한 계산서로 본 것: 매출 화면들이 계산서 줄과 한 규칙으로 해를 가른다 */
const reserveInvoices = (uses: readonly ReserveUsed[], projYear: number | null): Invoice[] =>
  uses.filter((u) => u.done).map((u) => ({ amount: u.amount, date: u.date, year: reserveYear(u, projYear) }));

export type LedgerReason = { label: string; detail: string };
export type LedgerCalc = {
  /** 이 프로젝트가 대조표의 해에 속하는가 (아니면 시스템 금액은 0) */
  own: boolean;
  sysSales: number;
  sysCost: number;
  /** 회계 원장 − 인트라넷. 회계 원장 칸이 비어 있으면 null */
  salesDiff: number | null;
  costDiff: number | null;
  /** 매출 차이가 나는 이유 (계산서 발행일로 자동) */
  reasons: LedgerReason[];
};

const dot = (d: string) => d.replace(/[-/]/g, ".");
const listOf = (items: Invoice[]) => items.map((i) => `${i.date ? dot(i.date) + " " : ""}${i.amount.toLocaleString("ko-KR")}`).join(" · ");
const firstOf = (items: Invoice[]) => items.map((i) => toDot(i.date)).filter(Boolean).sort()[0] ?? null;
const sum = (items: Invoice[]) => items.reduce((s, i) => s + i.amount, 0);

/** 대조표 차이 이유 가운데 관리팀이 꼭 봐야 하는 둘 (화면이 경고 색으로 보인다). 이름은 여기 한 곳 */
export const REASON_UNEXPLAINED = "원인 미확인 차이";
export const REASON_ADVANCE_MISSING = "이월 전 발행(선수금) 미반영";
/** 회계 원장에 리저브 사용 매출이 빠져 있다: 회계 원장에서 선수금을 매출로 바꿀 것이라 이것도 경고 색 */
export const REASON_RESERVE_MISSING = "리저브 사용 매출 미반영";
/** 회계 원장에는 있는데 인트라넷은 아직 예정(대표 완료 승인 전)인 리저브 사용 */
export const REASON_RESERVE_PLANNED = "리저브 사용 예정(완료 승인 전)";

/**
 * 대조표 한 줄. year: 대조표의 해, projYear: 프로젝트가 속한 해(이월됐으면 이월된 해), eventYear: 행사한 해.
 * 매출 차이의 이유:
 *   그 해 프로젝트   — 앞선 해에 발행한 계산서 = 「작년 선발행」(이월된 프로젝트면 선수금이라 차이가 아니다), 뒤 해 발행 = 「다음 해 발행」
 *   다른 해 프로젝트 — 그 해에 발행한 계산서 = 「작년 행사, 올해 발행」 또는 「내년 행사, 올해 선발행」(이월해서 넘긴 것이면 「이월한 프로젝트, 올해 발행(선수금)」)
 *   이월된 프로젝트 — 회계 원장에 선수금(이월 전 발행분)이 빠져 있으면 「이월 전 발행(선수금) 미반영」
 *   리저브 사용       — 확정분은 reserveYear 가 정한 해의 매출이다(발행일이 뒤 해면 계산서처럼 「다음 해 발행」「작년 행사, 올해 발행」). 회계 원장에 빠져 있으면 「리저브 사용 매출 미반영」, 예정분이 회계 원장에 먼저 들어가 있으면 「리저브 사용 예정」
 *   그래도 남는 금액 — 「원인 미확인 차이」
 * 합계 차이가 0이어도 발행 연도별로 따져 맞지 않으면(우연히 상쇄된 경우) 이유를 보여 준다.
 */
export function ledgerCalc(o: {
  year: number;
  projYear: number | null;
  eventYear: number | null;
  carried: boolean;
  invoices: RawInvoice[];
  execute: number;
  sales: number | null;
  cost: number | null;
  /** 이 프로젝트에 쓴 리저브 (전환 전에는 빈 목록) */
  reserve?: readonly ReserveUsed[];
}): LedgerCalc {
  const own = o.projYear === o.year;
  const uses = o.reserve ?? [], inYear = uses.filter((u) => reserveYear(u, o.projYear) === o.year);
  const done = total(inYear.filter((u) => u.done)), planned = total(inYear.filter((u) => !u.done));
  // 확정된 리저브 사용은 그 매출의 해에 발행한 계산서와 같이 센다
  const all = [...toInvoices(o.invoices), ...reserveInvoices(uses, o.projYear)];
  // 인트라넷 매출 = 계산서 항목 금액의 합 (invoices.invoiceTotalOf 와 같은 숫자. 줄이 원본) + 확정된 리저브 사용
  const sysSales = own ? sum(all) : 0;
  const sysCost = own ? o.execute : 0;
  const salesDiff = o.sales === null ? null : o.sales - sysSales;
  const costDiff = o.cost === null ? null : o.cost - sysCost;
  const reasons: LedgerReason[] = [];
  if (o.sales !== null) {
    const inv = all;
    const yr = (i: Invoice) => i.year ?? o.eventYear;
    const before = inv.filter((i) => (yr(i) ?? o.year) < o.year);
    const now = inv.filter((i) => (yr(i) ?? o.year) === o.year);
    const after = inv.filter((i) => (yr(i) ?? o.year) > o.year);
    const undated = inv.filter((i) => i.year === null);
    let expected: number;
    if (own) {
      expected = sum(now) + (o.carried ? sum(before) : 0);
      if (!o.carried && before.length)
        reasons.push({ label: before.every((i) => yr(i) === o.year - 1) ? "작년 선발행" : "이전 해 선발행", detail: listOf(before) });
      if (after.length) reasons.push({ label: "다음 해 발행", detail: listOf(after) });
    } else {
      expected = sum(now);
      if (now.length)
        reasons.push({
          label: o.projYear !== null && o.projYear > o.year ? (o.carried && o.eventYear !== null && o.eventYear <= o.year ? "이월한 프로젝트, 올해 발행(선수금)" : "내년 행사, 올해 선발행") : "작년 행사, 올해 발행",
          detail: listOf(now),
        });
    }
    let rest = o.sales - expected;
    // 이월된 프로젝트: 회계 원장에 올해 발행분만 있고 선수금이 빠진 경우
    if (own && o.carried && before.length && rest === -sum(before)) {
      reasons.push({ label: REASON_ADVANCE_MISSING, detail: listOf(before) });
      rest = 0;
    }
    // 회계 원장에 빠졌거나 더 있는 것으로 차이가 꼭 맞으면 그 까닭을 적는다: 이월된 프로젝트의 선수금, 리저브 사용(확정분 빠짐·예정분 먼저 들어감)
    const advance = own && o.carried ? sum(before) : 0;
    const known: { n: number; r: LedgerReason }[] = [
      ...(advance ? [{ n: -advance, r: { label: REASON_ADVANCE_MISSING, detail: listOf(before) } }] : []),
      ...(done ? [{ n: -done, r: { label: REASON_RESERVE_MISSING, detail: done.toLocaleString("ko-KR") } }] : []),
      ...(planned ? [{ n: planned, r: { label: REASON_RESERVE_PLANNED, detail: planned.toLocaleString("ko-KR") } }] : []),
    ];
    // 적은 수의 까닭으로 맞는 것부터(하나 → 둘 → 셋)
    const fits = !rest ? undefined : known.reduce<(typeof known)[]>((all, k) => [...all, ...all.map((x) => [...x, k])], [[]]).filter((x) => x.length && x.reduce((s, k) => s + k.n, 0) === rest).sort((a, b) => a.length - b.length)[0];
    if (fits) {
      reasons.push(...fits.map((k) => k.r));
      rest = 0;
    }
    // 합계도 같고 발행 연도별로도 맞으면 적을 이유가 없다. 까닭을 찾은 차이는 합계가 같아 보여도 남긴다(다음 해에 발행한 리저브가 그 해 회계 원장에 빠진 것)
    if (!salesDiff && !rest && !fits) reasons.length = 0;
    if (rest) {
      if (undated.length) reasons.push({ label: "발행일 없음", detail: listOf(undated) });
      reasons.push({ label: REASON_UNEXPLAINED, detail: signedAmount(rest) });
    }
  }
  return { own, sysSales, sysCost, salesDiff, costDiff, reasons };
}

/** 두 기준 매출 합계에서 차이를 만드는 계산서 묶음 한 줄 */
export type BasisGap = {
  pro_num: number;
  name: string | null;
  /** 프로젝트가 속한 해(이월됐으면 이월된 해) */
  projYear: number | null;
  /** 발행일 기준 − 행사일 기준에 미치는 금액 */
  effect: number;
  label: "이전 해 발행" | "다음 해 발행" | "다른 해 프로젝트, 올해 발행";
  detail: string;
  /** 묶음에서 가장 이른 발행일(YYYY.MM.DD). 날짜로 읽을 수 있는 발행일이 없으면 null. detail 글자 대신 이것으로 정렬한다 */
  firstIssued: string | null;
};
export type BasisSummary = {
  /** 행사일 기준: 그 해 프로젝트(이월됐으면 이월된 해)의 계산서 줄 금액 합 (발행일 기준과 같은 줄을 센다) */
  event: number;
  eventCount: number;
  /** 발행일 기준: 그 해에 발행한 계산서의 합 (어느 해 프로젝트든) */
  issue: number;
  issueCount: number;
  gaps: BasisGap[];
  /** 행사일 기준에 들어 있는 확정된 리저브 사용 */
  reserve: number;
  /** 발행일 기준에 들어 있는 확정된 리저브 사용(매출의 해는 reserveYear) */
  issueReserve: number;
  /** 발행일이 없어 행사한 해에 발행한 것으로 계산한 계산서 수 */
  undated: number;
  /** 예전 인트라넷이 적은 합계 칸과 줄 금액 합의 차이(매출 계산엔 쓰지 않는다. 옛 자료 확인용으로 화면에 따로 적는다) */
  rounding: number;
  /** 그 차이가 나는 프로젝트 (줄 금액 합 − 저장된 합계). 차이가 큰 것부터 */
  mismatches: { pro_num: number; name: string | null; lines: number; total: number; diff: number }[];
};

/**
 * 한 해의 매출을 두 기준으로 더한다.
 * 행사일 기준 = 프로젝트 목록·대조표 「시스템」과 같은 계산서 합계. 발행일 기준 = 회계 원장과 같은 기준.
 * 발행일이 없는 계산서는 행사한 해(없으면 프로젝트가 속한 해)에 발행한 것으로 본다.
 * 확정된 리저브 사용은 행사일 기준에서는 프로젝트가 속한 해, 발행일 기준에서는 reserveYear 가 정한 해의 매출이다.
 */
export function salesByBasis(
  year: number,
  projects: { pro_num: number; name: string | null; projYear: number | null; eventYear: number | null; invoices: RawInvoice[]; storedTotal: number; /** 이 프로젝트에 쓴 리저브(확정만 센다) */ reserve?: readonly ReserveUsed[] }[],
): BasisSummary {
  const s: BasisSummary = { event: 0, eventCount: 0, issue: 0, issueCount: 0, gaps: [], reserve: 0, issueReserve: 0, undated: 0, rounding: 0, mismatches: [] };
  for (const p of projects) {
    const lines = toInvoices(p.invoices), used = reserveInvoices(p.reserve ?? [], p.projYear);
    const inv = [...lines, ...used];
    const yr = (i: Invoice) => i.year ?? p.eventYear ?? p.projYear;
    const own = p.projYear === year;
    const now = inv.filter((i) => yr(i) === year);
    if (now.length) (s.issue += sum(now), s.issueCount++);
    s.issueReserve += sum(used.filter((i) => i.year === year));
    if (own) {
      if (inv.length) s.eventCount++;
      s.event += sum(inv);
      s.reserve += sum(used);
      s.rounding += sum(lines) - p.storedTotal;
      if (sum(lines) !== p.storedTotal) s.mismatches.push({ pro_num: p.pro_num, name: p.name, lines: sum(lines), total: p.storedTotal, diff: sum(lines) - p.storedTotal });
      const before = inv.filter((i) => (yr(i) ?? year) < year);
      const after = inv.filter((i) => (yr(i) ?? year) > year);
      if (before.length) s.gaps.push({ pro_num: p.pro_num, name: p.name, projYear: p.projYear, effect: -sum(before), label: "이전 해 발행", detail: listOf(before), firstIssued: firstOf(before) });
      if (after.length) s.gaps.push({ pro_num: p.pro_num, name: p.name, projYear: p.projYear, effect: -sum(after), label: "다음 해 발행", detail: listOf(after), firstIssued: firstOf(after) });
      s.undated += inv.filter((i) => i.year === null).length;
    } else if (now.length) {
      s.gaps.push({ pro_num: p.pro_num, name: p.name, projYear: p.projYear, effect: sum(now), label: "다른 해 프로젝트, 올해 발행", detail: listOf(now), firstIssued: firstOf(now) });
      s.undated += now.filter((i) => i.year === null).length;
    }
  }
  s.gaps.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || a.pro_num - b.pro_num);
  s.mismatches.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.pro_num - b.pro_num);
  return s;
}

/**
 * 대조표 합계 줄. 화면 표와 A4 출력이 이 하나를 같이 쓴다.
 * 칸마다 그 칸에 보이는 줄 값을 더한다(합계 = 줄 합). 회계 원장 칸이 빈 줄은 견줄 것이 없으므로 인트라넷·회계 원장·차이 세 칸 모두에서 빠지고,
 * 몇 줄, 얼마(인트라넷 금액)가 빠졌는지 같이 돌려준다. 그래서 합계 줄도 늘 「회계 원장 − 인트라넷 = 차이」다.
 */
export type LedgerTotals = {
  count: number;
  sysSales: number;
  sales: number;
  salesDiff: number;
  /** 회계 원장 매출 칸이 빈 줄 수와 그 줄들의 인트라넷 매출 (매출 세 칸의 합에서 빠짐) */
  salesBlank: number;
  salesBlankSys: number;
  sysCost: number;
  cost: number;
  costDiff: number;
  costBlank: number;
  costBlankSys: number;
};
export function ledgerTotals(lines: readonly { c: LedgerCalc; sales: number | string | null; cost: number | string | null }[]): LedgerTotals {
  const t: LedgerTotals = { count: lines.length, sysSales: 0, sales: 0, salesDiff: 0, salesBlank: 0, salesBlankSys: 0, sysCost: 0, cost: 0, costDiff: 0, costBlank: 0, costBlankSys: 0 };
  for (const { c, sales, cost } of lines) {
    if (sales === null) (t.salesBlank++, t.salesBlankSys += c.sysSales);
    else (t.sales += Number(sales), t.sysSales += c.sysSales, t.salesDiff += c.salesDiff ?? 0);
    if (cost === null) (t.costBlank++, t.costBlankSys += c.sysCost);
    else (t.cost += Number(cost), t.sysCost += c.sysCost, t.costDiff += c.costDiff ?? 0);
  }
  return t;
}
