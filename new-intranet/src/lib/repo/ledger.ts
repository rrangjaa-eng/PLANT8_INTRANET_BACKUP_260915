import { exec, nowKst, one, pool, rows, type Db } from "../db";
import type { Member } from "../roles";
import { yearSql } from "./extraTables";
import { looseOf, looseSql } from "../sort";

/**
 * 회계 원장 대조표 (사용자 결정 2026-11-26).
 * 관리팀이 프로젝트마다 그 해의 회계 원장 매출·비용을 적고, 적은 프로젝트만 대조표에 나온다. 기록(계산서·실행가)은 고치지 않는다.
 */
export type LedgerRow = {
  pro_num: number;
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
  /** 프로젝트가 속한 해(이월됐으면 이월된 해) */
  proj_year: number | null;
  carry_year: number | null;
};

const COLS = `p.pro_num, p.project_name, p.project_date, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price,
  COALESCE((SELECT SUM(l.quo_execute) FROM QUOTATION_LINE l WHERE l.pro_num = p.pro_num), 0) AS execute_total,
  ${yearSql("p.")} AS proj_year, (SELECT c.to_year FROM app_project_carry c WHERE c.pro_num = p.pro_num) AS carry_year`;

/** 그 해 대조표에 적힌 프로젝트. search 는 행사명 일부 */
export async function listLedger(year: number, search = ""): Promise<LedgerRow[]> {
  return rows<LedgerRow>(
    `SELECT g.sales, g.cost, g.memo, ${COLS}
     FROM app_ledger g JOIN fone_project p ON p.pro_num = g.pro_num
     WHERE g.year = ?${search ? ` AND ${looseSql("p.project_name")}` : ""}
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    search ? [year, looseOf(search)] : [year],
  );
}

export type BasisRow = Pick<LedgerRow, "pro_num" | "project_name" | "project_edate" | "invoice_money" | "invoice_date" | "invoice_price" | "proj_year">;

/**
 * 두 기준 매출 합계에 필요한 프로젝트: 그 해 프로젝트(이월 반영)이거나, 계산서 발행일에 그 해가 적혀 있거나, 행사가 그 해인 프로젝트.
 * 계산서가 한 줄도 없는 프로젝트는 뺀다. 읽기만 한다.
 */
export async function listBasis(year: number): Promise<BasisRow[]> {
  return rows<BasisRow>(
    `SELECT p.pro_num, p.project_name, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price, ${yearSql("p.")} AS proj_year
     FROM fone_project p
     WHERE (COALESCE(p.invoice_price, 0) <> 0 OR COALESCE(p.invoice_money, '') NOT IN ('', '[]'))
       AND (${yearSql("p.")} = ? OR p.invoice_date LIKE ? OR YEAR(p.project_edate) = ?)`,
    [year, `%${year}%`, year],
  );
}

/** 「대조표에 넣을 프로젝트 찾기」가 한 번에 보여 주는 건수 */
export const LEDGER_FIND_MAX = 20;

/**
 * 대조표에 넣을 프로젝트 찾기: 행사명·번호 일부. 그 해 대조표에 이미 있는 프로젝트는 빼고 20건까지.
 * 더 있는지 알 수 있게 한 건 더(21건까지) 돌려준다. 화면은 20건만 보여 주고 「더 있음」을 알린다.
 */
export async function findForLedger(year: number, q: string): Promise<LedgerRow[]> {
  return rows<LedgerRow>(
    `SELECT NULL AS sales, NULL AS cost, '' AS memo, ${COLS}
     FROM fone_project p
     WHERE ${looseSql("p.project_name")} AND NOT EXISTS (SELECT 1 FROM app_ledger g WHERE g.pro_num = p.pro_num AND g.year = ?)
     ORDER BY ABS(COALESCE(${yearSql("p.")}, 0) - ?) ASC, p.pro_num DESC LIMIT ${LEDGER_FIND_MAX + 1}`,
    [looseOf(q), year, year],
  );
}

export type LedgerValue = { sales: number | null; cost: number | null; memo: string };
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

export async function deleteLedger(year: number, proNum: number) {
  return exec("DELETE FROM app_ledger WHERE year = ? AND pro_num = ?", [year, proNum]);
}
