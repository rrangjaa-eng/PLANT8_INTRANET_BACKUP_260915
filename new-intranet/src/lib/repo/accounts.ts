import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { accountComplete, joinAccount, parseAccount, type Account } from "../bankAccount";

/**
 * 업체·지급요청서의 은행·계좌번호·예금주.
 * 옛 표(fone_partners.account_number, QUOTATION_PAYMENT.pay_account)는 한 칸이라 그대로 두고 나눈 값을 따로 둔다.
 *  - 옛 칸은 계속 「은행 계좌번호 예금주」 한 줄로 함께 적어, 옛 인트라넷·자동 가져오기와 모양이 같다.
 *  - 자동 가져오기는 app_ 표에 값을 넣지 않고, 가져온 뒤 scripts/syncMerge.ts tidyAfterMerge 규칙대로 정리된다
 *    (없어진 요청서의 계좌, 예전 인트라넷에서 계좌를 정정한 요청서의 나눠 둔 계좌를 치운다).
 *  - 옛 인트라넷에서 업체 계좌가 바뀌어 들어오면(raw 가 달라지면) 그 업체만 다시 나눈다(옛 인트라넷에서 고친 값이 더 새것이므로).
 */
export type PartnerAccount = Account & { partner_num: number; raw: string | null; sure: number; note: string };

/**
 * 아직 나누지 않았거나, 옛 칸이 바뀐 업체를 나눠 저장한다. 업체 화면·지급요청서를 열 때 부르며 바뀐 것만 다룬다.
 * 반환: 이번에 새로 나눈 업체 수
 */
export async function syncPartnerAccounts(): Promise<number> {
  const todo = await rows<{ num: number; account_number: string | null }>(
    `SELECT P.num, P.account_number FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
     WHERE A.partner_num IS NULL OR NOT (COALESCE(A.raw, '') <=> COALESCE(P.account_number, ''))`,
  );
  const now = nowKst();
  for (const p of todo) {
    const x = parseAccount(p.account_number);
    await exec(
      `INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,?,?,?) AS new_row
       ON DUPLICATE KEY UPDATE bank=new_row.bank, account_no=new_row.account_no, holder=new_row.holder, raw=new_row.raw, sure=new_row.sure, note=new_row.note, updated_at=new_row.updated_at`,
      [p.num, x.bank, x.account.slice(0, 40), x.holder.slice(0, 100), p.account_number ?? "", x.sure ? 1 : 0, x.note.slice(0, 100), now],
    );
  }
  // 지워진 업체의 나눈 값은 치운다
  if (todo.length) await exec("DELETE A FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num WHERE P.num IS NULL");
  return todo.length;
}

export async function partnerAccounts(nums: number[]): Promise<Map<number, PartnerAccount>> {
  if (!nums.length) return new Map();
  const list = await rows<{ partner_num: number; bank: string; account_no: string; holder: string; raw: string | null; sure: number; note: string }>(
    // 나눈 뒤에 예전 인트라넷이 계좌 칸을 바꿨으면(raw 가 지금 칸과 다름) 나눈 값은 낡았다: 쓰지 않고 지금 칸을 나눠 본다
    `SELECT A.* FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num
     WHERE A.partner_num IN (${nums.map(() => "?").join(",")}) AND COALESCE(A.raw, '') <=> COALESCE(P.account_number, '')`,
    nums,
  );
  return new Map(list.map((r) => [Number(r.partner_num), { partner_num: Number(r.partner_num), bank: r.bank, account: r.account_no, holder: r.holder, raw: r.raw, sure: r.sure, note: r.note }]));
}

/** 업체 저장 때: 세 칸을 따로 저장하고 옛 칸에는 한 줄로 */
export async function savePartnerAccount(partnerNum: number, a: Account, db: Db = pool()) {
  const joined = joinAccount(a).slice(0, 100);
  await exec("UPDATE fone_partners SET account_number = ? WHERE num = ?", [joined, partnerNum], db);
  await exec(
    `INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,1,'',?) AS new_row
     ON DUPLICATE KEY UPDATE bank=new_row.bank, account_no=new_row.account_no, holder=new_row.holder, raw=new_row.raw, sure=1, note='', updated_at=new_row.updated_at`,
    [partnerNum, a.bank, a.account, a.holder, joined, nowKst()],
    db,
  );
}

