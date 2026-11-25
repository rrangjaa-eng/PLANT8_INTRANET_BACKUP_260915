import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { accountComplete, joinAccount, parseAccount, type Account } from "../bankAccount";

/**
 * 업체·지급요청서의 은행·계좌번호·예금주 (사용자 결정 2026-11-25).
 * 옛 표(fone_partners.account_number, QUOTATION_PAYMENT.pay_account)는 한 칸이라 그대로 두고 나눈 값을 따로 둔다.
 *  - 옛 칸은 계속 「은행 계좌번호 예금주」 한 줄로 함께 적어, 옛 인트라넷·자동 가져오기와 모양이 같다.
 *  - 자동 가져오기는 app_ 표를 건드리지 않는다. 옛 인트라넷에서 업체 계좌가 바뀌어 들어오면(raw 가 달라지면)
 *    그 업체만 다시 나눈다(옛 인트라넷에서 고친 값이 더 새것이므로).
 */
let ready = false;
async function ensureTables(db: Db = pool()) {
  if (ready) return;
  await exec(
    `CREATE TABLE IF NOT EXISTS app_partner_account (
       partner_num INT NOT NULL PRIMARY KEY,
       bank VARCHAR(30) NOT NULL DEFAULT '',
       account_no VARCHAR(40) NOT NULL DEFAULT '',
       holder VARCHAR(100) NOT NULL DEFAULT '',
       raw VARCHAR(100) NULL,
       sure TINYINT NOT NULL DEFAULT 0,
       note VARCHAR(100) NOT NULL DEFAULT '',
       updated_at DATETIME NOT NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    [],
    db,
  );
  await exec(
    `CREATE TABLE IF NOT EXISTS app_payment_account (
       pay_num INT NOT NULL PRIMARY KEY,
       bank VARCHAR(30) NOT NULL DEFAULT '',
       account_no VARCHAR(40) NOT NULL DEFAULT '',
       holder VARCHAR(100) NOT NULL DEFAULT '',
       updated_at DATETIME NOT NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    [],
    db,
  );
  ready = true;
}

export type PartnerAccount = Account & { partner_num: number; raw: string | null; sure: number; note: string };

/**
 * 아직 나누지 않았거나, 옛 칸이 바뀐 업체를 나눠 저장한다. 업체 화면·지급요청서를 열 때 부르며 바뀐 것만 다룬다.
 * 반환: 이번에 새로 나눈 업체 수
 */
export async function syncPartnerAccounts(): Promise<number> {
  await ensureTables();
  const todo = await rows<{ num: number; account_number: string | null }>(
    `SELECT P.num, P.account_number FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
     WHERE A.partner_num IS NULL OR NOT (COALESCE(A.raw, '') <=> COALESCE(P.account_number, ''))`,
  );
  const now = nowKst();
  for (const p of todo) {
    const x = parseAccount(p.account_number);
    await exec(
      `INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE bank=VALUES(bank), account_no=VALUES(account_no), holder=VALUES(holder), raw=VALUES(raw), sure=VALUES(sure), note=VALUES(note), updated_at=VALUES(updated_at)`,
      [p.num, x.bank, x.account.slice(0, 40), x.holder.slice(0, 100), p.account_number ?? "", x.sure ? 1 : 0, x.note.slice(0, 100), now],
    );
  }
  // 지워진 업체의 나눈 값은 치운다
  if (todo.length) await exec("DELETE A FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num WHERE P.num IS NULL");
  return todo.length;
}

export async function partnerAccounts(nums: number[]): Promise<Map<number, PartnerAccount>> {
  await ensureTables();
  if (!nums.length) return new Map();
  const list = await rows<{ partner_num: number; bank: string; account_no: string; holder: string; raw: string | null; sure: number; note: string }>(
    `SELECT * FROM app_partner_account WHERE partner_num IN (${nums.map(() => "?").join(",")})`,
    nums,
  );
  return new Map(list.map((r) => [Number(r.partner_num), { partner_num: Number(r.partner_num), bank: r.bank, account: r.account_no, holder: r.holder, raw: r.raw, sure: r.sure, note: r.note }]));
}

/** 업체 저장 때: 세 칸을 따로 저장하고 옛 칸에는 한 줄로 */
export async function savePartnerAccount(partnerNum: number, a: Account, db: Db = pool()) {
  await ensureTables(db);
  const joined = joinAccount(a).slice(0, 100);
  await exec("UPDATE fone_partners SET account_number = ? WHERE num = ?", [joined, partnerNum], db);
  await exec(
    `INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,1,'',?)
     ON DUPLICATE KEY UPDATE bank=VALUES(bank), account_no=VALUES(account_no), holder=VALUES(holder), raw=VALUES(raw), sure=1, note='', updated_at=VALUES(updated_at)`,
    [partnerNum, a.bank, a.account, a.holder, joined, nowKst()],
    db,
  );
}

/** 지급요청서의 은행·계좌번호·예금주: 나눠 둔 값이 있으면 그것, 없으면(옛 자료) 한 칸을 나눠 보여 준다 */
export async function paymentAccount(payNum: number, payAccount: string | null): Promise<Account & { split: boolean }> {
  await ensureTables();
  const r = await one<{ bank: string; account_no: string; holder: string }>("SELECT bank, account_no, holder FROM app_payment_account WHERE pay_num = ?", [payNum]);
  if (r) return { bank: r.bank, account: r.account_no, holder: r.holder, split: true };
  const x = parseAccount(payAccount);
  return { bank: x.bank, account: x.account, holder: x.holder, split: false };
}

export async function savePaymentAccount(payNum: number, a: Account, db: Db = pool()) {
  await ensureTables(db);
  await exec(
    `INSERT INTO app_payment_account (pay_num, bank, account_no, holder, updated_at) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE bank=VALUES(bank), account_no=VALUES(account_no), holder=VALUES(holder), updated_at=VALUES(updated_at)`,
    [payNum, a.bank, a.account, a.holder, nowKst()],
    db,
  );
}

export const prepareAccounts = () => ensureTables();
export { accountComplete };
