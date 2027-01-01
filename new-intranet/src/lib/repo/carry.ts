import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { LIVE_SAVES } from "../audit";
import { FormError } from "../form";
import type { Member } from "../roles";
import { baseYearSql, yearSql } from "./extraTables";
import { lineSumSql } from "../rules";
import { parseDetail } from "../auditLabels";
import { invoiceItems, type InvoiceSource } from "../invoices";
import { advanceOf, baseYearOf, CARRY_FROM, carryBasis, carryGap, type ReserveUsed } from "../carryRules";
import { usesOf, withUses } from "./reserve";
import { showDate } from "../dates";

/** 프로젝트 이월. 규칙은 lib/carryRules.ts */
export type Carry = { pro_num: number; to_year: number | null; kept_year: number | null; by_name: string; updated_at: string };

export async function getCarry(proNum: number, db: Db = pool()): Promise<Carry | undefined> {
  return one<Carry>("SELECT pro_num, to_year, kept_year, by_name, updated_at FROM app_project_carry WHERE pro_num = ?", [proNum], db);
}

/** 변경 기록에 적는 이월 상태. 이월·되돌리기는 「이월 안 함」도 함께 지우므로 늘 두 칸을 함께 적는다 */
export const carryLog = (c: Carry | undefined) => ({ carry_year: c?.to_year ?? "", kept_year: c?.kept_year ?? "" });

