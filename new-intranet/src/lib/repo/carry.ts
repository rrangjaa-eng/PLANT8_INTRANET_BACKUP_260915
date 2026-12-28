import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { FormError } from "../form";
import type { Member } from "../roles";
import { baseYearSql, yearSql } from "./extraTables";
import { lineSumSql } from "../rules";
import { verOf } from "../ver";
import { showDate } from "../dates";

/** 프로젝트 이월. 규칙은 lib/carryRules.ts */
export type Carry = { pro_num: number; to_year: number | null; kept_year: number | null; by_name: string; updated_at: string };

export async function getCarry(proNum: number, db: Db = pool()): Promise<Carry | undefined> {
  return one<Carry>("SELECT pro_num, to_year, kept_year, by_name, updated_at FROM app_project_carry WHERE pro_num = ?", [proNum], db);
}

/**
 * 이월 결정의 지문: 화면이 보여 준 결정과 지금 결정이 같은지 본다. 누가 언제 정했는지까지 넣는다
 * (되돌렸다가 다시 정한 것도 다른 결정이다). 아직 아무도 정하지 않은 프로젝트(줄이 없음)도 빈 글자가 아닌 지문이 있다.
 */
const CARRY_VER = ["to_year", "kept_year", "by_name", "updated_at"];
type Decision = { to_year: number | null; kept_year: number | null; by_name: string | null; updated_at: string | null };
export const carryVer = (c: Decision | undefined): string => verOf(c ?? {}, CARRY_VER);

/** 지금 결정을 안내에 적는 말: 무엇으로, 누가, 언제 */
export function carryNow(c: Decision | undefined, year: number | null): string {
  const state = c?.kept_year && c.kept_year === year ? `${c.kept_year}년 「이월 안 함」` : c?.to_year ? `${c.to_year}년으로 「이월 확정」` : "「미확인」";
  return `지금은 ${state} 상태입니다${c?.by_name ? ` (마지막으로 정한 사람: ${c.by_name}, ${showDate(c.updated_at)})` : ""}.`;
}

/** 프로젝트가 목록·합계에 나오는 해 (이월됐으면 이월된 해, 아니면 행사 시작일의 해) */
export async function projectYearOf(proNum: number, db: Db = pool()): Promise<number | null> {
  const r = await one<{ y: number | null }>(`SELECT ${yearSql("p.")} y FROM fone_project p WHERE p.pro_num = ?`, [proNum], db);
  return r?.y ? Number(r.y) : null;
}

/**
 * 이월을 정하는 일(이월 확정·되돌리기·그 해에 둠)을 하는 하나뿐인 길: 프로젝트 행을 먼저 잠근 뒤 지금 이월을 읽어 fn 에 준다.
 * 프로젝트 저장(updateProject)도 같은 행을 먼저 잠그므로, 행사일 변경과 이월이 겹쳐도 늦은 쪽이 앞 사람이 정한 것을 보고 판단한다.
 * 예전엔 잠그기 전에 읽어, 그사이 확정된 이월을 못 보고 이월 표시가 남거나 두 번 넘어갔다(1차 검토 13).
 */
export async function withCarry<T>(
  proNum: number,
  fn: (c: Db, now: { carry: Carry | undefined; year: number | null; project_edate: string | null; project_name: string | null }) => Promise<T>,
): Promise<T> {
  return tx(async (c) => {
    const p = await one<{ project_edate: string | null; project_name: string | null }>("SELECT project_edate, project_name FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
    if (!p) throw new FormError("그사이 지워진 프로젝트입니다.");
    return fn(c, { ...p, carry: await getCarry(proNum, c), year: await projectYearOf(proNum, c) });
  });
}

/** 이월 확정(toYear) 또는 되돌리기(null). 「그 해에 둠」 표시는 함께 지운다 */
export async function setCarry(proNum: number, toYear: number | null, actor: Member, db: Db = pool()) {
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,?,NULL,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE to_year = new_row.to_year, kept_year = NULL, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
    [proNum, toYear, actor.neo_id, actor.neo_name, nowKst()],
    db,
  );
}

/** 이월 후보에서 「그 해에 둠」(year) 또는 다시 후보로(null) */
export async function setKept(proNum: number, year: number | null, actor: Member, db: Db = pool()) {
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,NULL,?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE kept_year = new_row.kept_year, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
    [proNum, year, actor.neo_id, actor.neo_name, nowKst()],
    db,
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
 * 이월 후보 화면에 쓸 줄: 그 해(year)에 속한 견적 있는 프로젝트(후보인지는 화면이 그 해 말까지 발행한 계산서로 가린다),
 * 「이월 안 함」으로 정한 것(뒤에 견적이 없어져도 되돌릴 수 있게),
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
     WHERE (COALESCE(c.to_year, ${baseYearSql("p.")}) = ? AND (COALESCE(s.expect_total, 0) > 0 OR c.kept_year = ?))
        OR (c.to_year > ? AND ${baseYearSql("p.")} <= ?)
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    [year, year, year, year],
  );
}
