import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { josa } from "../josa";
import { FormError } from "../form";
import { yesSql } from "../flags";
import { looseOf, looseSql, orderSql, sqlText, tightOf, tightSql, type Sort } from "../sort";
import { cardLineSql, lineFreeSql } from "../rules";
import { teamName } from "../roles";
import { teamNameSql } from "../roleSql";
import { CATE1_ETC, isFreeCate2 } from "../cateRules";
import { lockFresh } from "../fresh";
import { companyInSql, partnerAccounts, savePartnerAccount, unregisteredCompanies } from "./accounts";
import type { Account } from "../bankAccount";
import type { PoolConnection } from "mysql2/promise";

/**
 * 다른 자료가 가리키는 기준 자료(분류·클라이언트·카드)를 지우는 하나뿐인 방법.
 * 예전엔 「쓰는 곳 세기」와 지우기가 따로 돌아, 센 뒤 지우기 전에 누가 그 분류로 줄을 저장하면 없는 분류를 가리키는 줄이 남았다.
 * 이제 지울 행을 FOR UPDATE 로 잠근 뒤 같은 연결로 다시 세고(why: 남은 곳이 있으면 안내 문구), 없을 때만 지운다.
 * 저장 쪽(resolveCategory·holdCard·holdClient·insertCate2)은 같은 행을 FOR SHARE 로 잡으므로 둘 중 늦은 쪽이 먼저 끝난 쪽을 보고 멈춘다.
 * 세기가 잠금을 얻은 뒤 커밋된 자료를 보도록 READ COMMITTED 로 연다. 돌려주는 값: 지웠으면 true, 그사이 이미 지워졌으면 false
 * why·gone 은 잠근 뒤 읽은 행을 받는다. 화면을 열 때 읽은 행으로 세면, 그사이 코드·카드번호가 바뀐 것을 옛 번호로 세어 「쓰는 곳 0건」으로 지우고,
 * 변경 기록에는 지운 내용이 아니라 고치기 전 내용이 남는다. gone: 같은 트랜잭션에서 할 일(변경 기록)
 */
export type InUse<T> = (c: Db, now: T) => Promise<string>;
export type Gone<T> = (c: Db, before: T) => Promise<unknown>;
async function deleteUnused<T extends object>(row: { from: string; id: unknown }, why: InUse<T>, del: (c: Db) => Promise<unknown>, gone?: Gone<T>): Promise<boolean> {
  return tx(async (c) => {
    const now = await one<T>(`SELECT * FROM ${row.from} = ? FOR UPDATE`, [row.id], c);
    if (!now) return false;
    const note = await why(c, now);
    if (note) throw new FormError(note);
    await del(c);
    if (gone) await gone(c, now);
    return true;
  }, undefined, { readCommitted: true });
}

/**
 * 잠긴 프로젝트(rules.projectLocked: 관리팀 또는 대표 승인)인지 보는 SQL 조각. key 는 프로젝트 번호 칸.
 * 업체 이름·카드 번호·분류 이름을 바꿀 때 승인된 줄을 건드리지 않는 조건을 셋 다 이것으로 맞춘다.
 */
const lockedProject = (key: string) =>
  `EXISTS (SELECT 1 FROM fone_project LP WHERE LP.pro_num = ${key} AND (${yesSql("LP.confirm_admin")} OR ${yesSql("LP.confirm_ceo")}))`;

/**
 * 이름이 글자로 복사돼 있는 곳 하나: 표·이름 칸·프로젝트 번호 칸과 덧붙일 조건.
 * 업체·카드·분류 이름은 줄·카드 내역에 번호 대신 글자로 복사돼 있어(옛 표 구조), 원본 이름을 바꾸면 복사본도 바꿔야 한다.
 * 번호로 잇기는 전환 뒤에 한다. 그때까지 바꾸기는 모두 renameCopies 하나로, 같은 잠금 규칙으로 한다.
 */
type CopyAt = { table: string; col: string; pro: string; where?: string; params?: unknown[] };

/**
 * 복사된 이름 from → to (원본 저장과 같은 트랜잭션 c 에서 부른다). 앞뒤 공백만 다른 값도 같은 이름으로 본다.
 * 관리팀·대표 승인이 끝난(잠긴) 프로젝트의 것은 그대로 둔다: 승인된 문서는 다시 뽑아도 그때와 같아야 한다.
 * 돌려주는 값: moved = 바꾼 건수, locked = 잠긴 프로젝트라 그대로 둔 건수
 */
/** 복사된 이름 칸(col)이 이 이름인가: renameCopies 와 건수 세기(cardUseCount)가 같은 비교를 쓴다. 앞뒤 빈칸·탭은 무시 */
const copyIsSql = (col: string) => `${teamNameSql(col)} = ?`;

/**
 * 원본 이름·코드를 바꾸며 복사본도 바꾸는 트랜잭션(updateClient·updatePartner·updateCard·renameCate1·updateCate2)의 격리 수준.
 * 복사본 바꾸기는 색인 없는 칸(이름 글자)으로 견적 줄·카드 사용·프로젝트 표를 훑는다. REPEATABLE READ 에서는 훑은 행 전부와
 * 잠긴 프로젝트를 보는 하위 질의의 프로젝트 행까지 잠가, 이름 하나 바꾸는 동안 모든 저장이 기다리고 아무 저장과도 교착이 났다.
 * READ COMMITTED 에서는 조건에 맞는 행만 잠그고(맞지 않는 행은 남이 잠갔어도 기다리지 않는다) 하위 질의는 잠그지 않는다.
 * 원본 행은 복사본보다 먼저 잠근다(잠그는 차례의 예외): 그래야 그 원본을 고르는 저장이 기다렸다가 새 이름으로 적는다.
 * 같은 원본을 쓰는 저장과 정확히 겹쳐 교착이 나면 되돌려진 쪽을 tx 가 바로 한 번 다시 하므로 둘 다 저장된다(tests/lock-breadth.test.ts 가 겹쳐 본다).
 */
const RENAME_TX = { readCommitted: true };

