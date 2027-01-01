import { exec, nowKst, pool, rows, type Db } from "../db";
import { teamName } from "../roles";
import { teamNameSql } from "../roleSql";
import { anyOf, looseIs, type Cond } from "../sort";

/**
 * 페이먼트가 어느 업체 등록(fone_partners.num)의 것인가 (app_payment_partner, sql/127).
 * 페이먼트에는 업체명 글자만 있어, 업체명을 바꾸면 예전 이름으로 올린 페이먼트를 그 업체와 잇지 못했다. 적힌 이름은 그대로 두고 번호를 따로 적는다.
 * 계좌 견주기·「계좌 바뀜」·찾기·쓰인 건수는 적힌 글자가 아니라 여기서 읽은 지금 업체명으로 한다. 번호가 없는 건은 예전처럼 적힌 이름이다.
 */

/** 이은 것이 아직 맞는가: 이을 때의 업체명이 지금 페이먼트에 적힌 글자와 같다. x: app_payment_partner, q: QUOTATION_PAYMENT 별칭 */
const freshSql = (x: string, q: string) => `BINARY ${x}.com_name <=> BINARY ${q}.com_name`;

type Named = { num: number; com_name: string | null };
/** 페이먼트마다 그 업체의 지금 이름(페이먼트 번호 → 업체명). 번호가 없거나 업체가 없어졌으면 페이먼트에 적힌 이름 */
export async function companyNow(pays: Named[], db: Db = pool()): Promise<Map<number, string>> {
  const out = new Map(pays.map((p) => [Number(p.num), teamName(p.com_name)]));
  if (!out.size) return out;
  for (const r of await rows<{ pay_num: number; company: string | null }>(
    `SELECT X.pay_num, P.company FROM app_payment_partner X JOIN QUOTATION_PAYMENT Q ON Q.num = X.pay_num AND ${freshSql("X", "Q")}
     JOIN fone_partners P ON P.num = X.partner_num WHERE X.pay_num IN (${[...out].map(() => "?").join(",")})`, [...out.keys()], db))
    if (teamName(r.company)) out.set(Number(r.pay_num), teamName(r.company));
  return out;
}
/** 페이먼트 하나의 지금 업체명 (요청서 화면) */
export const companyNowOf = async (p: Named, db: Db = pool()): Promise<string> => (await companyNow([p], db)).get(Number(p.num)) ?? "";

/** 지금 업체명이 조건(is)에 맞는 업체와 이어진 페이먼트. a: 페이먼트 표 별칭(점 포함) */
const linked = (a: string, is: Cond): Cond => ({
  sql: `EXISTS (SELECT 1 FROM app_payment_partner XP JOIN fone_partners PP ON PP.num = XP.partner_num WHERE XP.pay_num = ${a}num AND BINARY XP.com_name <=> BINARY ${a}com_name AND ${is.sql})`,
  params: is.params,
});
/** 업체명으로 페이먼트 찾기: 적힌 이름이나 지금 이름 가운데 하나에 들어 있으면 (목록의 업체명 칸·찾는 말) */
export const payPartnerLike = (v: string, a = "A."): Cond => anyOf([looseIs(`${a}com_name`, v), linked(a, looseIs("PP.company", v))]);
/** 이 업체의 페이먼트: 번호로 이은 것은 지금 이름이, 잇지 못한 것은 적힌 이름이 같으면 (업체 등록의 쓰인 건수와 그 목록) */
export function payPartnerIs(company: string, a = "A."): Cond {
  const same = (col: string): Cond => ({ sql: `${teamNameSql(col)} = ?`, params: [teamName(company)] });
  return anyOf([same(`${a}com_name`), linked(a, same("PP.company"))]);
}

/** 표로 붙여 세는 꼴: 지금 업체명은 PP.company 다. A: 페이먼트 표 (payments.paymentCounts) */
export const PAY_PARTNER_JOIN = `LEFT JOIN app_payment_partner XP ON XP.pay_num = A.num AND ${freshSql("XP", "A")} LEFT JOIN fone_partners PP ON PP.num = XP.partner_num`;

/** 이 업체명의 등록 가운데 페이먼트를 번호로 이어 둔 것이 있는 이름의 등록 번호들 (masters.partnersInUse) */
export async function linkedNames(companies: string[], db: Db = pool()): Promise<Set<number>> {
  const names = [...new Set(companies.map(teamName).filter(Boolean))];
  if (!names.length) return new Set();
  return new Set((await rows<{ num: number }>(
    `SELECT M.num FROM fone_partners M WHERE ${teamNameSql("M.company")} IN (
       SELECT ${teamNameSql("P.company")} FROM app_payment_partner X JOIN QUOTATION_PAYMENT Q ON Q.num = X.pay_num AND ${freshSql("X", "Q")} JOIN fone_partners P ON P.num = X.partner_num
       WHERE ${teamNameSql("P.company")} IN (${names.map(() => "?").join(",")}))`, names, db)).map((r) => Number(r.num)));
}

/** 페이먼트를 업체 등록에 잇는다 */
const link = (payNum: number, partnerNum: number, comName: string | null, db: Db) =>
  exec(
    `INSERT INTO app_payment_partner (pay_num, partner_num, com_name, updated_at) VALUES (?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE partner_num = new_row.partner_num, com_name = new_row.com_name, updated_at = new_row.updated_at`,
    [payNum, partnerNum, comName ?? "", nowKst()], db);

