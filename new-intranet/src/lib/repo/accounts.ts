import { exec, nowKst, one, pool, rows, type Db } from "../db";
import { accountComplete, joinAccount, matchAccount, parseAccount, type Account, type AccountMatch } from "../bankAccount";
import { josa } from "../josa";
import { teamName } from "../roles";
import { teamNameSql } from "../roleSql";
import { parts } from "./paymentAudit";
import type { Payment } from "./payments";
import { PAY_CONTACT_MAX } from "../rules";
import { verOf } from "../ver";

/**
 * 업체·지급요청서의 은행·계좌번호·예금주.
 * 옛 표(fone_partners.account_number, QUOTATION_PAYMENT.pay_account)는 한 칸이라 그대로 두고 나눈 값을 따로 둔다.
 *  - 업체 계좌의 원본은 app_partner_account(은행·계좌번호·예금주) 하나다. 옛 칸에는 같은 값을 「은행 계좌번호 예금주」 한 줄로 함께 적어
 *    옛 인트라넷·자동 가져오기와 모양을 맞춘다(쓰는 곳은 savePartnerAccount 하나).
 *  - 예전 인트라넷에서 들어온 옛 칸을 나눠 넣는 곳은 자동 가져오기 한 곳이다(scripts/sync-job.ts 회차 끝, db:migrate).
 *    화면은 읽기만 한다(예전에는 업체·페이먼트 화면을 열 때 나눠 적었다).
 *  - 나눈 뒤에 옛 칸이 바뀌었으면(raw 가 다르면) 나눈 값은 낡은 것이라 읽을 때 쓰지 않는다. 다음 가져오기가 다시 나눈다.
 *  - 가져온 뒤 정리(없어진 요청서의 계좌 등)는 scripts/syncMerge.ts tidyAfterMerge 규칙대로다.
 */
export type PartnerAccount = Account & { partner_num: number; raw: string | null; sure: number; note: string };

/**
 * 나눠 둔 값(a: app_partner_account)이 지금 옛 칸(p: fone_partners)과 맞는가. 나눠 둔 값을 읽는 SQL 은 모두 이 조건을 단다(낡은 값으로 찾거나 거르지 않게).
 * 글자 그대로(BINARY) 견준다: 정렬 규칙으로 견주면 영문 예금주의 대소문자만 바뀐 것을 같다고 보아 다시 나누지 않았다
 */
export const accountFreshSql = (a: string, p: string) => `(BINARY COALESCE(${a}.raw, '') = BINARY COALESCE(${p}.account_number, ''))`;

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
     WHERE A.partner_num IS NULL OR NOT ${accountFreshSql("A", "P")}`,
  );
  const now = nowKst();
  let n = 0;
  for (const p of todo) if (await splitIfUnchanged(p.num, p.account_number, now)) n++;
  // 가져오기가 지운 업체의 나눈 값은 치운다 (이 시스템의 업체 삭제는 deletePartner 가 같은 트랜잭션에서 지운다).
  // 지운 업체는 todo 에 나오지 않으므로 todo 와 상관없이 늘 본다
  await exec("DELETE A FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num WHERE P.num IS NULL");
  return n;
}

/**
 * 읽어 둔 옛 칸(readRaw)으로 나눈 값을 적는다. 단, 쓰는 문장 안에서 다시 보아 옛 칸이 아직 그 값이고 나눈 값이 낡았을 때만 쓴다.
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
       WHERE P.num = ? AND BINARY COALESCE(P.account_number, '') = BINARY ?
         AND (A.partner_num IS NULL OR NOT ${accountFreshSql("A", "P")})
     ) AS x
     ON DUPLICATE KEY UPDATE bank=x.bank, account_no=x.account_no, holder=x.holder, raw=x.raw, sure=x.sure, note=x.note, updated_at=x.updated_at`,
    [x.bank, x.account_no, x.holder, readRaw ?? "", x.sure, x.note, now, partnerNum, readRaw ?? ""],
    db,
  );
  return r.affectedRows > 0;
}