async function renameCopies(from: string, to: string, at: CopyAt[], c: Db): Promise<{ moved: number; locked: number }> {
  const old = teamName(from);
  const out = { moved: 0, locked: 0 };
  if (!old || old === to.trim()) return out;
  for (const x of at) {
    const cond = `${copyIsSql(`${x.table}.${x.col}`)}${x.where ? ` AND ${x.where}` : ""}`;
    const args = [old, ...(x.params ?? [])];
    out.moved += (await exec(`UPDATE ${x.table} SET ${x.col} = ? WHERE ${cond} AND NOT ${lockedProject(`${x.table}.${x.pro}`)}`, [to, ...args], c)).affectedRows;
    out.locked += Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${x.table} WHERE ${cond} AND ${lockedProject(`${x.table}.${x.pro}`)}`, args, c))?.n ?? 0);
  }
  return out;
}

/**
 * 저장이 고른 기준 자료 행 하나를 FOR SHARE 로 잡는다(holdClient·holdCard).
 * 잠그지 않고 번호를 찾은 뒤 번호(PK)로 잡고 조건을 다시 본다. 예전엔 조건(코드·앞뒤 빈칸을 뗀 카드번호)으로 바로 잡아 색인 없는 표 전체 행을 잡았고,
 * 그래서 아무 클라이언트·카드 수정이 아무 프로젝트·카드 사용 저장과 서로 기다렸다. 보조 색인으로 잡으면 지우기(deleteUnused: 번호로 잠근 뒤 지움)와
 * 잠그는 차례가 엇갈려 서로 기다리므로, 지우기·수정과 같은 번호(PK)로 잡는다. 그사이 지워졌거나 코드·번호가 바뀌었으면 undefined
 */
async function holdByNum<T = { num: number }>(c: Db, table: "fone_client" | "fone_card", cols: string, where: string, params: unknown[]): Promise<T | undefined> {
  const found = await one<{ num: number }>(`SELECT num FROM ${table} WHERE ${where} ORDER BY num ASC LIMIT 1`, params, c);
  if (!found) return undefined;
  return one<T>(`SELECT ${cols} FROM ${table} WHERE num = ? AND ${where} FOR SHARE`, [found.num, ...params], c);
}

/* ───── 클라이언트 fone_client ───── */
export type Client = { num: number; partner_name: string | null; partner_id: string | null };

export const CLIENT_SORT: Record<string, string> = { name: sqlText("c.partner_name"), code: sqlText("c.partner_id"), projects: "projects" };

export const listClients = (q = "", sort?: Sort) =>
  rows<Client & { projects: number }>(
    `SELECT c.num, c.partner_name, c.partner_id,
            (SELECT COUNT(*) FROM fone_project p WHERE p.client = c.partner_id) AS projects
     FROM fone_client c WHERE (? = '' OR ${looseSql("c.partner_name")} OR ${looseSql("c.partner_id")}) ORDER BY ${orderSql(sort, CLIENT_SORT, "c.num DESC")}`,
    [q, looseOf(q), looseOf(q)],
  );
export const getClient = (num: number, db: Db = pool()) => one<Client>("SELECT * FROM fone_client WHERE num = ?", [num], db);
/**
 * 클라이언트 이름·코드를 적는 저장은 한 번에 하나씩 한다. 겹치는지 보는 것과 적는 것을 따로 하면 두 사람이 같은 클라이언트를
 * 동시에 등록할 때 둘 다 「없음」을 보고 둘 다 적는다(표에는 이름·코드의 겹침을 막는 제약이 없다).
 */
const CLIENT_LOCK = { name: "plant8_client", busy: () => new FormError("다른 사람이 클라이언트를 저장하고 있습니다. 잠시 뒤 다시 저장해 주세요.") };
async function checkClientTaken(num: number, name: string, code: string, c: Db) {
  const dup = await one<Client>("SELECT * FROM fone_client WHERE partner_id = ? AND num <> ? ORDER BY num ASC LIMIT 1", [code, num], c);
  if (dup) throw new FormError(`코드 「${code}」${josa(code, "은는")} 이미 「${dup.partner_name ?? ""}」${josa(String(dup.partner_name ?? ""), "이가")} 쓰고 있습니다. 다른 코드를 적어 주세요.`);
  // 이름은 새로 등록할 때만 본다(고칠 때는 코드만 바뀐다). 빈칸을 뺀 이름이 같으면 같은 클라이언트다
  const sameName = num ? undefined : await one<Client>(`SELECT * FROM fone_client WHERE ${tightSql("partner_name")} = ? ORDER BY num ASC LIMIT 1`, [tightOf(name)], c);
  if (sameName) throw new FormError(`「${name}」${josa(name, "은는")} 이미 등록된 클라이언트입니다 (코드 ${sameName.partner_id ?? "없음"}). 목록에서 찾아 써 주세요.`);
}
/** 새 클라이언트. 두 번 눌림 방지 표가 같은 트랜잭션에 적힌다(once.ts) */
export const insertClient = (name: string, id: string, alsoDo?: (c: PoolConnection, num: number) => Promise<unknown>) =>
  tx(async (c) => {
    await checkClientTaken(0, name, id, c);
    const r = await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, id], c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r;
  }, CLIENT_LOCK);
export const clientByCode = (code: string) => one<Client>("SELECT * FROM fone_client WHERE partner_id = ? ORDER BY num ASC LIMIT 1", [code]);
/**
 * 프로젝트를 저장하는 트랜잭션 안에서 고른 클라이언트 행을 FOR SHARE 로 잡고 지금 이름을 돌려준다.
 * 저장이 끝날 때까지 클라이언트 지우기(deleteUnused)가 기다리고, 지우기가 먼저 끝났으면 저장을 멈춘다.
 * 프로젝트의 client_kor 는 이 이름으로 적는다(화면 검사 때 읽은 이름이 그사이 바뀌어도 지금 이름으로).
 * keep: 고치는 프로젝트에 이미 적혀 있던 코드(옛 자료에 남은 코드는 그대로 둘 수 있다). 없으면 fallback 이름을 쓴다
 */
export async function holdClient(code: string, c: Db, keep?: { code?: string | null; name?: string | null }): Promise<string> {
  const hit = await holdByNum<{ partner_name: string | null }>(c, "fone_client", "partner_name", "partner_id = ?", [code]);
  if (hit) return hit.partner_name ?? "";
  if (keep && (keep.code ?? "") === code) return keep.name ?? "";
  throw new FormError("고른 클라이언트가 그사이 삭제되었습니다. 화면을 새로 불러와 다시 골라 주세요.");
}
/** 클라이언트 지문에 쓰는 칸 (수정 화면은 코드만 고치지만, 그사이 이름이 바뀐 것도 알린다) */
export const CLIENT_VER = ["partner_name", "partner_id"];

/**
 * 옛 화면처럼 수정 때는 이름을 바꾸지 않고 코드만 바꾼다. 프로젝트에 적힌 코드도 같이 바꿔 연결이 끊기지 않게 한다.
 * seen: 화면을 열 때의 지문(verOf(c, CLIENT_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh)
 */
export async function updateClient(
  num: number,
  seen: string,
  id: string,
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16) */
  alsoDo?: (c: PoolConnection, r: { moved: number; before: Client }) => Promise<unknown>,
): Promise<{ moved: number; before: Client }> {
  return tx(async (c) => {
    const cur = await lockFresh<Client>(c, { table: "fone_client", key: "num", id: num, seen, keys: CLIENT_VER, gone: "그사이 삭제된 클라이언트입니다." });
    await checkClientTaken(num, "", id, c);
    await exec("UPDATE fone_client SET partner_id = ? WHERE num = ?", [id, num], c);
    const r = { moved: await moveClientCode(cur, num, id, c), before: cur };
    if (alsoDo) await alsoDo(c, r);
    return r;
  }, CLIENT_LOCK, RENAME_TX);
}
/** 클라이언트 코드를 바꿀 때 프로젝트에 적힌 코드도 함께 바꾼다. 돌려주는 값: 바꾼 프로젝트 수 */
async function moveClientCode(cur: Client, num: number, id: string, c: Db): Promise<number> {
  const old = (cur.partner_id ?? "").trim();
  if (!old || old === id) return 0;
  // 코드 비교는 이름 복사본과 같은 copyIsSql(앞뒤 빈칸을 JS trim 과 같게 지움). 예전엔 = 로 견줘 「C01 」처럼 빈칸 붙은 옛 코드의 프로젝트는 연결이 끊겼다.
  // 코드는 복사본이 아니라 연결 열쇠라 renameCopies 와 달리 잠긴(승인 끝난) 프로젝트도 함께 바꾼다: 안 바꾸면 그 프로젝트는 어느 클라이언트에도 이어지지 않는다
  const others = await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_client WHERE ${copyIsSql("partner_id")} AND num <> ?`, [old, num], c);
  if (Number(others?.n ?? 0) > 0) return 0; // 같은 코드를 쓰는 다른 클라이언트가 있으면 프로젝트는 건드리지 않는다
  return (await exec(`UPDATE fone_project SET client = ? WHERE ${copyIsSql("client")}`, [id, old], c)).affectedRows;
}
export const clientProjectCount = async (code: string, db: Db = pool()) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project WHERE ${copyIsSql("client")}`, [teamName(code)], db))?.n ?? 0);
/** why: 아직 쓰는 곳이 있으면 안내 문구 (deleteUnused) */
export const deleteClient = (num: number, why: InUse<Client>, gone?: Gone<Client>) =>
  deleteUnused<Client>({ from: "fone_client WHERE num", id: num }, why, (c) => exec("DELETE FROM fone_client WHERE num = ?", [num], c), gone);

/* ───── 업체 fone_partners ───── */
export type Partner = {
  num: number;
  company: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_hphone: string | null;
  account_number: string | null;
};
export type PartnerInput = Omit<Partner, "num">;

/** 은행·예금주는 나눠 둔 표(app_partner_account)의 값으로 정렬한다. 빈 칸은 맨 뒤로 간다. */
export const PARTNER_SORT: Record<string, string> = {
  company: sqlText("P.company"),
  contact: sqlText("P.contact_name"),
  bank: `(SELECT ${sqlText("X.bank")} FROM app_partner_account X WHERE X.partner_num = P.num)`,
  holder: `(SELECT ${sqlText("X.holder")} FROM app_partner_account X WHERE X.partner_num = P.num)`,
};

/** 업체 찾기: 업체명·담당자·예금주 일부 (예금주는 나눠 둔 표의 값, 아직 못 나눈 옛 자료는 계좌 한 줄에서 찾는다) */
const PARTNER_FIND = `(? = '' OR ${looseSql("P.company")} OR ${looseSql("P.contact_name")}
  OR EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${looseSql("X.holder")})
  OR (NOT EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num) AND ${looseSql("P.account_number")}))`;
const partnerFind = (q: string) => [q, looseOf(q), looseOf(q), looseOf(q), looseOf(q)];

export const listPartners = (q = "", offset = 0, limit = 30, sort?: Sort) =>
  rows<Partner>(`SELECT P.* FROM fone_partners P WHERE ${PARTNER_FIND} ORDER BY ${orderSql(sort, PARTNER_SORT, "P.num DESC")} LIMIT ?, ?`, [
    ...partnerFind(q),
    offset,
    limit,
  ]);
export const countPartners = async (q = "") =>
  (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_partners P WHERE ${PARTNER_FIND}`, partnerFind(q)))?.n ?? 0;