/**
 * 페이먼트를 저장하는 트랜잭션에서 부른다. 업체명이 그대로인 건은 이미 이은 번호를 지킨다: 그사이 업체명이 바뀌었으면 적힌 이름으로는 다시 찾지 못한다.
 * regs: 적힌 이름으로 찾은 등록(accounts.partnersByCompany), same: 입금 계좌가 그 등록의 계좌인가.
 * 입금 계좌가 같은 등록이 먼저다. 없으면 이미 이은 번호, 그것도 없으면 등록이 하나일 때만 잇는다(짐작하지 않는다. 이름으로 찾는 것은 그대로 된다)
 */
export async function savePaymentPartner<T extends { num: number }>(payNum: number, find: (company: string) => Promise<T[]>, same: (x: T) => boolean, db: Db) {
  const [p] = await rows<{ com_name: string | null; kept: number }>(
    `SELECT Q.com_name, EXISTS (SELECT 1 FROM app_payment_partner X JOIN fone_partners P ON P.num = X.partner_num WHERE X.pay_num = Q.num AND ${freshSql("X", "Q")}) kept
     FROM QUOTATION_PAYMENT Q WHERE Q.num = ?`, [payNum], db);
  if (!p) return;
  const regs = await find(teamName(p.com_name));
  const hit = regs.find(same) ?? (!Number(p.kept) && regs.length === 1 ? regs[0] : undefined);
  if (hit) await link(payNum, hit.num, p.com_name, db);
  else if (!Number(p.kept)) await exec("DELETE FROM app_payment_partner WHERE pay_num = ?", [payNum], db);
}

/** 이 이름으로 올렸는데 아직 잇지 않은 페이먼트를 모두 이 등록에 잇는다. 업체명을 바꾸는 저장이 바꾸기 바로 앞에, 이 이름의 다른 등록이 남지 않을 때만 부른다 */
export async function linkByName(partnerNum: number, company: string, db: Db) {
  const list = await rows<Named>(
    `SELECT Q.num, Q.com_name FROM QUOTATION_PAYMENT Q LEFT JOIN app_payment_partner X ON X.pay_num = Q.num AND ${freshSql("X", "Q")}
     WHERE X.pay_num IS NULL AND ${teamNameSql("Q.com_name")} = ?`, [teamName(company)], db);
  for (const p of list) await link(Number(p.num), partnerNum, p.com_name, db);
}

/** 업체 등록 하나를 지울 때: 이어 둔 페이먼트를 같은 업체명의 다른 등록(to)으로 옮긴다. 남는 등록이 없으면 푼다 */
export const moveLinks = (from: number, to: number | undefined, db: Db) =>
  to === undefined ? exec("DELETE FROM app_payment_partner WHERE partner_num = ?", [from], db)
    : exec("UPDATE app_payment_partner SET partner_num = ?, updated_at = ? WHERE partner_num = ?", [to, nowKst(), from], db);

/**
 * 예전 자료 잇기: 아직 잇지 않은 페이먼트 가운데 업체명이 정확히 한 등록과 맞는 것만 번호를 붙인다. 적힌 이름은 바꾸지 않는다.
 * 자동 가져오기가 한 회차를 끝낼 때와 db:migrate 때 부른다(accounts.syncPartnerAccounts 와 같은 자리). 업체가 없어졌거나 페이먼트의 업체명이 바뀐 것은 먼저 푼다.
 * oldDb: 예전 인트라넷 자료를 받은 DB(<DB>_aws). 병행 기간에 새 인트라넷에서만 업체명을 바꾸면 예전 인트라넷에서 들어오는 페이먼트에는 계속 예전 이름이 적히므로, 그쪽 이름으로도 찾는다.
 * 반환: 이번에 이은 수
 */
export async function linkPaymentPartners(oldDb?: string): Promise<number> {
  // 잠그지 않고 고른 뒤 한 건씩 지운다: 곧바로 지우면 견주는 옛 표까지 잠가 직원의 저장이 기다린다(syncMerge.tidyAfterMerge 의 run 과 같은 까닭)
  const off = `app_payment_partner X LEFT JOIN QUOTATION_PAYMENT Q ON Q.num = X.pay_num LEFT JOIN fone_partners P ON P.num = X.partner_num WHERE (P.num IS NULL OR Q.num IS NULL OR NOT ${freshSql("X", "Q")})`;
  for (const r of await rows<{ pay_num: number }>(`SELECT X.pay_num FROM ${off}`)) await exec(`DELETE X FROM ${off} AND X.pay_num = ?`, [r.pay_num]);
  const names = [`SELECT num, ${teamNameSql("company")} k FROM fone_partners`];
  if (oldDb) names.push(`SELECT O.num, ${teamNameSql("O.company")} k FROM \`${oldDb}\`.fone_partners O JOIN fone_partners L ON L.num = O.num`);
  const list = await rows<Named & { partner: number }>(
    `SELECT Q.num, Q.com_name, R.partner FROM QUOTATION_PAYMENT Q LEFT JOIN app_payment_partner X ON X.pay_num = Q.num
     JOIN (SELECT k, MIN(num) partner FROM (${names.join(" UNION ALL ")}) N WHERE k <> '' GROUP BY k HAVING COUNT(DISTINCT num) = 1) R ON R.k = ${teamNameSql("Q.com_name")}
     WHERE X.pay_num IS NULL`);
  let n = 0;
  // 읽은 뒤 직원이 저장하며 이었으면 그것을 둔다. 그사이 지워진 페이먼트에 붙은 것은 다음 회차가 푼다
  for (const p of list)
    n += (await exec("INSERT IGNORE INTO app_payment_partner (pay_num, partner_num, com_name, updated_at) SELECT num, ?, ?, ? FROM QUOTATION_PAYMENT WHERE num = ?", [p.partner, p.com_name ?? "", nowKst(), p.num])).affectedRows;
  return n;
}
