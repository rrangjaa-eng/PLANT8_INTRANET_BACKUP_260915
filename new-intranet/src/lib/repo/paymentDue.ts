import { exec, nowKst, one, pool, type Db } from "../db";
import type { Member } from "../roles";

/**
 * 지급예정일: 관리팀이 승인요청이 올라온 지급요청에 날짜만 따로 저장하거나 승인하면서 적고, 승인 뒤에도 고친다.
 * 담당자는 지급요청 목록과 지급요청서에서 보기만 한다. 옛 표에는 칸이 없어 app_payment_due 에 둔다.
 */
export async function dueOf(payNum: number, db: Db = pool()): Promise<string> {
  return (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [payNum], db))?.d ?? "";
}

/** iso: "2026-12-10". 빈 값이면 지운다. */
export async function saveDue(payNum: number, iso: string, actor: Pick<Member, "neo_id">, db: Db = pool()) {
  if (!iso) {
    await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [payNum], db);
    return;
  }
  await exec(
    `INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE due_date = new_row.due_date, updated_by = new_row.updated_by, updated_at = new_row.updated_at`,
    [payNum, iso, actor.neo_id, nowKst()],
    db,
  );
}
