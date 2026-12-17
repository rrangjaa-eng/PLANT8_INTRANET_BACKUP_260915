import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { accountComplete, joinAccount, parseAccount, type Account } from "../bankAccount";

/**
 * 업체·지급요청서의 은행·계좌번호·예금주.
 * 옛 표(fone_partners.account_number, QUOTATION_PAYMENT.pay_account)는 한 칸이라 그대로 두고 나눈 값을 따로 둔다.
 *  - 업체 계좌의 원본은 app_partner_account(은행·계좌번호·예금주) 하나다. 옛 칸에는 같은 값을 「은행 계좌번호 예금주」 한 줄로 함께 적어
 *    옛 인트라넷·자동 가져오기와 모양을 맞춘다(쓰는 곳은 savePartnerAccount 하나).
 *  - 예전 인트라넷에서 들어온 옛 칸을 나눠 넣는 곳은 자동 가져오기 한 곳이다(scripts/sync-job.ts 회차 끝, db:migrate).
 *    화면은 읽기만 한다(2026-12-17 G1-01: 예전에는 업체·페이먼트 화면을 열 때 나눠 적었다).
 *  - 나눈 뒤에 옛 칸이 바뀌었으면(raw 가 다르면) 나눈 값은 낡은 것이라 읽을 때 쓰지 않는다. 다음 가져오기가 다시 나눈다.
 *  - 가져온 뒤 정리(없어진 요청서의 계좌 등)는 scripts/syncMerge.ts tidyAfterMerge 규칙대로다.
 */
export type PartnerAccount = Account & { partner_num: number; raw: string | null; sure: number; note: string };

/** 옛 한 칸을 나눈 값(저장할 칸 길이에 맞춤). 가져오기가 적을 때와 화면이 읽을 때 같은 값이 되게 이 함수만 쓴다 */
function splitOf(raw: string | null) {
  const x = parseAccount(raw);
  return { bank: x.bank, account_no: x.account.slice(0, 40), holder: x.holder.slice(0, 100), sure: x.sure ? 1 : 0, note: x.note.slice(0, 100) };
}

/**
 * 아직 나누지 않았거나, 옛 칸이 바뀐 업체를 나눠 저장한다. 자동 가져오기가 한 회차를 끝낼 때와 db:migrate 때만 부른다(화면에서는 부르지 않는다).
 * 반환: 이번에 새로 나눈 업체 수
 */
export async function syncPartnerAccounts(): Promise<number> {
  const todo = await rows<{ num: number; account_number: string | null }>(
    `SELECT P.num, P.account_number FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
     WHERE A.partner_num IS NULL OR NOT (COALESCE(A.raw, '') <=> COALESCE(P.account_number, ''))`,
  );
  const now = nowKst();
  let n = 0;
  for (const p of todo) if (await splitIfUnchanged(p.num, p.account_number, now)) n++;
  // 지워진 업체의 나눈 값은 치운다
  if (todo.length) await exec("DELETE A FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num WHERE P.num IS NULL");
  return n;
}

/**
 * 읽어 둔 옛 칸(readRaw)으로 나눈 값을 적는다. 단, 쓰는 문장 안에서 다시 보아 옛 칸이 아직 그 값이고 나눈 값이 낡았을 때만 쓴다(X-09).
 * 목록을 읽은 뒤 직원이 업체 계좌를 고쳤으면(savePartnerAccount: 옛 칸과 나눈 값을 함께 바꿈) 쓰지 않는다.
 * 읽고 나서 따로 쓰면 그 사이 직원이 저장한 값을 읽은 옛 값으로 덮는다. 썼으면 true.
 */
export async function splitIfUnchanged(partnerNum: number, readRaw: string | null, now = nowKst(), db: Db = pool()): Promise<boolean> {
  const x = splitOf(readRaw);
  const r = await exec(
    `INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at)
     SELECT * FROM (
       SELECT P.num, ? bank, ? account_no, ? holder, ? raw, ? sure, ? note, ? updated_at
       FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
       WHERE P.num = ? AND COALESCE(P.account_number, '') <=> ?
         AND (A.partner_num IS NULL OR NOT (COALESCE(A.raw, '') <=> COALESCE(P.account_number, '')))
     ) AS x
     ON DUPLICATE KEY UPDATE bank=x.bank, account_no=x.account_no, holder=x.holder, raw=x.raw, sure=x.sure, note=x.note, updated_at=x.updated_at`,
    [x.bank, x.account_no, x.holder, readRaw ?? "", x.sure, x.note, now, partnerNum, readRaw ?? ""],
    db,
  );
  return r.affectedRows > 0;
}

/**
 * 업체들의 은행·계좌번호·예금주. 나눠 둔 값이 지금 옛 칸과 같으면 그것을, 아직 나누지 않았거나 그 뒤 예전 인트라넷이 옛 칸을 바꿨으면
 * 지금 옛 칸을 같은 규칙(parseAccount)으로 나눠 보여 준다(DB에 쓰지 않는다. 다음 가져오기가 같은 값으로 나눠 적는다).
 */
export async function partnerAccounts(nums: number[]): Promise<Map<number, PartnerAccount>> {
  if (!nums.length) return new Map();
  const list = await rows<{ num: number; account_number: string | null; bank: string | null; account_no: string | null; holder: string | null; raw: string | null; sure: number | null; note: string | null; fresh: number | null }>(
    `SELECT P.num, P.account_number, A.bank, A.account_no, A.holder, A.raw, A.sure, A.note,
            (COALESCE(A.raw, '') <=> COALESCE(P.account_number, '')) AS fresh
     FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
     WHERE P.num IN (${nums.map(() => "?").join(",")})`,
    nums,
  );
  return new Map(
    list.map((r) => {
      const n = Number(r.num);
      if (r.bank !== null && Number(r.fresh) === 1)
        return [n, { partner_num: n, bank: r.bank, account: r.account_no ?? "", holder: r.holder ?? "", raw: r.raw, sure: Number(r.sure ?? 0), note: r.note ?? "" }];
      const x = splitOf(r.account_number);
      return [n, { partner_num: n, bank: x.bank, account: x.account_no, holder: x.holder, raw: r.account_number ?? "", sure: x.sure, note: x.note }];
    }),
  );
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
