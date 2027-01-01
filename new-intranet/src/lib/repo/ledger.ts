import { exec, nowKst, one, pool, rows, type Db } from "../db";
import type { Member } from "../roles";
import { yearSql } from "./extraTables";
import { looseOf, looseSql, type SortValue } from "../sort";
import { baseYearOf, salesByBasis, type BasisGap, type BasisSummary, type ReserveUsed } from "../carryRules";
import { listCode } from "../projectCode";
import { hasInvoiceSql, invoiceItems } from "../invoices";
import { STALE_SAVE, verOf } from "../ver";
import { FormError, StaleForm } from "../form";
import { lineSumSql } from "../rules";
import { reserveUsedSql } from "../reserveRules";
import { withUses } from "./reserve";

/**
 * 회계 원장 대조표.
 * 그 해 프로젝트가 모두 나오고 관리팀이 회계 원장 매출·비용을 적는다(사용자 결정 2027-01-01 「모두 대조」). 다른 해 프로젝트는 찾아서 추가한 것만 나온다.
 * 기록(계산서·실행가)은 고치지 않는다.
 */
export type LedgerRow = {
  pro_num: number;
  /** 회계 원장 금액을 입력했는가(app_ledger 에 줄이 있는가). 그 해 프로젝트는 입력하기 전에도 빈 줄로 나온다 */
  entered: number;
  sales: number | null;
  cost: number | null;
  memo: string;
  project_name: string | null;
  project_date: string | null;
  project_edate: string | null;
  invoice_money: string | null;
  invoice_date: string | null;
  invoice_price: number | null;
  execute_total: number;
  /** 이 프로젝트에 쓴 리저브(확정·예정). 전환 전에는 빈 목록 */
  reserve: ReserveUsed[];
  /** 프로젝트가 속한 해(이월됐으면 이월된 해) */
  proj_year: number | null;
  carry_year: number | null;
};

const COLS = `p.pro_num, p.project_name, p.project_date, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price,
  (SELECT ${lineSumSql("quo_execute", "l.")} FROM QUOTATION_LINE l WHERE l.pro_num = p.pro_num) AS execute_total,
  ${yearSql("p.")} AS proj_year, (SELECT c.to_year FROM app_project_carry c WHERE c.pro_num = p.pro_num) AS carry_year`;