/** 업체 한 곳과 나눈 계좌 세 칸. 수정 화면·지문·변경 기록이 모두 이 모습 하나를 쓴다 */
export type PartnerFull = Partner & { bank: string; account_no: string; holder: string };
/** 업체 행에 붙일 나눈 계좌 세 칸 (화면이 보여 주는 값과 같다) */
async function accountCols(num: number, db: Db) {
  const a = (await partnerAccounts([num], db)).get(num);
  return { bank: a?.bank ?? "", account_no: a?.account ?? "", holder: a?.holder ?? "" };
}
export async function getPartner(num: number, db: Db = pool()): Promise<PartnerFull | undefined> {
  const p = await one<Partner>("SELECT * FROM fone_partners WHERE num = ?", [num], db);
  return p && { ...p, ...(await accountCols(num, db)) };
}
/** 지급요청서의 예금주·계좌 자동 채움: 업체명이 정확히 같은 등록 업체 모두 (같은 이름이 여럿이면 화면에서 고르게 한다) */
export const partnersByCompany = (company: string) =>
  rows<Partner>(`SELECT * FROM fone_partners WHERE ${companyInSql(1)} ORDER BY num ASC`, [company.trim()]);
/** 적은 글자가 든 업체명 (업체명 칸의 고르기 목록). 짧은 이름부터 */
export const partnerNames = async (q: string, limit = 30) =>
  q.trim()
    ? [...new Set((await rows<{ company: string }>(
        `SELECT company FROM fone_partners WHERE company <> '' AND ${looseSql("company")} GROUP BY company ORDER BY CHAR_LENGTH(company), company LIMIT ?`,
        [looseOf(q), limit],
        // 옛 이름의 앞뒤 빈칸은 떼고 준다: 업체를 찾을 때도 보지 않는다
      )).map((r) => r.company.trim()))]
    : [];
/** 업체등록에 없는 이름만 (accounts.unregisteredCompanies: 입금 계좌를 찾는 것과 같은 견주기) */
export const unknownPartners = unregisteredCompanies;
/**
 * 업체 지문에 쓰는 칸: 수정 화면의 칸 전부. 계좌 세 칸은 나눈 값(app_partner_account)으로 견준다:
 * 한 줄 칸(account_number)은 100자에서 잘려, 긴 계좌는 뒤쪽 예금주만 바뀌면 지문이 같아 남이 고친 예금주를 말없이 덮었다(4차 검토 12).
 */
export const PARTNER_VER = ["company", "contact_name", "contact_phone", "contact_hphone", "account_number", "bank", "account_no", "holder"];

/**
 * 새 업체: 업체·계좌·변경 기록을 한 트랜잭션으로. 예전엔 업체만 생기고 계좌 저장이 끊기면
 * 계좌 없는 업체가 남고, 다시 저장하면 「같은 업체가 이미 있다」로 막혔다.
 * alsoDo: 같은 트랜잭션에서 할 일(변경 기록)
 */
