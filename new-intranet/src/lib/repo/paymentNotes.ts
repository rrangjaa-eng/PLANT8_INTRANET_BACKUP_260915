import { exec, nowKst, one, pool, rows, type Db } from "../db";

/**
 * 지급요청서의 지급희망일 사유.
 * 옛 표 QUOTATION_PAYMENT 에는 칸이 없어 따로 둔다. 자동 가져오기는 app_ 표를 건드리지 않는다.
 */
export async function dateReasonOf(payNum: number, db: Db = pool()): Promise<string> {
  return (await one<{ date_reason: string }>("SELECT date_reason FROM app_payment_note WHERE pay_num = ?", [payNum], db))?.date_reason ?? "";
}

export async function dateReasons(nums: number[]): Promise<Map<number, string>> {
  if (!nums.length) return new Map();
  const list = await rows<{ pay_num: number; date_reason: string }>(
    `SELECT pay_num, date_reason FROM app_payment_note WHERE date_reason <> '' AND pay_num IN (${nums.map(() => "?").join(",")})`,
    nums,
  );
  return new Map(list.map((r) => [Number(r.pay_num), r.date_reason]));
}

export async function saveDateReason(payNum: number, reason: string, db: Db = pool()) {
  await exec(
    `INSERT INTO app_payment_note (pay_num, date_reason, updated_at) VALUES (?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE date_reason = new_row.date_reason, updated_at = new_row.updated_at`,
    [payNum, reason.slice(0, 200), nowKst()],
    db,
  );
}

export async function deleteDateReason(payNum: number, db: Db = pool()) {
  await exec("DELETE FROM app_payment_note WHERE pay_num = ?", [payNum], db);
}