type AccRow = { num: number; account_number: string | null; a_bank: string | null; a_no: string | null; a_holder: string | null; a_raw: string | null; a_sure: number | null; a_note: string | null; a_fresh: number | null };
/**
 * 업체 행(별칭 p)과 그 계좌를 한 문장으로 읽는 조각: accCols 를 SELECT 에, accJoin 을 FROM 뒤에 붙이고, 읽은 행은 splitAcc 로 가른다.
 * 업체와 계좌를 따로 읽으면 그 사이 저장된 것과 섞여, 바뀌기 전 업체에 바뀐 뒤 계좌가 붙었다(5차 검토 48).
 */
export const accCols = (p: string) =>
  `${p}.num, ${p}.account_number, PA.bank a_bank, PA.account_no a_no, PA.holder a_holder, PA.raw a_raw, PA.sure a_sure, PA.note a_note, ${accountFreshSql("PA", p)} a_fresh`;
export const accJoin = (p: string) => `LEFT JOIN app_partner_account PA ON PA.partner_num = ${p}.num`;
/**
 * 나눠 둔 값이 지금 옛 칸과 같으면 그것을, 아직 나누지 않았거나 그 뒤 예전 인트라넷이 옛 칸을 바꿨으면
 * 지금 옛 칸을 같은 규칙(parseAccount)으로 나눠 준다(DB에 쓰지 않는다. 다음 가져오기가 같은 값으로 나눠 적는다). row 는 계좌 칸을 뺀 업체 행
 */
export function splitAcc<T extends object>(r: T & AccRow): { row: T; acc: PartnerAccount } {
  const { a_bank, a_no, a_holder, a_raw, a_sure, a_note, a_fresh, ...row } = r;
  const partner_num = Number(r.num);
  if (a_bank !== null && Number(a_fresh) === 1)
    return { row: row as unknown as T, acc: { partner_num, bank: a_bank, account: a_no ?? "", holder: a_holder ?? "", raw: a_raw, sure: Number(a_sure ?? 0), note: a_note ?? "" } };
  const x = splitOf(r.account_number);
  return { row: row as unknown as T, acc: { partner_num, bank: x.bank, account: x.account_no, holder: x.holder, raw: r.account_number ?? "", sure: x.sure, note: x.note } };
}

/** 업체들의 은행·계좌번호·예금주 (splitAcc) */
export async function partnerAccounts(nums: number[], db: Db = pool()): Promise<Map<number, PartnerAccount>> {
  if (!nums.length) return new Map();
  const list = await rows<AccRow>(`SELECT ${accCols("P")} FROM fone_partners P ${accJoin("P")} WHERE P.num IN (${nums.map(() => "?").join(",")})`, nums, db);
  return new Map(list.map((r) => [Number(r.num), splitAcc(r).acc]));
}

/**
 * 입금 계좌로 쓸 수 있는 업체(별칭 p)인지 보는 SQL 조각. usableAccount 와 같은 답이다. 나눠 둔 값이 낡았거나 아직 없는 업체는 SQL 로 나눌 수 없어,
 * partnerAccounts 가 읽는 그대로 나눠 쓸 수 있는 번호를 미리 찾아 넣는다(가져오기 한 회차 사이에 바뀐 몇 곳뿐이다)
 */