export async function insertPartner(v: PartnerInput, acc: Account, alsoDo?: (c: PoolConnection, id: number) => Promise<unknown>): Promise<number> {
  return tx(async (c) => {
    const r = await exec(
      "INSERT INTO fone_partners (company, contact_name, contact_phone, contact_hphone, account_number) VALUES (?, ?, ?, ?, ?)",
      [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number],
      c,
    );
    await savePartnerAccount(r.insertId, acc, c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r.insertId;
  });
}
/**
 * 업체 수정. 업체명을 바꾸면, 아직 지급요청서를 쓰지 않은('페이먼트등록') 견적 줄의 업체명도 같이 바꿔
 * 자동 채움이 끊기지 않게 한다. (같은 이름의 등록 업체가 또 있으면 줄은 건드리지 않는다)
 * 반환: moved = 함께 바꾼 줄 수, locked = 승인이 끝난 프로젝트라 바꾸지 않고 둔 줄 수
 */
export async function updatePartner(
  num: number,
  /** 화면을 열 때의 지문(verOf(p, PARTNER_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh) */
  seen: string,
  v: PartnerInput,
  /** 계좌 세 칸: 업체 저장과 같은 트랜잭션에서 적는다 */
  acc: Account,
  /** 같은 트랜잭션에서 할 일(변경 기록). before = 잠가 읽은 저장 전 값 */
  alsoDo?: (c: PoolConnection, r: { before: PartnerFull; moved: number; locked: number }) => Promise<unknown>,
): Promise<{ moved: number; locked: number }> {
  return tx(async (c) => {
    const cur = await lockFresh<PartnerFull>(c, { table: "fone_partners", key: "num", id: num, seen, keys: PARTNER_VER, gone: "그사이 삭제된 업체입니다.", more: () => accountCols(num, c) });
    await exec(
      "UPDATE fone_partners SET company = ?, contact_name = ?, contact_phone = ?, contact_hphone = ?, account_number = ? WHERE num = ?",
      [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number, num],
      c,
    );
    await savePartnerAccount(num, acc, c);
    const old = (cur.company ?? "").trim();
    const neo = (v.company ?? "").trim();
    let out = { moved: 0, locked: 0 };
    const same = old && neo && old !== neo ? await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_partners WHERE ${copyIsSql("company")} AND num <> ?`, [old, num], c) : undefined;
    // 아직 아무 페이먼트에도 묶이지 않은 줄만(rules.isFreeLine 의 SQL 짝 lineFreeSql: 줄 상태 칸이 '페이먼트등록'으로 남은 묶인 옛 줄은 뺀다).
    // 잠긴 프로젝트의 줄은 renameCopies 가 그대로 둔다. 묶인 줄·잠긴 줄은 경영관리가 페이먼트 화면에서 업체명을 고친다
    if (same && Number(same.n ?? 0) === 0)
      out = await renameCopies(old, neo, [{ table: "QUOTATION_LINE", col: "quo_company", pro: "pro_num", where: lineFreeSql("QUOTATION_LINE.") }], c);
    if (alsoDo) await alsoDo(c, { before: cur, ...out });
    return out;
  }, undefined, RENAME_TX);
}
/** 이 업체명을 쓰는 견적 줄 수 (이름 비교는 renameCopies 와 같은 copyIsSql: 앞뒤 빈칸을 JS trim 과 같게 지운다) */
export const partnerLineCount = async (company: string, db: Db = pool()) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM QUOTATION_LINE WHERE ${copyIsSql("quo_company")}`, [teamName(company)], db))?.n ?? 0);
/**
 * 업체 삭제: 업체 행을 잠그고, 나눠 둔 계좌(app_partner_account)·업체 행·변경 기록(alsoDo)을 한 트랜잭션으로 지운다.
 * 예전엔 업체 행만 지우고 계좌는 남겨 두었다가 가져오기(syncPartnerAccounts)가 다른 일로 돌 때에야 치웠고, 변경 기록은 트랜잭션 밖이었다.
 * 반환: 지운 업체와 그 업체명을 쓰는 견적 줄 수. 그사이 지워졌으면 null.
 */
export async function deletePartner(
  num: number,
  alsoDo?: (c: PoolConnection, r: { before: PartnerFull; used: number }) => Promise<unknown>,
): Promise<{ before: PartnerFull; used: number } | null> {
  return tx(async (c) => {
    const row = await one<Partner>("SELECT * FROM fone_partners WHERE num = ? FOR UPDATE", [num], c);
    if (!row) return null;
    // 변경 기록만으로 되살릴 수 있게 나눈 계좌까지 담는다(지우기 전에 읽는다)
    const before: PartnerFull = { ...row, ...(await accountCols(num, c)) };
    const used = teamName(before.company) ? await partnerLineCount(before.company ?? "", c) : 0;
    await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [num], c);
    await exec("DELETE FROM fone_partners WHERE num = ?", [num], c);
    if (alsoDo) await alsoDo(c, { before, used });
    return { before, used };
  });
}

/* ───── 법인카드 fone_card ───── */
/** stopped: 사용 중지한 카드면 1 (app_card_off 에 줄이 있다). 중지한 카드는 사용 등록 화면의 카드 선택에서 빠지고, 사용 내역은 그대로 남는다. */
export type Card = { num: number; card_num: string | null; card_name: string | null; stopped: number };
export const CARD_MASTER_SORT: Record<string, string> = { name: sqlText("K.card_name"), num: sqlText("K.card_num"), stopped: "stopped" };
const CARD_SELECT = "SELECT K.num, K.card_num, K.card_name, (O.card_id IS NOT NULL) AS stopped FROM fone_card K LEFT JOIN app_card_off O ON O.card_id = K.num";
export const listCards = (sort?: Sort) => rows<Card>(`${CARD_SELECT} ORDER BY ${orderSql(sort, CARD_MASTER_SORT, "K.num ASC")}`);
export const getCard = (num: number, db: Db = pool()) => one<Card>(`${CARD_SELECT} WHERE K.num = ?`, [num], db);
/**
 * 새로 고를 수 있는 카드 (사용 중지한 카드는 뺀다). keep: 고치는 중인 내역에 이미 적힌 카드번호. 중지했더라도 그 내역에서는 그대로 둘 수 있다.
 * 고르는 칸(CardForm)과 서버 검사(stoppedCardNote)가 이 함수 하나를 쓴다. 관리 화면·검색 칸은 중지한 카드도 보이게 listCards 를 쓴다.
 */
export async function pickableCards(keep?: string | null): Promise<Card[]> {
  const k = (keep ?? "").trim();
  return (await listCards()).filter((c) => !Number(c.stopped) || (!!k && (c.card_num ?? "").trim() === k));
}
/** 고른 카드번호를 쓸 수 없으면 그 까닭, 쓸 수 있으면 "" (pickableCards 와 같은 규칙) */
export async function stoppedCardNote(cardNum: string, keep?: string | null): Promise<string> {
  const n = cardNum.trim();
  if ((await pickableCards(keep)).some((c) => (c.card_num ?? "").trim() === n)) return "";
  const off = (await listCards()).find((c) => (c.card_num ?? "").trim() === n);
  if (!off) return "사용한 카드를 골라 주세요.";
  return STOP_CARD(String(off.card_name ?? n));
}
const STOP_CARD = (name: string) => `「${name}」${josa(name, "은는")} 사용 중지한 카드입니다. 다른 카드를 골라 주세요.`;
/** 사용 중지(on=true)·다시 사용(on=false). 이미 그 상태면 false. */
export async function setCardOff(num: number, on: boolean, by: string, alsoDo?: OffDo): Promise<boolean> {
  return tx(async (c) => {
    // FOR UPDATE 인 까닭은 setCateOff 와 같다(저장은 holdCard)
    const now = await one<{ name: string | null }>("SELECT card_name name FROM fone_card WHERE num = ? FOR UPDATE", [num], c);
    if (!now) throw new FormError("그사이 삭제된 카드입니다.");
    const r = on
      ? await exec("INSERT IGNORE INTO app_card_off (card_id, off_at, off_by) VALUES (?, ?, ?)", [num, nowKst(), by], c)
      : await exec("DELETE FROM app_card_off WHERE card_id = ?", [num], c);
    if (r.affectedRows && alsoDo) await alsoDo(c, now.name ?? "");
    return r.affectedRows > 0;
  });
}
/** 사용 중지·다시 사용과 같은 트랜잭션에서 할 일(변경 기록). name: 잠근 뒤 읽은 이름(화면이 읽어 둔 이름은 그사이 바뀌었을 수 있다, 4차 검토 14와 같은 원인) */
type OffDo = (c: PoolConnection, name: string) => Promise<unknown>;
/**
 * 카드번호 겹침 검사 하나. 화면 저장 전에 한 번(바로 안내), 저장 트랜잭션 안에서 잠금을 잡고 한 번 더 부른다
 * (옛 표에는 유일 조건을 걸 수 없어(전환 뒤) 동시에 저장하면 둘 다 통과하던 것을 잠금으로 차례로 돌린다).
 */
export async function cardNumberTaken(cardNum: string, exceptId = 0, db: Db = pool()): Promise<string> {
  const dup = await one<Card>(`${CARD_SELECT} WHERE ${copyIsSql("K.card_num")} AND K.num <> ? ORDER BY K.num ASC LIMIT 1`, [cardNum.trim(), exceptId], db);
  return dup ? `카드번호 「${cardNum}」${josa(String(cardNum), "은는")} 이미 「${dup.card_name ?? ""}」로 등록되어 있습니다.` : "";
}
const CARD_LOCK = { name: "plant8:card-master", busy: () => new FormError("다른 사람이 카드를 저장하는 중입니다. 잠시 뒤 다시 눌러 주세요.") };
async function assertCardNumberFree(cardNum: string, exceptId: number, c: Db) {
  const note = await cardNumberTaken(cardNum, exceptId, c);
  if (note) throw new FormError(note);
}
export const insertCard = (name: string, cardNum: string, alsoDo?: (c: PoolConnection, id: number) => Promise<unknown>) =>
  tx(async (c) => {
    await assertCardNumberFree(cardNum, 0, c);
    const r = await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [name, cardNum], c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r;
  }, CARD_LOCK);