/** 지급요청서의 은행·계좌번호·예금주: 나눠 둔 값이 있으면 그것, 없으면(옛 자료) 한 칸을 나눠 보여 준다 */
export async function paymentAccount(payNum: number, payAccount: string | null): Promise<Account & { split: boolean }> {
  const r = await one<{ bank: string; account_no: string; holder: string }>("SELECT bank, account_no, holder FROM app_payment_account WHERE pay_num = ?", [payNum]);
  if (r) return { bank: r.bank, account: r.account_no, holder: r.holder, split: true };
  const x = parseAccount(payAccount);
  return { bank: x.bank, account: x.account, holder: x.holder, split: false };
}

export async function savePaymentAccount(payNum: number, a: Account, db: Db = pool()) {
  await exec(
    `INSERT INTO app_payment_account (pay_num, bank, account_no, holder, updated_at) VALUES (?,?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE bank=new_row.bank, account_no=new_row.account_no, holder=new_row.holder, updated_at=new_row.updated_at`,
    [payNum, a.bank, a.account, a.holder, nowKst()],
    db,
  );
}

/**
 * 페이먼트의 받을 계좌가 그 업체로 등록된 계좌 가운데 하나와 같은가 (결재 화면에 「등록 계좌와 다름」 표시).
 * 계좌번호의 숫자만 견준다. 나눠 둔 값이 없는 업체는 예전 한 칸을 나눠 본다. 등록 업체가 없으면 registered 가 비어 있다.
 */
export async function registeredAccountCheck(company: string, acc: Account): Promise<{ registered: Account[]; same: boolean }> {
  const partners = company.trim() ? await rows<{ num: number; account_number: string | null }>("SELECT num, account_number FROM fone_partners WHERE company = ?", [company.trim()]) : [];
  const split = await partnerAccounts(partners.map((x) => Number(x.num)));
  const registered = partners
    .map((x) => split.get(Number(x.num)) ?? { ...parseAccount(x.account_number) })
    .filter((a) => a.account.replace(/\D/g, ""))
    .map((a) => ({ bank: a.bank, account: a.account, holder: a.holder }));
  const digits = acc.account.replace(/\D/g, "");
  return { registered, same: !!digits && registered.some((a) => a.account.replace(/\D/g, "") === digits) };
}

const digitsOf = (v: string | null | undefined) => String(v ?? "").replace(/\D/g, "");

/**
 * 목록용: 받을 계좌가 업체 등록 계좌 어느 것과도 다른 페이먼트 번호. 결재 단추가 목록에도 있어 상세를 열지 않고 승인할 수 있으므로
 * 목록에도 같은 표시를 붙인다. 계좌번호가 비었거나 업체 이름이 빈 건은 견주지 않는다(따로 「계좌 미입력」으로 막힌다).
 */
export async function accountMismatch(pays: { num: number; com_name: string | null; pay_account: string | null }[]): Promise<Set<number>> {
  const list = pays.filter((p) => (p.com_name ?? "").trim());
  if (!list.length) return new Set();
  const nums = list.map((p) => Number(p.num));
  const split = await rows<{ pay_num: number; account_no: string }>(`SELECT pay_num, account_no FROM app_payment_account WHERE pay_num IN (${nums.map(() => "?").join(",")})`, nums);
  const payDigits = new Map(split.map((r) => [Number(r.pay_num), digitsOf(r.account_no)]));
  const companies = [...new Set(list.map((p) => (p.com_name ?? "").trim()))];
  const partners = await rows<{ company: string; account_number: string | null; account_no: string | null }>(
    `SELECT P.company, P.account_number, A.account_no FROM fone_partners P
       LEFT JOIN app_partner_account A ON A.partner_num = P.num AND COALESCE(A.raw, '') <=> COALESCE(P.account_number, '')
     WHERE P.company IN (${companies.map(() => "?").join(",")})`,
    companies,
  );
  const reg = new Map<string, Set<string>>();
  for (const x of partners) {
    const d = digitsOf(x.account_no ?? parseAccount(x.account_number).account);
    if (!d) continue;
    // 업체는 SQL 이 대소문자를 가리지 않고 찾으므로 여기서도 가리지 않는다
    const k = (x.company ?? "").trim().toLowerCase();
    if (!reg.has(k)) reg.set(k, new Set());
    reg.get(k)!.add(d);
  }
  const out = new Set<number>();
  for (const p of list) {
    const d = payDigits.get(Number(p.num)) ?? digitsOf(parseAccount(p.pay_account).account);
    if (d && !reg.get((p.com_name ?? "").trim().toLowerCase())?.has(d)) out.add(Number(p.num));
  }
  return out;
}

export { accountComplete };