type Decision = { to_year: number | null; kept_year: number | null; by_name: string | null; updated_at: string | null };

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
  fn: (c: Db, now: { carry: Carry | undefined; year: number | null; project_edate: string | null; project_name: string | null; /** 이 프로젝트에 쓴 리저브 */ reserve: ReserveUsed[] } & InvoiceSource) => Promise<T>,
): Promise<T> {
  return tx(async (c) => {
    const p = await one<{ project_edate: string | null; project_name: string | null } & InvoiceSource>("SELECT project_edate, project_name, invoice_money, invoice_date, invoice_price FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
    if (!p) throw new FormError("그사이 삭제된 프로젝트입니다.");
    return fn(c, { ...p, reserve: (await usesOf([proNum], c)).get(proNum) ?? [], carry: await getCarry(proNum, c), year: await projectYearOf(proNum, c) });
  });
}

/** 견적금액 합계 (이월 후보 화면의 expect_total 과 같은 식) */
export async function expectTotal(proNum: number, db: Db): Promise<number> {
  return Number((await one<{ n: number }>(`SELECT ${lineSumSql("quo_expect")} n FROM QUOTATION_LINE WHERE pro_num = ?`, [proNum], db))?.n ?? 0);
}

/** 이월 확정(toYear) 또는 되돌리기(null). 「그 해에 둠」 표시는 함께 지운다. db: 이미 프로젝트 행을 잠근 트랜잭션(withCarry·프로젝트 저장). 없으면 여기서 잠근다: 지워진 프로젝트에 이월만 남지 않게(setKept 도 같다) */
export async function setCarry(proNum: number, toYear: number | null, actor: Member, db?: Db): Promise<void> {
  if (!db) return withCarry(proNum, (c) => setCarry(proNum, toYear, actor, c));
  await exec(
    `INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?,?,NULL,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE to_year = new_row.to_year, kept_year = NULL, by_id = new_row.by_id, by_name = new_row.by_name, updated_at = new_row.updated_at`,
    [proNum, toYear, actor.neo_id, actor.neo_name, nowKst()],
    db,
  );
}

/** 이월 후보에서 「그 해에 둠」(year) 또는 다시 후보로(null) */
export async function setKept(proNum: number, year: number | null, actor: Member, db?: Db): Promise<void> {
  if (!db) return withCarry(proNum, (c) => setKept(proNum, year, actor, c));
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
  /** 이 프로젝트에 쓴 리저브(전환 전에는 빈 목록) */
  reserve: ReserveUsed[];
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
  const list = await rows<CarryRow>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate, p.invoice_money, p.invoice_date, p.invoice_price,
            COALESCE((SELECT ${lineSumSql("quo_expect", "l.")} FROM QUOTATION_LINE l WHERE l.pro_num = p.pro_num), 0) AS expect_total, c.to_year, c.kept_year, c.by_name, c.updated_at
     FROM fone_project p
     LEFT JOIN app_project_carry c ON c.pro_num = p.pro_num
     WHERE COALESCE(c.to_year, ${baseYearSql("p.")}) = ? OR (c.to_year > ? AND ${baseYearSql("p.")} <= ?)
     HAVING expect_total > 0 OR kept_year = ? OR to_year > ?
     ORDER BY p.project_edate ASC, p.pro_num ASC`,
    [year, year, year, year, year],
  );
  return withUses(list);
}

export type CarryState = "wait" | "carried" | "kept";
/** 이월 후보 화면의 한 줄: 저장된 프로젝트와, 그 해 기준으로 계산한 계산서 금액·상태 */
export type CarryItem = { r: CarryRow; state: CarryState; total: number; expect: number; left: number; reason: string; advance: number; basis: string; eventYear: number | null };

/** 그 해(year)의 이월 후보와 이미 정한 것. 화면의 표와 「처음 여는 해」(carryStartYear)가 같은 판단을 쓴다 */
export async function carryItems(year: number): Promise<CarryItem[]> {
  return (await listCarry(year)).map((r): CarryItem => {
    const inv = invoiceItems(r);
    const eventYear = baseYearOf(r.project_edate, r.project_name);
    // 그 해 말까지 발행한 금액만 센다 (다음 해 발행분을 미리 적어 두어도 후보에서 빠지지 않게). 수정 화면의 「미발행」과 같은 함수
    const expect = Number(r.expect_total ?? 0), reserve = r.reserve;
    const gap = carryGap(expect, inv, year, eventYear, reserve);
    const state: CarryState = r.to_year !== null && r.to_year > year ? "carried" : r.kept_year === year ? "kept" : "wait";
    // 보이는 글과 정렬이 같은 값을 쓴다
    const reason = gap.reason || (state === "kept" ? "" : "관리팀이 직접 이월");
    return { r, state, total: gap.issued, expect, left: gap.left, reason, basis: carryBasis(expect, inv, year, eventYear, reserve), eventYear, advance: advanceOf(inv, year + 1, eventYear) };
  })
    // 이미 정한 것(이월 확정·이월 안 함)은 계산서를 모두 발행한 뒤에도 남긴다: 빠지면 「미확인으로 되돌리기」를 누를 곳이 없다
    .filter((x) => x.state !== "wait" || x.left > 0);
}

/**
 * 이월 후보 화면이 처음 여는 해: 아직 정하지 않은 후보(미확인)가 남은 가장 최근의 지난해, 남은 것이 없으면 올해.
 * 이월은 해가 끝난 뒤 정하므로 올해의 후보는 세지 않는다(연초에 이제 시작한 행사만 보이는 화면으로 열렸다).
 */
export async function carryStartYear(thisYear: number): Promise<number> {
  for (let y = thisYear - 1; y >= CARRY_FROM; y--) if ((await carryItems(y)).some((x) => x.state === "wait")) return y;
  return Math.max(CARRY_FROM, thisYear);
}

/**
 * 그 해(year)에서 다음 해로 이월을 확정한 사람과 때. 표(app_project_carry)에는 마지막에 정한 사람만 있어,
 * 다음 해에 다른 사람이 「이월 안 함」을 하거나 한 해 더 넘기면 앞 해 화면의 확정자가 그 사람으로 바뀌었다(5차 검토 85). 그래서 변경 기록에서 읽는다(DB 되살리기로 사라진 저장은 뺀다).
 */
export async function carriedBy(proNums: number[], year: number): Promise<Map<number, { by_name: string; updated_at: string }>> {
  const out = new Map<number, { by_name: string; updated_at: string }>();
  if (!proNums.length) return out;
  const list = await rows<{ pro_num: number; actor_id: string; actor_name: string | null; created_at: string; detail: string }>(
    `SELECT pro_num, actor_id, actor_name, created_at, detail FROM app_audit_log WHERE pro_num IN (${proNums.map(() => "?").join(",")}) AND kind = 'project' AND detail LIKE '%"carry_year"%' AND ${LIVE_SAVES.sql} ORDER BY id`,
    [...proNums, ...LIVE_SAVES.params],
  );
  for (const r of list) {
    const [from, to] = parseDetail(r.detail).changes?.carry_year ?? [];
    // 되돌리기(2028 → 2027)도 2027 로 바뀌므로, 앞으로 넘긴 것만 확정이다
    if (Number(to) === year + 1 && Number(from) < year + 1) out.set(Number(r.pro_num), { by_name: r.actor_name || r.actor_id, updated_at: r.created_at });
  }
  return out;
}