/**
 * 카드 수정. 카드번호를 바꾸면 사용 내역·견적 줄(법카사용 줄의 업체 칸)에 적힌 카드번호도 같이 바꾼다 (목록에서 카드 이름이 사라지지 않게).
 * 업체·분류 이름과 같은 renameCopies 규칙: 승인이 끝난 행사의 내역·줄은 둘 다 그대로 둔다(예전엔 내역은 전부, 줄은 일부만 바꿔 어긋났다).
 * 돌려주는 값: 함께 바꾼 사용 내역·법카 줄 건수(moved)와 승인이 끝난 행사라 예전 번호로 둔 건수(locked)
 */
/** 보유 법인카드 화면 지문에 쓰는 칸: 수정 칸 전부 (동시-14) */
export const CARD_MASTER_VER = ["card_name", "card_num"];
export async function updateCard(
  num: number,
  /** 화면을 열 때의 지문(verOf(card, CARD_MASTER_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh) */
  seen: string,
  name: string,
  cardNum: string,
  /** 같은 트랜잭션에서 할 일(변경 기록). before: 잠근 뒤 읽은 저장 전 모습 */
  alsoDo?: (c: PoolConnection, r: { before: Card; moved: number; locked: number }) => Promise<unknown>,
): Promise<{ moved: number; locked: number; before: Card }> {
  return tx(async (c) => {
    // 잠근 뒤 지문을 견준다: 예전엔 지문이 없어 두 사람이 같은 카드를 고치면 뒤 사람이 앞 사람 것을 말없이 덮었다
    const before = await lockFresh<Card>(c, { table: "fone_card", key: "num", id: num, seen, keys: CARD_MASTER_VER, gone: "그사이 삭제된 카드입니다.", cols: "num, card_name, card_num", more: () => getCard(num, c) });
    await assertCardNumberFree(cardNum, num, c);
    await exec("UPDATE fone_card SET card_name = ?, card_num = ? WHERE num = ?", [name, cardNum, num], c);
    const old = (before.card_num ?? "").trim();
    // 법카 줄은 줄 상태 규칙 하나(rules.cardLineSql)로 고른다: 예전엔 card_num 칸만 보아 「법카사용」 상태로만 적힌 옛 줄은 예전 번호로 남았다.
    // 돌려주는 건수는 사용 내역과 견적 줄을 합친 것이다(줄에서 잠겨 남은 것도 안내에 들어가게)
    const r = !old || old === cardNum.trim() ? { moved: 0, locked: 0 } : await renameCopies(old, cardNum, [
      { table: "CARD_USED", col: "card_gbn", pro: "event_num" },
      { table: "QUOTATION_LINE", col: "quo_company", pro: "pro_num", where: cardLineSql("QUOTATION_LINE.") },
    ], c);
    if (alsoDo) await alsoDo(c, { before, ...r });
    return { ...r, before };
  }, CARD_LOCK, RENAME_TX);
}
/**
 * 카드 사용을 저장하는 트랜잭션 안에서 고른 카드 행을 FOR SHARE 로 잡는다(분류의 resolveCategory 와 같은 방식).
 * 저장이 끝날 때까지 카드 지우기(deleteUnused)·사용 중지(setCardOff)가 기다리고, 그쪽이 먼저 끝났으면 저장을 멈춘다.
 * keep: 고치는 내역에 이미 적혀 있던 카드번호(옛 자료에 남은 번호는 그대로 둘 수 있다)
 */
