import { exec, nowKst, one, pool, type Db } from "../db";
import type { Member } from "../roles";
import { ensureExtraTables } from "./extraTables";

/**
 * 지급예정일 (사용자 결정 2026-11-26): 관리팀이 지급요청을 승인하면서 적고, 승인 뒤에도 고친다.
 * 담당자는 지급요청 목록과 지급요청서에서 보기만 한다. 옛 표에는 칸이 없어 app_payment_due 에 둔다.
 */
export async function dueOf(payNum: number): Promise<string> {
  await ensureExtraTables();
  return (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [payNum]))?.d ?? "";
}

/** iso: "2026-12-10". 빈 값이면 지운다. 트랜잭션 안에서 부를 때는 ensureExtraTables 를 먼저 불러 둔다 */
export async function saveDue(payNum: number, iso: string, actor: Pick<Member, "neo_id">, db: Db = pool()) {
  if (db === pool()) await ensureExtraTables();
  if (!iso) {
    await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [payNum], db);
    return;
  }
  await exec(
    `INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE due_date = VALUES(due_date), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [payNum, iso, actor.neo_id, nowKst()],
    db,
  );
}