/** 그 해 대조표: 그 해 프로젝트 전부(아직 입력하지 않은 것 포함)와, 추가해 둔 다른 해 프로젝트. search 는 행사명 일부 */
export async function listLedger(year: number, search = ""): Promise<LedgerRow[]> {
  return withUses(await rows<LedgerRow>(
    `SELECT g.pro_num IS NOT NULL AS entered, g.sales, g.cost, COALESCE(g.memo, '') AS memo, ${COLS}
     FROM fone_project p LEFT JOIN app_ledger g ON g.pro_num = p.pro_num AND g.year = ?
     WHERE (g.pro_num IS NOT NULL OR ${yearSql("p.")} = ?)${search ? ` AND ${looseSql("p.project_name")}` : ""}
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    search ? [year, year, looseOf(search)] : [year, year],
  ));
}

export type BasisRow = Pick<LedgerRow, "pro_num" | "project_name" | "project_edate" | "invoice_money" | "invoice_date" | "invoice_price" | "proj_year" | "reserve">;

/**
 * 두 기준 매출 합계에 쓸 프로젝트: 계산서나 확정된 리저브 사용이 하나라도 있는 프로젝트 전부. 읽기만 한다.
 * 어느 해 매출인지(프로젝트의 해·발행일의 해)는 carryRules.salesByBasis 가 날짜를 읽어 한 규칙으로 가른다.
 * (예전에는 SQL 에서 발행일 글자에 해 숫자가 들어 있는지(LIKE '%2026%')로 먼저 걸러, 해를 정하는 규칙이 두 벌이었다)
 */
export async function listBasis(): Promise<BasisRow[]> {
  return withUses(await rows<BasisRow>(
    `SELECT p.pro_num, p.project_name, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price, ${yearSql("p.")} AS proj_year
     FROM fone_project p
     WHERE ${hasInvoiceSql("p.")} OR ${reserveUsedSql("p.", "확정")} > 0`,
  ));
}

/** 그 해의 두 기준 매출 합계 */
export const basisOf = async (year: number): Promise<BasisSummary> => salesByBasis(year, (await listBasis()).map((r) => ({
  pro_num: r.pro_num,
  name: r.project_name,
  projYear: r.proj_year === null ? null : Number(r.proj_year),
  eventYear: baseYearOf(r.project_edate, r.project_name),
  invoices: invoiceItems(r),
  // 예전 인트라넷이 적은 합계 칸 (매출엔 쓰지 않고 줄과 다른지만 본다)
  storedTotal: Number(r.invoice_price ?? 0),
  reserve: r.reserve,
})));
/** 그 해에 계산서를 발행했지만 대조표에 추가하지 않은 다른 해 프로젝트 수. 대조표에는 그 해 프로젝트만 저절로 나오므로, 이 매출은 회계 원장에만 있다 */
export async function issuedOutside(year: number): Promise<number> {
  const [basis, have] = await Promise.all([basisOf(year), rows<{ pro_num: number }>("SELECT pro_num FROM app_ledger WHERE year = ?", [year])]), on = new Set(have.map((x) => Number(x.pro_num)));
  return basis.gaps.filter((g) => g.projYear !== year && !on.has(Number(g.pro_num))).length;
}

const codeOf = (name: string | null) => { const { code } = listCode(name); return code ? Number(code) : null; };
const nameOf = (name: string | null) => listCode(name).rest.trim();
/**
 * 「두 기준 매출」 두 표의 머리글 정렬(sort.sortList). 정렬하지 않으면 금액이 큰 차이부터(carryRules.salesByBasis).
 * 한 화면에 표가 둘이라 칸 이름이 겹치지 않게 「합계 칸이 다른 프로젝트」 표에는 m_ 을 붙인다. 정렬은 한 번에 한 표만 된다(결재 대기와 같음)
 */
export const GAP_SORT: Record<string, (g: BasisGap) => SortValue> = {
  code: (g) => codeOf(g.name),
  name: (g) => nameOf(g.name),
  year: (g) => g.projYear,
  kind: (g) => g.label,
  issued: (g) => g.firstIssued,
  effect: (g) => g.effect,
};
export const MISMATCH_SORT: Record<string, (m: BasisSummary["mismatches"][number]) => SortValue> = {
  m_code: (m) => codeOf(m.name),
  m_name: (m) => nameOf(m.name),
  m_lines: (m) => m.lines,
  m_total: (m) => m.total,
  m_diff: (m) => m.diff,
};

/** 「다른 연도 프로젝트 추가」가 한 번에 보여 주는 건수 */
export const LEDGER_FIND_MAX = 20;

/**
 * 대조표에 추가할 다른 연도 프로젝트 찾기(선수금 등): 행사명·번호 일부. 대조표에 이미 나오는 것(그 해 프로젝트, 추가해 둔 것)은 빼고 20건까지.
 * 더 있는지 알 수 있게 한 건 더(21건까지) 돌려준다. 화면은 20건만 보여 주고 「더 있음」을 알린다.
 */
export async function findForLedger(year: number, q: string): Promise<LedgerRow[]> {
  return withUses(await rows<LedgerRow>(
    `SELECT 0 AS entered, NULL AS sales, NULL AS cost, '' AS memo, ${COLS}
     FROM fone_project p
     WHERE ${looseSql("p.project_name")} AND COALESCE(${yearSql("p.")}, 0) <> ? AND NOT EXISTS (SELECT 1 FROM app_ledger g WHERE g.pro_num = p.pro_num AND g.year = ?)
     ORDER BY ABS(COALESCE(${yearSql("p.")}, 0) - ?) ASC, p.pro_num DESC LIMIT ${LEDGER_FIND_MAX + 1}`,
    [looseOf(q), year, year, year],
  ));
}

export type LedgerValue = { sales: number | null; cost: number | null; memo: string };
/**
 * 대조표 한 줄의 지문: 화면이 처음 보여 준 값(was_번호)과 저장 직전 값을 견주고, 「내가 이 줄을 고쳤나」도 이것으로 본다.
 * 화면(ledger/page.tsx)과 저장(ledger/actions.ts)이 이 함수 하나를 쓴다. 아직 입력하지 않은 줄은 LEDGER_NEW(넣기·빼기도 「그사이 생겼나·없어졌나」를 같은 식으로 본다). 빈 글자는 「화면 정보가 빠짐」이라 어느 것과도 같지 않다.
 * 예전엔 두 곳에 「매출|비용|메모」 이어 붙이기가 따로 있어, 메모에 | 가 들어가면 다른 값이 같은 지문이 될 수 있었다
 */
export const LEDGER_NEW = "new";
const LEDGER_VER = ["sales", "cost", "memo"];
export const ledgerSig = (v: LedgerValue | undefined): string =>
  v ? verOf({ sales: v.sales === null ? null : Number(v.sales), cost: v.cost === null ? null : Number(v.cost), memo: v.memo ?? "" }, LEDGER_VER) : LEDGER_NEW;

/** 대조표 줄이 화면에서 본 것과 다를 때. gone: 그 줄(다른 해 프로젝트)이나 프로젝트가 없어짐, stale: 값이 바뀜. 여러 줄 저장은 이것을 모아 한 번에 알린다(ledger/actions.ts) */
export class LedgerClash extends StaleForm {
  constructor(public kind: "gone" | "stale", public title: string, msg: string) {
    super(msg);
  }
}

/**
 * 잠그고 다시 확인: 줄을 잠가 읽고, 화면이 본 지문(was)과 다르면 멈춘다. 저장 전 값(before)과 잠근 프로젝트의 행사명(title, 변경 기록에 적는 이름)을 돌려준다.
 * 프로젝트가 그사이 지워졌으면 멈춘다: 예전엔 잠그기 전에 읽은 프로젝트만 믿어, 삭제와 겹치면 주인 없는 대조표 줄이 생겼다
 * (프로젝트를 지우면 대조표 줄도 함께 지우므로, 지워진 프로젝트의 줄을 따로 뺄 일은 없다).
 * 먼저 프로젝트 행을 잠근다. 아직 없는 대조표 줄만 잠그면 두 사람이 같은 빈자리를 함께 잠근 뒤
 * 둘 다 넣으려다 서로 막혔다(늦은 사람이 「저장이 끝나지 않았습니다」를 본 뒤 다시 눌러 「내용이 바뀌었습니다」를 봄).
 * 있는 행(프로젝트)을 먼저 잡으면 늦은 사람은 기다렸다가 먼저 넣은 줄을 보고 바로 「내용이 바뀌었습니다」로 멈춘다.
 * 여러 줄을 한 번에 저장할 때는 프로젝트 번호 순으로 부른다(ledger/actions.ts).
 * own: 그 해 프로젝트인가. 금액을 지워도 빈 줄로 남으므로 「없어짐」이 아니라 「바뀜」이다.
 * stale: 값이 바뀌었을 때의 글(넣기·빼기는 저장과 달리 되채우는 칸이 없으므로 따로 준다)
 * want: 저장하려는 값. 지금 값이 이미 그것이면 멈추지 않는다: 응답만 끊겨 다시 누른 저장이 제가 저장한 값에 막혔다
 */
export async function lockLedger(year: number, proNum: number, was: string, label: string, db: Db, stale: string = STALE_SAVE, want?: LedgerValue): Promise<{ before: LedgerValue | undefined; title: string; own: boolean }> {
  const p = await one<{ project_name: string | null; y: number | null }>(`SELECT p.project_name, ${yearSql("p.")} AS y FROM fone_project p WHERE p.pro_num = ? FOR UPDATE OF p`, [proNum], db);
  if (!p) throw new LedgerClash("gone", label, `${label}: 프로젝트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.`);
  const now = await one<LedgerValue>("SELECT sales, cost, memo FROM app_ledger WHERE year = ? AND pro_num = ? FOR UPDATE", [year, proNum], db);
  const title = p.project_name ?? "", own = Number(p.y) === year;
  if (ledgerSig(now) !== was && !(want && now && ledgerSig(now) === ledgerSig(want))) {
    if (!now && !own) throw new LedgerClash("gone", title, `「${title}」: 그사이 대조표에서 제외되었습니다.`);
    throw new LedgerClash("stale", title, `「${title}」: ${stale}`);
  }
  return { before: now, title, own };
}

/** 대조표 저장이 오류를 행사명으로 알릴 때 쓴다 */
export async function ledgerTitles(proNums: number[], db: Db = pool()): Promise<Map<number, string>> {
  const list = await rows<{ pro_num: number; project_name: string | null }>(`SELECT pro_num, project_name FROM fone_project WHERE pro_num IN (${proNums.map(() => "?").join(",")})`, proNums, db);
  return new Map(list.map((r) => [r.pro_num, r.project_name ?? ""]));
}

export async function getLedger(year: number, proNum: number, db: Db = pool()): Promise<LedgerValue | undefined> {
  return one<LedgerValue>("SELECT sales, cost, memo FROM app_ledger WHERE year = ? AND pro_num = ?", [year, proNum], db);
}

export async function saveLedger(year: number, proNum: number, v: LedgerValue, actor: Member, db: Db = pool()) {
  await exec(
    `INSERT INTO app_ledger (pro_num, year, sales, cost, memo, by_id, by_name, updated_at) VALUES (?,?,?,?,?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE sales = new_row.sales, cost = new_row.cost, memo = new_row.memo, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
    [proNum, year, v.sales, v.cost, v.memo.slice(0, 300), actor.neo_id, actor.neo_name, nowKst()],
    db,
  );
}

export async function deleteLedger(year: number, proNum: number, db: Db = pool()) {
  return exec("DELETE FROM app_ledger WHERE year = ? AND pro_num = ?", [year, proNum], db);
}