export async function holdCard(cardNum: string, c: Db, keep?: string | null) {
  const n = cardNum.trim();
  const hit = await holdByNum<{ num: number; card_name: string | null }>(c, "fone_card", "num, card_name", copyIsSql("card_num"), [n]);
  if (n === (keep ?? "").trim()) return;
  if (hit && (await one("SELECT card_id FROM app_card_off WHERE card_id = ? FOR SHARE", [hit.num], c))) throw new FormError(STOP_CARD(hit.card_name ?? n));
  if (!hit) throw new FormError("고른 카드가 그사이 삭제되었습니다. 화면을 새로 불러와 다른 카드를 골라 주세요.");
}
export const cardUseCount = async (cardNum: string, db: Db = pool()) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM CARD_USED WHERE ${copyIsSql("card_gbn")}`, [teamName(cardNum)], db))?.n ?? 0);
/** why: 아직 쓰는 곳이 있으면 안내 문구 (deleteUnused) */
type CardRow = Pick<Card, "num" | "card_name" | "card_num">;
export const deleteCard = (num: number, why: InUse<CardRow>, gone?: Gone<CardRow>) =>
  deleteUnused<CardRow>({ from: "fone_card WHERE num", id: num }, why, async (c) => {
    await exec("DELETE FROM app_card_off WHERE card_id = ?", [num], c);
    await exec("DELETE FROM fone_card WHERE num = ?", [num], c);
  }, gone);

/* ───── 비용 분류 REPORT_CATEGORY1/2 ───── */
/** stopped: 사용 중지한 분류면 1 (app_cate_off 에 줄이 있다). 소분류의 stopped 는 그 소분류만 따로 중지한 것이고, 대분류를 중지하면 그 아래 소분류는 모두 함께 고를 수 없다. */
export type Cate1 = { cate_num: number; cate_title: string; stopped: number };
export type Cate2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string; SUBCATE_ALIGN: number | null; stopped: number };

const CATE1_SELECT = "SELECT C.cate_num, C.cate_title, (O.cate_id IS NOT NULL) AS stopped FROM REPORT_CATEGORY1 C LEFT JOIN app_cate_off O ON O.level = 1 AND O.cate_id = C.cate_num";
const CATE2_SELECT = "SELECT C.NUM, C.CATE_NUM, C.SUBCATE_TIT, C.SUBCATE_ALIGN, (O.cate_id IS NOT NULL) AS stopped FROM REPORT_CATEGORY2 C LEFT JOIN app_cate_off O ON O.level = 2 AND O.cate_id = C.NUM";
/** 중지한 것까지 모두(설정 화면용). 새로 고르는 칸은 pickableCates() 를 쓴다 */
export const listCate1 = () => rows<Cate1>(`${CATE1_SELECT} ORDER BY C.cate_num ASC`);
export const listCate2 = () =>
  // 옛 화면처럼 소분류는 순서 값(SUBCATE_ALIGN) 차례로 보인다
  rows<Cate2>(`${CATE2_SELECT} ORDER BY CAST(C.CATE_NUM AS UNSIGNED), C.SUBCATE_ALIGN, C.NUM`);

/**
 * 새로 고를 수 있는 분류만 남긴다: 사용 중지한 대분류, 사용 중지한 소분류, 중지한 대분류 아래의 소분류를 뺀다.
 * keep: 고치는 중인 내역에 이미 적혀 있는 분류. 중지했더라도 그 내역에서는 그대로 둘 수 있게 남긴다.
 */
export function pickable<A extends Pick<Cate1, "cate_num" | "stopped">, B extends Pick<Cate2, "NUM" | "CATE_NUM" | "stopped">>(
  c1: A[], c2: B[], keep?: { cate1?: number | null; cate2?: number | null },
): { c1: A[]; c2: B[] } {
  const k1 = Number(keep?.cate1 ?? 0), k2 = Number(keep?.cate2 ?? 0);
  const off1 = new Set(c1.filter((c) => Number(c.stopped)).map((c) => c.cate_num));
  return {
    c1: c1.filter((c) => !Number(c.stopped) || c.cate_num === k1),
    c2: c2.filter((x) => (!Number(x.stopped) && !off1.has(Number(x.CATE_NUM))) || x.NUM === k2),
  };
}
/** 새로 고르는 칸에 넘길 분류 (pickable 규칙 하나). 견적 줄·법인카드 화면이 모두 이것을 쓴다 */
export async function pickableCates(keep?: { cate1?: number | null; cate2?: number | null }) {
  const [c1, c2] = await Promise.all([listCate1(), listCate2()]);
  return pickable(c1, c2, keep);
}
const STOP1 = (name: string) => `대분류 「${name}」${josa(name, "은는")} 사용 중지한 분류입니다. 다른 대분류를 골라 주세요.`;
const STOP2 = (name: string) => `소분류 「${name}」${josa(name, "은는")} 사용 중지한 분류입니다. 다른 소분류를 골라 주세요.`;
/** 소분류 자체는 쓰는 중인데 그 위 대분류를 중지한 경우 (적혀 있던 소분류만 그대로 둘 수 있다) */
const STOP_UNDER = (name1: string) => `대분류 「${name1}」${josa(name1, "을를")} 사용 중지해서 그 아래 소분류는 새로 고를 수 없습니다. 적혀 있던 소분류를 그대로 두거나 다른 대분류를 골라 주세요.`;
const stop2Note = (all1: Cate1[], x: Pick<Cate2, "CATE_NUM" | "SUBCATE_TIT" | "stopped">) => {
  const up = all1.find((c) => c.cate_num === Number(x.CATE_NUM));
  return !Number(x.stopped) && up && Number(up.stopped) ? STOP_UNDER(up.cate_title) : STOP2((x.SUBCATE_TIT ?? "").trim());
};
const GONE = (what: string) => `고른 ${what}가 그사이 없어졌습니다. 화면을 새로 불러와 다시 골라 주세요.`;
/**
 * 새로 저장하려는 분류를 고를 수 있는지 따지는 하나뿐인 규칙. 문제가 있으면 안내 문구, 괜찮으면 "".
 * 견적 줄(사전 견적·페이먼트 표 새 줄·줄 수정)과 법인카드 내역이 모두 이것을 거친다 (곳마다 검사가 달라 없는 분류가 저장되던 것을 막는다).
 * - 대분류가 분류표에 있어야 한다. 대분류 '기타'는 소분류를 고르지 않고 이름을 직접 적는다
 * - 고른 소분류(이름을 직접 적는 번호 말고)는 분류표에 있고 그 대분류 아래의 것이어야 한다
 * - 사용 중지한 분류(와 중지한 대분류 아래 소분류)는 고를 수 없다
 * keep: 고치는 중인 내역에 이미 적혀 있는 분류. 그 짝을 그대로 두는 것은 된다(옛 자료엔 지금 분류표와 다른 번호가 있다).
 */
export function cateChoiceProblem(
  all1: Cate1[], all2: Cate2[], cate1: number, cate2: number, keep?: { cate1?: number | null; cate2?: number | null },
): string {
  const k1 = Number(keep?.cate1 ?? 0), k2 = Number(keep?.cate2 ?? 0);
  const keep1 = !!cate1 && cate1 === k1;
  const keepPair = keep1 && cate2 === k2;
  const c1 = all1.find((c) => c.cate_num === cate1);
  if (!c1 && !keep1) return GONE("대분류");
  const free2 = isFreeCate2(cate2);
  if (!free2 && !keepPair) {
    if (cate1 === CATE1_ETC) return "대분류 '기타'는 소분류를 고르지 않고 소분류 이름을 직접 적습니다. 화면을 새로 불러와 다시 적어 주세요.";
    const c2 = all2.find((x) => x.NUM === cate2);
    if (!c2) return GONE("소분류");
    if (Number(c2.CATE_NUM) !== cate1) return "고른 소분류가 그 대분류 아래의 것이 아닙니다. 대분류를 다시 고른 뒤 소분류를 골라 주세요.";
  }
  const ok = pickable(all1, all2, keep);
  if (c1 && !ok.c1.includes(c1)) return STOP1(c1.cate_title);
  const c2 = free2 ? undefined : all2.find((x) => x.NUM === cate2);
  if (c2 && !ok.c2.includes(c2)) return stop2Note(all1, c2);
  return "";
}
/** cateChoiceProblem 을 지금 분류표로 따진다 */
export async function cateChoiceNote(cate1: number, cate2: number, keep?: { cate1?: number | null; cate2?: number | null }): Promise<string> {
  const [all1, all2] = await Promise.all([listCate1(), listCate2()]);
  return cateChoiceProblem(all1, all2, cate1, cate2, keep);
}
/**
 * 소분류를 이름으로 적는 칸(페이먼트 표)에서, 그 대분류 아래 같은 이름의 고를 수 있는 소분류를 찾는다.
 * 같은 이름이 사용 중지한 것뿐이면 note 에 안내 문구를 담는다. 어디에도 없으면 직접 적은 이름이다(hit·note 모두 없음).
 */
export async function findCate2ByName(cate1: number, name: string, keep?: { cate1?: number | null; cate2?: number | null }): Promise<{ hit?: Cate2; note: string }> {
  const [all1, all2] = await Promise.all([listCate1(), listCate2()]);
  const same = (x: Cate2) => Number(x.CATE_NUM) === cate1 && !isFreeCate2(x.NUM) && (x.SUBCATE_TIT ?? "").trim() === name;
  const hit = pickable(all1, all2, keep).c2.find(same);
  if (hit) return { hit, note: "" };
  const off = all2.filter(same);
  // 같은 이름이 여럿이면, 소분류 자체를 중지한 것이 있을 때 그 안내를 먼저 보인다
  const shown = off.find((x) => Number(x.stopped)) ?? off[0];
  return { note: shown ? stop2Note(all1, shown) : "" };
}
/** 사용 중지(on=true)·다시 사용(on=false). level 1 = 대분류, 2 = 소분류. 이미 그 상태면 false. */
export async function setCateOff(level: 1 | 2, num: number, on: boolean, by: string, alsoDo?: OffDo): Promise<boolean> {
  return tx(async (c) => {
    const now = await one<{ name: string | null }>(
      // 저장(resolveCategory)이 이 행을 FOR SHARE 로 잡고 중지됐는지 본다: 중지도 FOR SHARE 로 잡으면 둘이 함께 지나가 중지한 분류가 저장된다
      level === 1 ? "SELECT cate_title name FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR UPDATE" : "SELECT SUBCATE_TIT name FROM REPORT_CATEGORY2 WHERE NUM = ? FOR UPDATE", [num], c);
    if (!now) throw new FormError("그사이 삭제된 분류입니다. 화면을 새로 불러와 주세요.");
    const r = on
      ? await exec("INSERT IGNORE INTO app_cate_off (level, cate_id, off_at, off_by) VALUES (?, ?, ?, ?)", [level, num, nowKst(), by], c)
      : await exec("DELETE FROM app_cate_off WHERE level = ? AND cate_id = ?", [level, num], c);
    if (r.affectedRows && alsoDo) await alsoDo(c, now.name ?? "");
    return r.affectedRows > 0;
  });
}

/* ───── 비용 분류 관리 (시스템 설정 → 비용 분류) ─────
 * 옛 인트라넷에는 관리 화면이 없어 DB에 직접 넣었다. 견적 줄·법인카드 내역에는 분류 이름이 복사되어 있어
 * 이름을 바꿔도 지난 자료는 그대로다. 쓰인 분류는 지우지 못하게 한다(검색·집계가 번호로 묶인다). */

/** 분류 번호별 쓰인 횟수 (견적 줄 + 법인카드 내역) */
export async function categoryUsage(): Promise<{ c1: Map<number, number>; c2: Map<number, number> }> {
  const c1 = new Map<number, number>();
  const c2 = new Map<number, number>();
  for (const t of ["QUOTATION_LINE", "CARD_USED"]) {
    for (const r of await rows<{ k: number | null; n: number }>(`SELECT cate1_num k, COUNT(*) n FROM ${t} GROUP BY cate1_num`))
      if (r.k != null) c1.set(Number(r.k), (c1.get(Number(r.k)) ?? 0) + Number(r.n));
    for (const r of await rows<{ k: number | null; n: number }>(`SELECT cate2_num k, COUNT(*) n FROM ${t} GROUP BY cate2_num`))
      if (r.k != null) c2.set(Number(r.k), (c2.get(Number(r.k)) ?? 0) + Number(r.n));
  }
  return { c1, c2 };
}
export const getCate1 = (num: number) => one<Cate1>(`${CATE1_SELECT} WHERE C.cate_num = ?`, [num]);
export const getCate2 = (num: number) => one<Cate2>(`${CATE2_SELECT} WHERE C.NUM = ?`, [num]);
export const cate1ByTitle = (title: string) => one<Cate1>(`${CATE1_SELECT} WHERE C.cate_title = ? LIMIT 1`, [title]);
/** 분류 화면 지문에 쓰는 칸 (동시-13): 대분류는 이름, 소분류는 이름·순서 */
export const CATE1_VER = ["cate_title"];
export const CATE2_VER = ["SUBCATE_TIT", "SUBCATE_ALIGN"];
/**
 * 대분류 이름 겹침 검사 하나. 추가·이름 바꾸기 모두 이 잠금 안에서 한 번 더 본다(소분류의 cate2Lock 과 같은 방식):
 * 예전엔 잠금 없이 검사해 두 사람이 동시에 같은 이름으로 추가·바꾸면 둘 다 통과했다.
 */
const CATE1_LOCK = { name: "plant8:cate1", busy: () => new FormError("다른 사람이 대분류를 저장하는 중입니다. 잠시 뒤 다시 눌러 주세요.") };
export const cate1Taken = (title: string, exceptNum = 0, db: Db = pool()) =>
  one<Cate1>(`${CATE1_SELECT} WHERE ${copyIsSql("C.cate_title")} AND C.cate_num <> ? LIMIT 1`, [title.trim(), exceptNum], db);
async function assertCate1Free(title: string, exceptNum: number, c: Db) {
  if (await cate1Taken(title, exceptNum, c)) throw new FormError(`대분류 「${title}」${josa(String(title), "은는")} 이미 있습니다.`);
}
/** 만드는 저장은 트랜잭션으로 한다: 두 번 눌림 방지 표가 같은 트랜잭션에 적힌다(once.ts) */
export const insertCate1 = (title: string, alsoDo?: (c: PoolConnection, id: number) => Promise<unknown>) =>
  tx(async (c) => {
    await assertCate1Free(title, 0, c);
    const r = await exec("INSERT INTO REPORT_CATEGORY1 (cate_title) VALUES (?)", [title], c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r;
  }, CATE1_LOCK);
/**
 * 견적 줄·법인카드 내역에 복사해 둔 분류 이름을 새 이름으로 바꾼다 (바꾸기 전 이름이 그대로 적혀 있는 것만. 직접 적은 이름은 건드리지 않는다).
 * 관리팀·대표 승인이 끝난(잠긴) 프로젝트의 줄·법인카드 내역은 그대로 둔다: 승인된 문서는 다시 뽑아도 그때와 같아야 한다.
 * 이렇게 하지 않으면 줄의 고르는 칸은 새 이름, 거르개·완료보고서는 옛 이름으로 갈린다. 돌려주는 값: 바꾼 건수
 */
async function renameCopied(level: 1 | 2, num: number, from: string, to: string, c: Db): Promise<number> {
  const col = `cate${level}_name`;
  const r = await renameCopies(from, to, [
    { table: "QUOTATION_LINE", col, pro: "pro_num", where: `QUOTATION_LINE.cate${level}_num = ?`, params: [num] },
    { table: "CARD_USED", col, pro: "event_num", where: `CARD_USED.cate${level}_num = ?`, params: [num] },
  ], c);
  return r.moved;
}
/**
 * 대분류 이름을 바꾸면 소분류 표에 복사돼 있는 대분류 이름과, 줄·법인카드 내역에 적힌 이름도 같이 바꾼다. 돌려주는 값: 함께 바꾼 줄·내역 건수.
 * 바꾸기 전 이름(from)은 잠근 뒤 읽은 값이다(동시-13): 예전엔 잠그기 전에 읽어, 그사이 다른 사람이 이름을 바꿨으면
 * 줄·내역의 이름 바꾸기가 엉뚱한 이름을 찾고, 앞 사람의 이름은 말없이 덮였다.
 */
export const renameCate1 = (
  num: number,
  seen: string,
  title: string,
  alsoDo?: (c: PoolConnection, r: { before: Cate1; moved: number }) => Promise<unknown>,
) =>
  tx(async (c) => {
    const before = await lockFresh<Cate1>(c, { table: "REPORT_CATEGORY1", key: "cate_num", id: num, seen, keys: CATE1_VER, gone: "그사이 삭제된 대분류입니다.", cols: "cate_num, cate_title" });
    if (title === before.cate_title) return { moved: 0, before, same: true };
    await assertCate1Free(title, num, c);
    await exec("UPDATE REPORT_CATEGORY1 SET cate_title = ? WHERE cate_num = ?", [title, num], c);
    await exec("UPDATE REPORT_CATEGORY2 SET CATE_TIT = ? WHERE CATE_NUM = ?", [title, String(num)], c);
    const moved = await renameCopied(1, num, before.cate_title, title, c);
    if (alsoDo) await alsoDo(c, { before, moved });
    return { moved, before, same: false };
  }, CATE1_LOCK, RENAME_TX);
export const cate2CountOf = async (cate1: number, db: Db = pool()) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM REPORT_CATEGORY2 WHERE CATE_NUM = ?", [String(cate1)], db))?.n ?? 0);
const CATE_ROW = { 1: { table: "REPORT_CATEGORY1", key: "cate_num" }, 2: { table: "REPORT_CATEGORY2", key: "NUM" } } as const;
/** why: 아직 쓰는 곳(소분류·줄·카드 내역)이 있으면 안내 문구 (deleteUnused) */
const deleteCate = <T extends object>(level: 1 | 2, num: number, why: InUse<T>, gone?: Gone<T>) => {
  const t = CATE_ROW[level];
  return deleteUnused<T>({ from: `${t.table} WHERE ${t.key}`, id: num }, why, async (c) => {
    await exec("DELETE FROM app_cate_off WHERE level = ? AND cate_id = ?", [level, num], c);
    await exec(`DELETE FROM ${t.table} WHERE ${t.key} = ?`, [num], c);
  }, gone);
};
export const deleteCate1 = (num: number, why: InUse<Cate1>, gone?: Gone<Cate1>) => deleteCate<Cate1>(1, num, why, gone);
/**
 * 같은 대분류 안 소분류 이름 겹침 검사 하나 (카드번호와 같은 방식: 저장 전 안내 + 저장 트랜잭션 안에서 잠금을 잡고 한 번 더)
 */
export async function cate2NameTaken(cate1: number, title: string, exceptNum = 0, db: Db = pool()): Promise<boolean> {
  const r = await one<{ n: number }>(`SELECT COUNT(*) n FROM REPORT_CATEGORY2 WHERE CATE_NUM = ? AND ${copyIsSql("SUBCATE_TIT")} AND NUM <> ?`, [String(cate1), title.trim(), exceptNum], db);
  return Number(r?.n ?? 0) > 0;
}
const cate2Lock = (cate1: number) => ({ name: `plant8:cate2:${cate1}`, busy: () => new FormError("다른 사람이 소분류를 저장하는 중입니다. 잠시 뒤 다시 눌러 주세요.") });
async function assertCate2Free(cate1: number, title: string, exceptNum: number, c: Db) {
  if (await cate2NameTaken(cate1, title, exceptNum, c)) throw new FormError(`같은 대분류에 소분류 「${title}」${josa(String(title), "이가")} 이미 있습니다.`);
}
export const insertCate2 = (
  c1: Cate1,
  title: string,
  align: number,
  /** 같은 트랜잭션에서 할 일(변경 기록). parent: 잠근 뒤 읽은 대분류 이름(화면이 읽어 둔 이름은 그사이 바뀌었을 수 있다, 4차 검토 14) */
  alsoDo?: (c: PoolConnection, r: { id: number; parent: string }) => Promise<unknown>,
) =>
  tx(async (c) => {
    // 위 대분류를 FOR SHARE 로 잡아 대분류 지우기(deleteUnused)와 엇갈리지 않게 한다
    // 복사해 적을 대분류 이름도 이때 읽은 값이다: 화면이 읽어 둔 이름을 적으면 그사이 바뀐 이름 대신 옛 이름이 남았다(1차 검토 15)
    const now = await one<{ cate_title: string }>("SELECT cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR SHARE", [c1.cate_num], c);
    if (!now)
      throw new FormError("대분류가 그사이 삭제되었습니다. 화면을 새로 불러와 주세요.");
    await assertCate2Free(c1.cate_num, title, 0, c);
    const r = await exec("INSERT INTO REPORT_CATEGORY2 (CATE_TIT, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN, CATE_DIVISION) VALUES (?, ?, ?, ?, 'other')", [
      now.cate_title, String(c1.cate_num), title, align,
    ], c);
    if (alsoDo) await alsoDo(c, { id: r.insertId, parent: now.cate_title });
    return r;
  }, cate2Lock(c1.cate_num));
/** 돌려주는 값: 이름이 바뀌어 함께 바꾼 줄·법인카드 내역 건수 */
/**
 * 돌려주는 값: 이름이 바뀌어 함께 바꾼 줄·법인카드 내역 건수.
 * 이름 겹침 검사는 추가(insertCate2)와 같은 대분류 잠금(cate2Lock) 안에서 한다: 예전엔 수정만 잠금 없이 검사해
 * 두 사람이 동시에 같은 이름으로 추가·수정하면 둘 다 통과했다. cate1: 그 소분류의 대분류(소분류의 대분류는 바뀌지 않는다)
 */
export const updateCate2 = (
  num: number,
  cate1: number,
  /** 화면을 열 때의 지문(verOf(x, CATE2_VER)). 잠근 뒤 견준다. 바꾸기 전 이름도 잠근 뒤 읽는다(동시-13) */
  seen: string,
  title: string,
  align: number,
  alsoDo?: (c: PoolConnection, r: { before: Cate2; moved: number }) => Promise<unknown>,
) =>
  tx(async (c) => {
    const before = await lockFresh<Cate2>(c, { table: "REPORT_CATEGORY2", key: "NUM", id: num, seen, keys: CATE2_VER, gone: "그사이 삭제된 소분류입니다.", cols: "NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN" });
    const from = before.SUBCATE_TIT;
    if (title === from && align === Number(before.SUBCATE_ALIGN ?? 0)) return { moved: 0, before, same: true };
    if (title.trim() !== from.trim()) await assertCate2Free(cate1, title, num, c);
    await exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_TIT = ?, SUBCATE_ALIGN = ? WHERE NUM = ?", [title, align, num], c);
    const moved = title === from ? 0 : await renameCopied(2, num, from, title, c);
    if (alsoDo) await alsoDo(c, { before, moved });
    return { moved, before, same: false };
  }, cate2Lock(cate1), RENAME_TX);
export const deleteCate2 = (num: number, why: InUse<Cate2>, gone?: Gone<Cate2>) => deleteCate<Cate2>(2, num, why, gone);
export async function usageOfCate(level: 1 | 2, num: number, db: Db = pool()): Promise<number> {
  const col = level === 1 ? "cate1_num" : "cate2_num";
  let n = 0;
  for (const t of ["QUOTATION_LINE", "CARD_USED"]) n += Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`, [num], db))?.n ?? 0);
  return n;
}

