import { exec, nowKst, one, rows, tx, type Db } from "../db";
import { FormError } from "../form";
import type { Member } from "../roles";
import { baseYearSql, yearSql } from "./extraTables";
import { lineSumSql } from "../rules";

/** 프로젝트 이월. 규칙은 lib/carryRules.ts */
export type Carry = { pro_num: number; to_year: number | null; kept_year: number | null; by_name: string; updated_at: string };

export async function getCarry(proNum: number): Promise<Carry | undefined> {
  return one<Carry>("SELECT pro_num, to_year, kept_year, by_name, updated_at FROM app_project_carry WHERE pro_num = ?", [proNum]);
}

/** 프로젝트가 목록·합계에 나오는 해 (이월됐으면 이월된 해, 아니면 행사 시작일의 해) */
export async function projectYearOf(proNum: number): Promise<number | null> {
  const r = await one<{ y: number | null }>(`SELECT ${yearSql("p.")} y FROM fone_project p WHERE p.pro_num = ?`, [proNum]);
  return r?.y ? Number(r.y) : null;
}

/** 이월을 적기 전에 프로젝트 행을 잠근다(삭제와 같은 행): 지우는 중에 바뀌거나, 지워진 프로젝트에 이월이 남지 않게 */
const holdProject = async (proNum: number, c: Db) => {
  if (!(await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c))) throw new FormError("그사이 삭제된 프로젝트입니다.");
};

/** 이월 확정(toYear) 또는 되돌리기(null). 「그 해에 둠」 표시는 함께 지운다 */
export async function setCarry(proNum: number, toYear: number | null, actor: Member, db?: Db): Promise<void> {
  if (!db) return tx((c) => setCarry(proNum, toYear, actor, c));
  await holdProject(proNum, db);
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,?,NULL,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE to_year = new_row.to_year, kept_year = NULL, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
    [proNum, toYear, actor.neo_id, actor.neo_name, nowKst()],
    db,
  );
}

/** 이월 후보에서 「그 해에 둠」(year) 또는 다시 후보로(null) */
export async function setKept(proNum: number, year: number | null, actor: Member) {
  await tx(async (c) => {
    await holdProject(proNum, c);
    await exec(
      `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,NULL,?,?,?,?) AS new_row
       ON DUPLICATE KEY UPDATE kept_year = new_row.kept_year, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
      [proNum, year, actor.neo_id, actor.neo_name, nowKst()],
      c,
    );
  });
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
 * 이월 후보 화면에 쓸 줄: 그 해(year)에 속한 견적 있는 프로젝트(후보인지는 화면이 그 해 말까지 발행한 계산서로 가린다),
 * 그리고 그 해를 지나 뒤 해로 이월된 것(두 해 연속 넘겨도 첫 해 화면에 「이월 확정」으로 남는다).
 * 프로젝트의 해는 목록과 같은 기준이다: 행사일이 없으면 번호 앞 두 자리의 해.
 */
export async function listCarry(year: number): Promise<CarryRow[]> {
  return rows<CarryRow>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price,
            COALESCE(s.expect_total, 0) AS expect_total, c.to_year, c.kept_year, c.by_name, c.updated_at
     FROM fone_project p
     LEFT JOIN (SELECT pro_num, ${lineSumSql("quo_expect")} expect_total FROM QUOTATION_LINE GROUP BY pro_num) s ON s.pro_num = p.pro_num
     LEFT JOIN app_project_carry c ON c.pro_num = p.pro_num
     WHERE (COALESCE(c.to_year, ${baseYearSql("p.")}) = ? AND COALESCE(s.expect_total, 0) > 0)
        OR (c.to_year > ? AND ${baseYearSql("p.")} <= ?)
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    [year, year, year],
  );
}
