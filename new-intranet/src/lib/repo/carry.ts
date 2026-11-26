import { exec, nowKst, one, rows } from "../db";
import type { Member } from "../roles";
import { ensureExtraTables, yearSql } from "./extraTables";

/** 프로젝트 이월 (사용자 결정 2026-11-26). 규칙은 lib/carryRules.ts */
export type Carry = { pro_num: number; to_year: number | null; kept_year: number | null; by_name: string; updated_at: string };

export async function getCarry(proNum: number): Promise<Carry | undefined> {
  await ensureExtraTables();
  return one<Carry>("SELECT pro_num, to_year, kept_year, by_name, updated_at FROM app_project_carry WHERE pro_num = ?", [proNum]);
}

/** 프로젝트가 목록·합계에 나오는 해 (이월됐으면 이월된 해, 아니면 행사 시작일의 해) */
export async function projectYearOf(proNum: number): Promise<number | null> {
  await ensureExtraTables();
  const r = await one<{ y: number | null }>(`SELECT ${yearSql("p.")} y FROM fone_project p WHERE p.pro_num = ?`, [proNum]);
  return r?.y ? Number(r.y) : null;
}

/** 이월 확정(toYear) 또는 되돌리기(null). 「올해에 둠」 표시는 함께 지운다 */
export async function setCarry(proNum: number, toYear: number | null, actor: Member) {
  await ensureExtraTables();
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,?,NULL,?,?,?)
     ON DUPLICATE KEY UPDATE to_year = VALUES(to_year), kept_year = NULL, by_id = VALUES(by_id), by_name = VALUES(by_name), updated_at = VALUES(updated_at)`,
    [proNum, toYear, actor.neo_id, actor.neo_name, nowKst()],
  );
}

/** 이월 후보에서 「올해에 둠」(year) 또는 다시 후보로(null) */
export async function setKept(proNum: number, year: number | null, actor: Member) {
  await ensureExtraTables();
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,NULL,?,?,?,?)
     ON DUPLICATE KEY UPDATE kept_year = VALUES(kept_year), by_id = VALUES(by_id), by_name = VALUES(by_name), updated_at = VALUES(updated_at)`,
    [proNum, year, actor.neo_id, actor.neo_name, nowKst()],
  );
}

export type CarryRow = {
  pro_num: number;
  project_name: string | null;
  project_date: string | null;
  project_edate: string | null;
  invoice_money: string | null;
  invoice_date: string | null;
  invoice_price: number | null;
  expect_total: number;
  to_year: number | null;
  kept_year: number | null;
  by_name: string | null;
  updated_at: string | null;
};

/**
 * 이월 후보 화면의 줄: 그 해(year)에 속한 프로젝트 가운데 계산서 합계가 견적금액보다 적은 것(확인 전·올해에 둠),
 * 그리고 그 해에서 다음 해로 이월을 확정한 것.
 */
export async function listCarry(year: number): Promise<CarryRow[]> {
  await ensureExtraTables();
  return rows<CarryRow>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price,
            COALESCE(s.expect_total, 0) AS expect_total, c.to_year, c.kept_year, c.by_name, c.updated_at
     FROM fone_project p
     LEFT JOIN (SELECT pro_num, SUM(quo_expect) expect_total FROM QUOTATION_LINE GROUP BY pro_num) s ON s.pro_num = p.pro_num
     LEFT JOIN app_project_carry c ON c.pro_num = p.pro_num
     WHERE (COALESCE(c.to_year, YEAR(p.project_edate)) = ? AND COALESCE(p.invoice_price, 0) < COALESCE(s.expect_total, 0))
        OR (c.to_year = ? AND YEAR(p.project_edate) <= ?)
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    [year, year + 1, year],
  );
}