/**
 * 줄에 복사해 둘 분류 이름 (옛 insert_quotation_line 규칙). 저장 트랜잭션 안에서 그 연결(db)로 부른다.
 * 고른 분류 행을 FOR SHARE 로 잡아, 저장이 끝날 때까지 관리 화면의 분류 지우기(deleteUnused)가 기다리게 한다.
 * 화면 검사(cateChoiceNote)와 저장 사이에 분류가 지워지거나 사용 중지됐으면 멈춘다: 잡은 행을 화면 검사와 같은 규칙(cateChoiceProblem)으로 다시 본다.
 * 예전엔 지워졌는지만 다시 보아, 그 사이 사용 중지한 분류가 새 항목에 들어갔다. 중지 여부도 잠가 읽는다(트랜잭션 처음의 사진이 아니라 지금 값).
 * keep: 고치는 중인 내역에 이미 적혀 있던 분류. 옛 자료엔 분류표에 없는 번호가 있어 그 짝은 그대로 둘 수 있다.
 * 잠그는 차례(decisions.md 「잠그는 차례」): 프로젝트·줄·페이먼트·카드 사용을 잠근 뒤 맨 마지막에 부른다.
 */
export async function resolveCategory(
  cate1: number, cate2: number, cate1Text: string, cate2Text: string, db: Db, keep?: { cate1?: number | null; cate2?: number | null },
) {
  const off = async (level: 1 | 2, id: number) => ((await one("SELECT cate_id FROM app_cate_off WHERE level = ? AND cate_id = ? FOR SHARE", [level, id], db)) ? 1 : 0);
  const c1 = await one<Omit<Cate1, "stopped">>("SELECT cate_num, cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR SHARE", [cate1], db);
  const free2 = isFreeCate2(cate2);
  const c2 = free2 && !cate2
    ? undefined
    : await one<Omit<Cate2, "stopped">>("SELECT NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 WHERE NUM = ? FOR SHARE", [cate2], db);
  const problem = cateChoiceProblem(c1 ? [{ ...c1, stopped: await off(1, cate1) }] : [], c2 ? [{ ...c2, stopped: await off(2, cate2) }] : [], cate1, cate2, keep);
  if (problem) throw new FormError(problem);
  let cate1_name = c1?.cate_title ?? "";
  let cate2_name = c2?.SUBCATE_TIT ?? "";
  if (cate1 === CATE1_ETC) {
    cate1_name = cate1Text;
    cate2_name = cate2Text;
  }
  if (isFreeCate2(cate2)) {
    cate2_name = cate2Text || cate2_name;
  }
  return { cate1_name, cate2_name, cate1_align: cate1, cate2_align: c2?.SUBCATE_ALIGN ?? null };
}