export async function usablePartnerSql(p: string, db: Db = pool()): Promise<{ sql: string; params: unknown[] }> {
  const stale = await rows<{ num: number }>(
    `SELECT P.num FROM fone_partners P LEFT JOIN app_partner_account A ON A.partner_num = P.num
     WHERE COALESCE(P.account_number, '') <> '' AND (A.partner_num IS NULL OR NOT ${accountFreshSql("A", "P")})`, [], db);
  const nums = [...(await partnerAccounts(stale.map((r) => Number(r.num)), db)).values()].filter(usableAccount).map((x) => x.partner_num);
  const kept = `EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = ${p}.num AND ${accountFreshSql("X", p)} AND X.sure = 1 AND ${teamNameSql("X.bank")} <> '' AND ${teamNameSql("X.account_no")} <> '' AND ${teamNameSql("X.holder")} <> '')`;
  return nums.length ? { sql: `(${kept} OR ${p}.num IN (${nums.map(() => "?").join(",")}))`, params: nums } : { sql: kept, params: [] };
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

/**
 * 지급요청서의 은행·계좌번호·예금주: 나눠 둔 값이 있으면 그것, 없으면(옛 자료) 한 칸을 나눠 보여 준다.
 * sure: 사람이 세 칸으로 적었거나 옛 한 칸이 확실히 나뉨. 아니면 짐작한 번호(전화번호일 수도 있다)라 화면·인쇄는 원문(raw)을 보이고 복사 단추를 두지 않는다
 */
export function paymentAccount(p: Pick<Payment, "body_account" | "pay_account">): Account & { sure: boolean; raw: string } {
  const raw = (p.pay_account ?? "").trim();
  if (p.body_account) {
    const [bank = "", account = "", holder = ""] = parts(p.body_account);
    return { bank, account, holder, sure: true, raw };
  }
  const x = parseAccount(p.pay_account);
  return { bank: x.bank, account: x.account, holder: x.holder, sure: x.sure, raw };
}

export async function savePaymentAccount(payNum: number, a: Account, db: Db = pool()) {
  await exec(
    `INSERT INTO app_payment_account (pay_num, bank, account_no, holder, updated_at) VALUES (?,?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE bank=new_row.bank, account_no=new_row.account_no, holder=new_row.holder, updated_at=new_row.updated_at`,
    [payNum, a.bank, a.account, a.holder, nowKst()],
    db,
  );
}

/** 지급입금 계좌 한 건: 등록 업체의 담당자·연락처와 계좌 */
/** cut: 업체 등록의 담당자·연락처가 페이먼트 칸보다 길어 앞부분만 담았다 */
export type Payee = Account & { num: number; name: string; phone: string; cut: boolean };
/** 화면이 본 등록 계좌의 지문. 저장할 때 지금 것과 견준다(payments.savePayment). 사람이 적은 계좌가 아니라 업체 등록이 바뀌었는지만 본다 */
export const payeesVer = (payees: Payee[]) =>
  verOf({ list: JSON.stringify(payees.map((x) => [x.bank, x.account, x.holder].join("\n")).sort()) }, ["list"]);

/**
 * 「업체 등록 계좌」의 뜻은 이 함수 하나로 정한다(사용자 결정): 은행·계좌번호·예금주가 모두 있고
 * 사람이 확인한 계좌(sure=1)만 등록 계좌다. 예전 한 칸을 기계가 나눈 값 가운데 「확인 필요」는 업체 등록에서 확인·저장하기 전까지
 * 입금 계좌(payeesOf)으로도, 결재 화면의 「등록 계좌와 다름」「예금주 다름」 비교(registeredAccountCheck·accountMismatch)로도 쓰지 않는다.
 * (예전엔 비교만 확인 안 된 계좌까지 넣어, 「한빛(세금계산서 필요)」처럼 잘못 나뉜 예금주와 견줘 「예금주 다름」이 떴다.)
 */
export const usableAccount = (a: Pick<PartnerAccount, "bank" | "account" | "holder" | "sure"> | undefined): boolean =>
  !!a && Number(a.sure) === 1 && accountComplete(a);

type RegisteredPartner = { num: number; name: string; phone: string; stopped: boolean; acc: PartnerAccount };

/**
 * 업체들(이름)의 등록 업체와 그 계좌(나눈 값), 업체 번호 순. 입금 계좌·계좌 비교·미등록 업체 안내가 같이 쓰는 하나뿐인 읽기.
 * 열쇠는 넘긴 이름(teamName). 어느 이름과 같은 업체인지는 DB 가 정한다: JS 에서 다시 견주면 DB 는 같다고 찾은 「Café」·「Cafe」를 다르다고 보아 계좌를 못 찾았다.
 * 앞뒤 빈칸은 JS trim 과 같은 글자로 지우고 견준다(업체명 바꾸기·쓰인 줄 세기·같은 이름 막기의 copyIsSql 과 같은 규칙)
 */
async function partnersByCompany(companies: string[], db: Db = pool()): Promise<Map<string, RegisteredPartner[]>> {
  const names = [...new Set(companies.map(teamName).filter(Boolean))];
  const out = new Map<string, RegisteredPartner[]>();
  if (!names.length) return out;
  const list = await rows<AccRow & { hits: string; contact_name: string | null; contact_phone: string | null; contact_hphone: string | null; stopped: number }>(
    `SELECT /*+ NO_MERGE(P) */ CONCAT_WS(',', ${names.map((_, i) => `IF(P.k = ?, ${i}, NULL)`).join(", ")}) hits, P.contact_name, P.contact_phone, P.contact_hphone, ${accCols("P")},
       EXISTS (SELECT 1 FROM app_partner_info I WHERE I.partner_num = P.num AND I.off_at IS NOT NULL) AS stopped
     FROM (SELECT ${teamNameSql("company")} k, fone_partners.* FROM fone_partners WHERE ${teamNameSql("company")} IN (${names.map(() => "?").join(",")})) P ${accJoin("P")}
     ORDER BY P.num ASC`,
    [...names, ...names],
    db,
  );
  for (const r of list) {
    const x = { num: Number(r.num), name: r.contact_name ?? "", phone: r.contact_phone || r.contact_hphone || "", stopped: !!Number(r.stopped), acc: splitAcc(r).acc };
    for (const i of r.hits.split(",").map(Number)) out.set(names[i], [...(out.get(names[i]) ?? []), x]);
  }
  return out;
}

/** 업체등록에 없는 이름만 골라 준다. 페이먼트를 올릴 때 업체를 찾는 것(payeesOf)과 같은 읽기라 답이 어긋나지 않는다 */
export async function unregisteredCompanies(names: string[]): Promise<string[]> {
  const list = [...new Set(names.map(teamName).filter(Boolean))];
  const known = await partnersByCompany(list);
  return list.filter((n) => !known.has(n));
}

/** 업체들(이름)의 등록 계좌(usableAccount 인 것만) */
async function registeredAccounts(companies: string[]): Promise<Map<string, Account[]>> {
  const out = new Map<string, Account[]>();
  for (const [k, list] of await partnersByCompany(companies))
    out.set(k, list.filter((x) => usableAccount(x.acc)).map((x) => ({ bank: x.acc.bank, account: x.acc.account, holder: x.acc.holder })));
  return out;
}

const fit = (v: string) => v.trim().slice(0, PAY_CONTACT_MAX).trim();

/**
 * 업체 이름으로 등록된 업체와, 페이먼트 입금 계좌로 쓸 수 있는 계좌.
 * 입금 계좌 규칙의 하나뿐인 원본이다: 요청서 화면(고를 목록)과 저장(서버 확인)이 같이 쓴다 (예전엔 화면만 확인해 서버는 등록 계좌 없는 업체도 받았다).
 *  - 입금 계좌는 등록 계좌(usableAccount)만이다.
 *  - problem: 입금 계좌가 하나도 없을 때 사용자에게 보일 까닭(있으면 null)
 */
export async function payeesOf(company: string, db: Db = pool()): Promise<{ payees: Payee[]; problem: string | null }> {
  const co = teamName(company);
  const partners = (await partnersByCompany([co], db)).get(co) ?? [];
  const live = partners.filter((x) => !x.stopped);
  const waits = (x: RegisteredPartner) => !x.acc.sure && accountComplete(x.acc);
  // 사용 중인 등록의 계좌를 먼저 쓴다. 사용 중인 등록에 계좌가 없을 때만 사용 중지한 등록의 계좌로 낼 수 있게 둔다(이미 적힌 항목은 그대로 지급한다).
  // 예전엔 사용 중인 등록이 하나라도 있으면 그 계좌가 비어 있어도 중지한 등록의 계좌를 버려 페이먼트를 만들 수 없었다.
  // 사용 중인 등록에 확인만 남은 계좌가 있으면 중지한 계좌를 내밀지 않고 확인부터 하게 한다
  const now = live.filter((x) => usableAccount(x.acc));
  const from = now.length || live.some(waits) ? now : partners.filter((x) => usableAccount(x.acc));
  const payees = from.map((x) => ({ num: x.num, name: fit(x.name), phone: fit(x.phone), cut: [x.name, x.phone].some((v) => v.trim().length > PAY_CONTACT_MAX), bank: x.acc.bank, account: x.acc.account, holder: x.acc.holder }));
  if (payees.length) return { payees, problem: null };
  const unsure = partners.some(waits);
  const problem = !co
    ? "항목에 업체명이 없어 입금 계좌를 정할 수 없습니다. 항목의 업체명을 먼저 입력해 주세요."
    : unsure
    ? `업체 「${co}」의 계좌는 예전 자료를 자동으로 나눈 값이라 확인이 필요합니다. 「업체 등록」에서 은행·계좌번호·예금주를 확인하고 저장한 뒤 다시 눌러 주세요.`
    : partners.length
    ? `업체 「${co}」의 은행·계좌번호·예금주 가운데 비어 있는 칸이 있어 페이먼트를 만들 수 없습니다. 「업체 등록」에서 세 칸을 채운 뒤 다시 눌러 주세요.`
    : `「${co}」${josa(co, "은는")} 「업체 등록」에 없는 업체라 페이먼트를 만들 수 없습니다. 업체 등록에서 은행·계좌번호·예금주와 함께 등록한 뒤 다시 눌러 주세요.`;
  return { payees, problem };
}

/** 이 이름의 등록 가운데 num 말고 입금 계좌로 쓸 수 있는(usableAccount) 등록이 있는가 (업체 삭제가 마지막 계좌를 지우지 않게) */
export const otherUsable = async (company: string, num: number, db: Db): Promise<boolean> =>
  ((await partnersByCompany([company], db)).get(teamName(company)) ?? []).some((x) => x.num !== num && usableAccount(x.acc));

/**
 * 페이먼트의 입금 계좌를 그 업체 등록 계좌(usableAccount)와 견준다 (결재 화면의 「등록 계좌와 다름」「예금주 다름」, 판단은 bankAccount.matchAccount).
 * 등록 업체가 없거나 확인된 계좌가 없으면 registered 가 비어 있고 match 는 "differs"다.
 */
export async function registeredAccountCheck(company: string, acc: Account): Promise<{ registered: Account[]; match: AccountMatch | null }> {
  const registered = (await registeredAccounts([company])).get(teamName(company)) ?? [];
  return { registered, match: matchAccount(acc, registered) };
}

/**
 * 목록용: 입금 계좌가 업체 등록 계좌와 다른 페이먼트(번호 → "differs" 또는 "holder"). 결재 단추가 목록에도 있어 상세를 열지 않고 승인할 수 있으므로
 * 목록에도 같은 표시를 붙인다. 계좌번호가 비었거나 업체 이름이 빈 건은 견주지 않는다(따로 「계좌 미입력」으로 막힌다).
 * 나눠 둔 값이 없는 페이먼트(옛 자료)는 옛 한 칸을 나눠 견준다.
 */
export async function accountMismatch(pays: { num: number; com_name: string | null; pay_account: string | null }[]): Promise<Map<number, Exclude<AccountMatch, "same">>> {
  const list = pays.filter((p) => (p.com_name ?? "").trim());
  const out = new Map<number, Exclude<AccountMatch, "same">>();
  if (!list.length) return out;
  const nums = list.map((p) => Number(p.num));
  const split = await rows<{ pay_num: number; bank: string; account_no: string; holder: string }>(
    `SELECT pay_num, bank, account_no, holder FROM app_payment_account WHERE pay_num IN (${nums.map(() => "?").join(",")})`, nums);
  const payAcc = new Map(split.map((r) => [Number(r.pay_num), { bank: r.bank, account: r.account_no, holder: r.holder }]));
  const reg = await registeredAccounts(list.map((p) => p.com_name ?? ""));
  for (const p of list) {
    const acc = payAcc.get(Number(p.num)) ?? parseAccount(p.pay_account);
    const m = matchAccount(acc, reg.get(teamName(p.com_name)) ?? []);
    if (m === "differs" || m === "holder") out.set(Number(p.num), m);
  }
  return out;
}

export { accountComplete };
