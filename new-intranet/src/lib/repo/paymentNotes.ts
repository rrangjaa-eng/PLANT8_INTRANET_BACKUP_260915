import { exec, nowKst, one, pool, rows, type Db } from "../db";

/**
 * 지급요청서의 지급희망일 사유 (사용자 결정 2026-11-25).
 * 옛 표 QUOTATION_PAYMENT 에는 칸이 없어 따로 둔다. 자동 가져오기는 app_ 표를 건드리지 않는다.
 * 배포 때 표 만들기를 빠뜨려도 되도록 처음 쓸 때 스스로 만든다.
 */
let ready = false;
async function ensureTable(db: Db = pool()) {
  if (ready) return;
  await exec(
    `CREATE TABLE IF NOT EXISTS app_payment_note (
       pay_num INT NOT NULL PRIMARY KEY,
       date_reason VARCHAR(200) NOT NULL DEFAULT '',
       updated_at DATETIME NOT NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    [],
    db,
  );
  ready = true;
}

export async function dateReasonOf(payNum: number): Promise<string> {
  await ensureTable();
  return (await one<{ date_reason: string }>("SELECT date_reason FROM app_payment_note WHERE pay_num = ?", [payNum]))?.date_reason ?? "";
}

export async function dateReasons(nums: number[]): Promise<Map<number, string>> {
  await ensureTable();
  if (!nums.length) return new Map();
  const list = await rows<{ pay_num: number; date_reason: string }>(
    `SELECT pay_num, date_reason FROM app_payment_note WHERE date_reason <> '' AND pay_num IN (${nums.map(() => "?").join(",")})`,
    nums,
  );
  return new Map(list.map((r) => [Number(r.pay_num), r.date_reason]));
}

export async function saveDateReason(payNum: number, reason: string, db: Db = pool()) {
  await ensureTable(db);
  await exec(
    `INSERT INTO app_payment_note (pay_num, date_reason, updated_at) VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE date_reason = VALUES(date_reason), updated_at = VALUES(updated_at)`,
    [payNum, reason.slice(0, 200), nowKst()],
    db,
  );
}

export async function deleteDateReason(payNum: number, db: Db = pool()) {
  await ensureTable(db);
  await exec("DELETE FROM app_payment_note WHERE pay_num = ?", [payNum], db);
}
