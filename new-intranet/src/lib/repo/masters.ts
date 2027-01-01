import { NAMES_SHOWN } from "../namesFrom";
import { exec, heldPartners, nowKst, one, pool, rows, snapshot, tx, type Db } from "../db";
import { josa } from "../josa";
import { FormError } from "../form";
import { yesSql } from "../flags";
import { looseOf, looseSql, orderSql, sqlText, type Sort } from "../sort";
import { cardLineSql, lineFreeSql } from "../rules";
import { teamName } from "../roles";
import { teamNameSql } from "../roleSql";
import { CATE1_ETC, isFreeCate2 } from "../cateRules";
import { checkSeen, lockFresh } from "../fresh";
import { busyText, STALE_DELETE } from "../ver";
import { halfWidth } from "../money";
import { accCols, accJoin, accountFreshSql, partnerAccounts, partnersByCompany as registeredOf, savePartnerAccount, splitAcc, unregisteredCompanies, usableAccount, usablePartnerSql, type PartnerAccount } from "./accounts";
import { linkByName, linkedNames, moveLinks, payPartnerIs } from "./paymentPartner";
import { accountComplete, type Account } from "../bankAccount";
import { flatName, showBizNo, similarName } from "../partnerRules";
import type { PoolConnection } from "mysql2/promise";

/**
 * 다른 자료가 가리키는 기준 자료(분류·클라이언트·카드)를 지우는 하나뿐인 방법.
 * 예전엔 「쓰는 곳 세기」와 지우기가 따로 돌아, 센 뒤 지우기 전에 누가 그 분류로 줄을 저장하면 없는 분류를 가리키는 줄이 남았다.
 * 이제 지울 행을 FOR UPDATE 로 잠그고 다시 읽은 뒤(get: 화면·지문과 같은 모습, 사용 중지 포함) 같은 연결로 다시 세고(why: 남은 곳이 있으면 안내 문구), 없을 때만 지운다.
 * seen·keys: 지우기 단추가 있던 화면의 지문. 그사이 이름·번호가 바뀌었으면 다른 것을 지우게 되므로 멈춘다(5차 검토 31). 차례는 있는가 → 지울 수 있는가 → 바뀌었는가.
 * 세기·안내·변경 기록은 모두 잠근 뒤 읽은 행(now)으로 한다: 화면이 읽어 둔 행으로 하면 그사이 바뀐 카드번호의 사용 내역을 못 보고,
 * 기록에는 지우기 직전이 아닌 옛 모습이 남았다. 변경 기록(alsoDo)도 같은 트랜잭션이라 지우기와 기록이 함께 되거나 함께 안 된다.
 * 저장 쪽(resolveCategory·holdCard·holdClient·insertCate2)은 같은 행을 FOR SHARE 로 잡으므로 둘 중 늦은 쪽이 먼저 끝난 쪽을 보고 멈춘다.
 * 세기가 잠금을 얻은 뒤 커밋된 자료를 보도록 READ COMMITTED 로 연다. 돌려주는 값: 지웠으면 true, 그사이 이미 지워졌으면 false
 * why·gone 은 잠근 뒤 읽은 행을 받는다. 화면을 열 때 읽은 행으로 세면, 그사이 코드·카드번호가 바뀐 것을 옛 번호로 세어 「쓰는 곳 0건」으로 지우고,
 * 변경 기록에는 지운 내용이 아니라 고치기 전 내용이 남는다. gone: 같은 트랜잭션에서 할 일(변경 기록)
 */
export type InUse<T> = (c: Db, now: T) => Promise<string>;
export type Gone<T> = (c: Db, before: T) => Promise<unknown>;
async function deleteUnused<T extends object>(
  row: { table: string; key: string; id: number; seen: string; keys: readonly string[]; get: (id: number, c: Db) => Promise<T | undefined> },
  why: InUse<T>, del: (c: Db) => Promise<unknown>, gone?: Gone<T>,
): Promise<boolean> {
  return tx(async (c) => {
    if (!(await one(`SELECT ${row.key} FROM ${row.table} WHERE ${row.key} = ? FOR UPDATE`, [row.id], c))) return false;
    const now = (await row.get(row.id, c))!;
    const note = await why(c, now);
    if (note) throw new FormError(note);
    checkSeen(row.seen, now, row.keys, STALE_DELETE);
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
export const copyIsSql = (col: string) => `${teamNameSql(col)} = ?`;

/**
 * 원본 이름·코드를 바꾸며 복사본도 바꾸는 트랜잭션(updateClient·updatePartner·updateCard·renameCate1·updateCate2)의 격리 수준.
 * 복사본 바꾸기는 색인 없는 칸(이름 글자)으로 견적 줄·카드 사용·프로젝트 표를 훑는다. REPEATABLE READ 에서는 훑은 행 전부와
 * 잠긴 프로젝트를 보는 하위 질의의 프로젝트 행까지 잠가, 이름 하나 바꾸는 동안 모든 저장이 기다리고 아무 저장과도 교착이 났다.
 * READ COMMITTED 에서는 조건에 맞는 행만 잠그고(맞지 않는 행은 남이 잠갔어도 기다리지 않는다) 하위 질의는 잠그지 않는다.
 * 원본 행은 복사본보다 먼저 잠근다(잠그는 차례의 예외): 그래야 그 원본을 고르는 저장이 기다렸다가 새 이름으로 적는다.
 * 같은 원본을 쓰는 저장과 정확히 겹쳐 교착이 나면 되돌려진 쪽을 tx 가 바로 한 번 다시 하므로 둘 다 저장된다(tests/lock-breadth.test.ts 가 겹쳐 본다).
 */
const RENAME_TX = { readCommitted: true };

/** 복사된 이름을 찾는 조건 (renameCopies 와 미리 세기 countCopies 가 같이 쓴다) */
const copyCond = (x: CopyAt) => `${copyIsSql(`${x.table}.${x.col}`)}${x.where ? ` AND ${x.where}` : ""}`;

/** renameCopies 가 바꿀 건수(moved)와 그대로 둘 건수(locked)를 미리 센다: 이름을 바꾸기 전에 화면에 보여 준다 */
async function countCopies(name: string, at: CopyAt[], db: Db): Promise<{ moved: number; locked: number }> {
  const out = { moved: 0, locked: 0 };
  if (!teamName(name)) return out;
  for (const x of at) {
    const r = await one<{ n: number; k: number }>(
      `SELECT COUNT(*) n, COALESCE(SUM(${lockedProject(`${x.table}.${x.pro}`)}), 0) k FROM ${x.table} WHERE ${copyCond(x)}`, [teamName(name), ...(x.params ?? [])], db);
    out.locked += Number(r?.k ?? 0);
    out.moved += Number(r?.n ?? 0) - Number(r?.k ?? 0);
  }
  return out;
}

/**
 * 바꿀 복사본이 든 아직 승인 전인 프로젝트를 번호 순으로 먼저 잡는다(FOR SHARE). 승인(projects.setProjectFlag)은 같은 행을 FOR UPDATE 로 잡으므로 둘이 겹치지 않는다:
 * 승인이 먼저면 끝나기를 기다렸다가 잠긴 프로젝트로 보고 그대로 두고, 바꾸기가 먼저면 승인이 기다렸다가 바뀐 이름으로 지문을 견준다.
 * 예전엔 승인 여부를 잠그지 않고 보아, 승인하는 사이 승인된 견적의 이름이 바뀌거나 카드 내역과 견적 줄 가운데 한쪽만 바뀌었다(5차 검토 36).
 */
async function holdCopyProjects(old: string, at: CopyAt[], c: Db) {
  const pros = new Set<number>();
  for (const x of at) {
    const pro = `${x.table}.${x.pro}`;
    for (const r of await rows<{ p: number }>(`SELECT DISTINCT ${pro} p FROM ${x.table} WHERE ${copyCond(x)} AND ${pro} > 0 AND NOT ${lockedProject(pro)}`, [old, ...(x.params ?? [])], c)) pros.add(Number(r.p));
  }
  const list = [...pros].sort((a, b) => a - b);
  if (list.length) await rows(`SELECT pro_num FROM fone_project FORCE INDEX (PRIMARY) WHERE pro_num IN (${list.map(() => "?").join(",")}) ORDER BY pro_num FOR SHARE`, list, c);
}

async function renameCopies(from: string, to: string, at: CopyAt[], c: Db): Promise<{ moved: number; locked: number }> {
  const old = teamName(from);
  const out = { moved: 0, locked: 0 };
  if (!old || old === to.trim()) return out;
  await holdCopyProjects(old, at, c);
  for (const x of at) {
    // 이름 비교는 대소문자를 가리지 않아 이미 새 이름인 것도 걸린다. 바뀌지 않을 것은 고치지도 세지도 않는다
    const cond = `${copyCond(x)} AND NOT (BINARY ${x.table}.${x.col} = BINARY ?)`;
    const args = [old, ...(x.params ?? []), to];
    out.moved += (await exec(`UPDATE ${x.table} SET ${x.col} = ? WHERE ${cond} AND NOT ${lockedProject(`${x.table}.${x.pro}`)}`, [to, ...args], c)).affectedRows;
    out.locked += Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${x.table} WHERE ${cond} AND ${lockedProject(`${x.table}.${x.pro}`)}`, args, c))?.n ?? 0);
  }
  return out;
}

/**
 * 저장이 고른 클라이언트 행 하나를 FOR SHARE 로 잡는다(holdClient).
 * 잠그지 않고 번호를 찾은 뒤 번호(PK)로 잡고 조건을 다시 본다. 예전엔 조건(코드·앞뒤 빈칸을 뗀 카드번호)으로 바로 잡아 색인 없는 표 전체 행을 잡았고,
 * 그래서 아무 클라이언트·카드 수정이 아무 프로젝트·카드 사용 저장과 서로 기다렸다. 보조 색인으로 잡으면 지우기(deleteUnused: 번호로 잠근 뒤 지움)와
 * 잠그는 차례가 엇갈려 서로 기다리므로, 지우기·수정과 같은 번호(PK)로 잡는다. 그사이 지워졌거나 코드·번호가 바뀌었으면 undefined
 */
async function holdByNum<T = { num: number }>(c: Db, table: "fone_client", cols: string, where: string, params: unknown[]): Promise<T | undefined> {
  const found = await one<{ num: number }>(`SELECT num FROM ${table} WHERE ${where} ORDER BY num ASC LIMIT 1`, params, c);
  if (!found) return undefined;
  return one<T>(`SELECT ${cols} FROM ${table} WHERE num = ? AND ${where} FOR SHARE`, [found.num, ...params], c);
}

/**
 * 저장이 고른 이름의 등록 행을 모두 번호 순으로 FOR SHARE 로 잡고, 그 등록이 모두 「사용 중지」인지 지금 값으로 본다(holdCard·holdPartner).
 * 「사용 중지」(setCardOff·setPartnerOff·setCateOff)는 같은 행을 FOR UPDATE 로 잡으므로 둘 중 늦은 쪽이 먼저 끝난 쪽을 본다.
 * 예전엔 저장 전에만 살펴, 그 뒤 저장하기 전에 사용 중지한 것이 새 내역에 적힐 수 있었다. known: 이 트랜잭션이 이미 찾아 잡은 번호(db.heldPartners). found: 잠그기 전에 찾은 수, held: 잠근 뒤에도 그 이름인 수
 */
async function holdNamed(c: Db, table: "fone_partners" | "fone_card", where: string, params: unknown[], isOff: string, known?: number[]) {
  const found = known ?? (await rows<{ num: number }>(`SELECT num FROM ${table} WHERE ${where} ORDER BY num ASC`, params, c)).map((r) => r.num);
  let held = 0, off = 0;
  for (const num of found) {
    if (!(await one(`SELECT num FROM ${table} WHERE num = ? AND ${where} FOR SHARE`, [num, ...params], c))) continue;
    held++;
    if (await one(`${isOff} FOR SHARE`, [num], c)) off++;
  }
  return { found: found.length, held, stopped: held > 0 && off === held };
}

/**
 * 여러 항목을 한 트랜잭션에서 적는 저장이, 적을 분류·업체·클라이언트를 처음에 모아 한 번에 FOR SHARE 로 잡는다. 차례는 db.ts 의 tx 주석, 같은 표에서는 번호 순.
 * 항목마다 잡으면(분류 → 업체 → 다음 항목의 분류 …) 차례가 섞여 가져오기나 다른 저장과 서로 기다렸다. 고쳐도 되는 값인지는 전처럼 항목을 적을 때
 * resolveCategory·holdPartner·holdClient 가 본다(이미 잡은 행이라 새로 기다리지 않는다). 고칠 항목을 모두 잠근 뒤에 부른다.
 * companies: 새로 적는 업체명만(그대로 두는 업체명은 잡지 않는다)
 */
export async function holdRefs(c: Db, v: { cates?: { cate1: number; cate2: number }[]; companies?: (string | null | undefined)[]; client?: string | null }) {
  const hold = async (table: string, key: string, nums: number[]) => {
    for (const n of [...new Set(nums.map(Number))].filter(Boolean).sort((a, b) => a - b)) await one(`SELECT ${key} FROM ${table} WHERE ${key} = ? FOR SHARE`, [n], c);
  };
  const find = async (table: "fone_partners" | "fone_client", col: string, name: string) =>
    name ? (await rows<{ num: number }>(`SELECT num FROM ${table} WHERE ${copyIsSql(col)} ORDER BY num ASC`, [name], c)).map((r) => r.num) : [];
  await hold("REPORT_CATEGORY1", "cate_num", (v.cates ?? []).map((x) => x.cate1));
  await hold("REPORT_CATEGORY2", "NUM", (v.cates ?? []).map((x) => x.cate2));
  // 처음 찾은 업체를 적어 두고 뒤의 확인(heldPartnerStopped)도 그것만 본다
  const known = heldPartners.get(c) ?? new Map<string, number[]>();
  heldPartners.set(c, known);
  const names = [...new Set((v.companies ?? []).map(teamName))].filter(Boolean);
  for (const name of names) if (!known.has(name)) known.set(name, await find("fone_partners", "company", name));
  await hold("fone_partners", "num", names.flatMap((name) => known.get(name)!));
  await hold("fone_client", "num", await find("fone_client", "partner_id", teamName(v.client)));
}

/* ───── 클라이언트 fone_client ───── */
export type Client = { num: number; partner_name: string | null; partner_id: string | null };

export const CLIENT_SORT: Record<string, string> = { name: sqlText("c.partner_name"), code: sqlText("c.partner_id"), projects: "projects" };

/** 고르는 칸·검색 칸에 쓰는 클라이언트 전부. 건수가 필요 없는 화면은 이것을 쓴다(프로젝트 표를 훑지 않는다) */
/* 코드는 앞뒤 빈칸·탭을 떼어 준다: 저장·건수·거르기가 모두 그렇게 견주므로 고르는 칸도 같은 코드여야 한다 */
export const clientChoices = () => rows<Client>(`SELECT num, partner_name, ${teamNameSql("partner_id")} AS partner_id FROM fone_client ORDER BY num DESC`);
/** 클라이언트 관리 목록. 프로젝트 수는 코드별로 한 번에 세어 잇는다(클라이언트마다 프로젝트 표를 다시 훑지 않게). scope: 프로젝트 수를 셀 범위(projects.projectScope, 별칭 p). 목록에서 볼 수 있는 프로젝트만 세야, 눌러서 연 목록과 건수가 맞는다 */
export const listClients = (q = "", sort?: Sort, scope: { sql: string; params: unknown[] } = { sql: "1=1", params: [] }) =>
  rows<Client & { projects: number }>(
    `SELECT c.num, c.partner_name, c.partner_id,
            IF(${teamNameSql("c.partner_id")} = '', 0, COALESCE(n.projects, 0)) AS projects
     FROM fone_client c
     LEFT JOIN (SELECT ${teamNameSql("p.client")} AS code, COUNT(*) AS projects FROM fone_project p WHERE ${scope.sql} GROUP BY code) n ON n.code = ${teamNameSql("c.partner_id")}
     WHERE (? = '' OR ${looseSql("c.partner_name")} OR ${looseSql("c.partner_id")}) ORDER BY ${orderSql(sort, CLIENT_SORT, "c.num DESC")}`,
    [...scope.params, q, looseOf(q), looseOf(q)],
  );
export const getClient = (num: number, db: Db = pool()) => one<Client>("SELECT * FROM fone_client WHERE num = ?", [num], db);
/**
 * 클라이언트 이름·코드를 적는 저장은 한 번에 하나씩 한다. 겹치는지 보는 것과 적는 것을 따로 하면 두 사람이 같은 클라이언트를
 * 동시에 등록할 때 둘 다 「없음」을 보고 둘 다 적는다(표에는 이름·코드의 겹침을 막는 제약이 없다).
 */
export const CLIENT_LOCK = { name: "plant8:client-master", busy: () => new FormError(busyText("클라이언트 저장")) };
/**
 * 만드는 저장은 트랜잭션으로 한다: 두 번 눌림 방지 표가 같은 트랜잭션에 적힌다(once.ts).
 * check: 차례를 잡은 뒤 볼 것(같은 이름·코드가 이미 있는지). 등록 화면과 프로젝트 화면의 「새로 등록」이 같은 것을 넘긴다(clients/actions.takenCheck)
 */
export const insertClient = (name: string, id: string, alsoDo?: (c: PoolConnection, num: number) => Promise<unknown>, check?: (c: Db) => Promise<unknown>) =>
  tx(async (c) => {
    if (check) await check(c);
    const r = await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, id], c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r;
  }, CLIENT_LOCK, { readCommitted: true });
/** 빈칸을 뺀 이름이 같은 클라이언트 (같은 이름을 두 번 등록하지 않게). 이름 칸(SimilarNameInput)과 같은 flatName 으로 견준다: SQL 로 따로 견주면 탭이 든 이름에서 화면과 답이 달랐다 */
export const clientByName = async (name: string, exceptNum = 0, db: Db = pool()) =>
  (await rows<Client>("SELECT num, partner_name, partner_id FROM fone_client ORDER BY num ASC", [], db)).find((c) => c.num !== exceptNum && flatName(c.partner_name) === flatName(name));
/** 등록된 클라이언트 이름 전부 (비슷한 이름 묻기) */
export const clientNames = (db: Db = pool()) => rows<{ num: number; name: string; code: string | null }>("SELECT num, partner_name AS name, partner_id AS code FROM fone_client WHERE COALESCE(partner_name, '') <> '' ORDER BY partner_name, num", [], db);
/** 이 이름과 비슷한 이름으로 등록된 클라이언트 */
export const similarClients = async (name: string, exceptNum = 0, db: Db = pool()) => (await clientNames(db)).filter((c) => c.num !== exceptNum && similarName(c.name, name));
/** 코드로 찾기. 앞뒤 빈칸·탭은 무시한다: 프로젝트 건수·이름 함께 바꾸기·같은 코드 보기(sharedCode)와 같은 비교여야 같은 코드가 둘 생기지 않는다 */
export const clientByCode = (code: string, exceptNum = 0, db: Db = pool()) =>
  one<Client>(`SELECT * FROM fone_client WHERE ${copyIsSql("partner_id")} AND num <> ? ORDER BY num ASC LIMIT 1`, [teamName(code), exceptNum], db);
/**
 * 프로젝트를 저장하는 트랜잭션 안에서 고른 클라이언트 행을 FOR SHARE 로 잡고 지금 이름을 돌려준다.
 * 저장이 끝날 때까지 클라이언트 지우기(deleteUnused)가 기다리고, 지우기가 먼저 끝났으면 저장을 멈춘다.
 * 프로젝트의 client_kor 는 이 이름으로 적는다(화면 검사 때 읽은 이름이 그사이 바뀌어도 지금 이름으로).
 * keep: 고치는 프로젝트에 이미 적혀 있던 코드(옛 자료에 남은 코드는 그대로 둘 수 있다). 없으면 fallback 이름을 쓴다
 */
export async function holdClient(code: string, c: Db, keep?: { code?: string | null; name?: string | null }): Promise<string> {
  const kept = !!keep && teamName(keep.code) === teamName(code);
  // 코드가 같은 클라이언트가 둘이면(옛 자료) 어느 쪽을 골랐는지 알 수 없다. 예전엔 늘 먼저 등록된 쪽 이름을 적어 다른 클라이언트의 프로젝트가 됐다
  if ((await rows(`SELECT num FROM fone_client WHERE ${copyIsSql("partner_id")} LIMIT 2`, [teamName(code)], c)).length > 1) {
    if (kept) return keep.name ?? "";
    throw new FormError(`코드 「${code}」${josa(code, "을를")} 사용하는 클라이언트가 둘 이상이라 어느 클라이언트인지 알 수 없습니다. 「클라이언트 등록」에서 한쪽의 코드를 바꾼 뒤 다시 선택해 주세요.`);
  }
  const hit = await holdByNum<{ partner_name: string | null }>(c, "fone_client", "partner_name", copyIsSql("partner_id"), [teamName(code)]);
  if (hit) return hit.partner_name ?? "";
  if (kept) return keep.name ?? "";
  throw new FormError("선택한 클라이언트가 그사이 삭제되었습니다. 화면을 새로 불러와 다시 선택해 주세요.");
}
/** 클라이언트 지문에 쓰는 칸  */
export const CLIENT_VER = ["partner_name", "partner_id"];

/**
 * 이름·코드를 바꾸면 프로젝트에 적힌 것도 같이 바꾼다. 코드는 연결 열쇠라 모든 프로젝트를, 이름은 적어 둔 사본이라 승인이 끝나지 않은 프로젝트만 바꾼다(업체명과 같은 규칙).
 * seen: 화면을 열 때의 지문(verOf(c, CLIENT_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh)
 */
export async function updateClient(
  num: number,
  seen: string,
  v: { name: string; code: string },
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16) */
  alsoDo?: (c: PoolConnection, r: ClientMoved) => Promise<unknown>,
  check?: (c: Db) => Promise<unknown>,
): Promise<ClientMoved> {
  return tx(async (c) => {
    const cur = await lockFresh<Client>(c, { table: "fone_client", key: "num", id: num, seen, keys: CLIENT_VER, gone: "그사이 삭제된 클라이언트입니다." });
    if (check) await check(c);
    await exec("UPDATE fone_client SET partner_name = ?, partner_id = ? WHERE num = ?", [v.name, v.code, num], c);
    // 이름은 옛 코드로 이어진 프로젝트에서 바꾸므로 코드를 옮기기 전에 한다
    const named = v.name !== (cur.partner_name ?? "").trim() ? await renameClientCopies(cur, v.name, c) : { named: 0, locked: 0 };
    const r = { ...named, moved: await moveClientCode(cur, num, v.code, c), before: cur };
    if (alsoDo) await alsoDo(c, r);
    return r;
  }, CLIENT_LOCK, RENAME_TX);
}
/** moved: 코드를 바꾼 프로젝트, named: 이름을 바꾼 프로젝트, locked: 승인이 끝나 예전 이름으로 둔 프로젝트 */
export type ClientMoved = { moved: number; named: number; locked: number; before: Client };
const sharedCode = async (code: string, num: number, db: Db) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_client WHERE ${copyIsSql("partner_id")} AND num <> ?`, [code, num], db))?.n ?? 0) > 0;
/**
 * 프로젝트에 적어 둔 클라이언트 이름을 새 이름으로 바꾼다. 예전 이름 글자가 아니라 코드로 찾는다:
 * 등록한 때마다 이름이 달리 적힌 프로젝트(snowflake / 스노우플레이크)도 같은 클라이언트라 함께 맞춘다.
 */
async function renameClientCopies(cur: Client, name: string, c: Db): Promise<{ named: number; locked: number }> {
  const code = teamName(cur.partner_id);
  if (!code || (await sharedCode(code, cur.num, c))) return { named: 0, locked: 0 };
  const cond = `${copyIsSql("fone_project.client")} AND NOT (BINARY COALESCE(fone_project.client_kor, '') = BINARY ?)`;
  const done = `(${yesSql("fone_project.confirm_admin")} OR ${yesSql("fone_project.confirm_ceo")})`;
  const named = (await exec(`UPDATE fone_project SET client_kor = ? WHERE ${cond} AND NOT ${done}`, [name, code, name], c)).affectedRows;
  const locked = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project WHERE ${cond} AND ${done}`, [code, name], c))?.n ?? 0);
  return { named, locked };
}
/** 이름·코드를 바꾸면 영향을 받을 프로젝트 수(저장 전에 보여 준다). shared: 같은 코드를 쓰는 다른 클라이언트가 있어 프로젝트는 바꾸지 않는다 */
export async function clientRenamePreview(cur: Client, db: Db = pool()): Promise<{ shared: boolean; open: number; locked: number }> {
  const code = teamName(cur.partner_id);
  if (!code) return { shared: false, open: 0, locked: 0 };
  if (await sharedCode(code, cur.num, db)) return { shared: true, open: 0, locked: 0 };
  const r = await one<{ n: number; k: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(${yesSql("confirm_admin")} OR ${yesSql("confirm_ceo")}), 0) k FROM fone_project WHERE ${copyIsSql("client")}`, [code], db);
  return { shared: false, open: Number(r?.n ?? 0) - Number(r?.k ?? 0), locked: Number(r?.k ?? 0) };
}
/** 클라이언트 코드를 바꿀 때 프로젝트에 적힌 코드도 함께 바꾼다. 돌려주는 값: 바꾼 프로젝트 수 */
async function moveClientCode(cur: Client, num: number, id: string, c: Db): Promise<number> {
  const old = (cur.partner_id ?? "").trim();
  if (!old || old === id) return 0;
  // 코드 비교는 이름 복사본과 같은 copyIsSql(앞뒤 빈칸을 JS trim 과 같게 지움). 예전엔 = 로 견줘 「C01 」처럼 빈칸 붙은 옛 코드의 프로젝트는 연결이 끊겼다.
  // 코드는 복사본이 아니라 연결 열쇠라 renameCopies 와 달리 잠긴(승인 끝난) 프로젝트도 함께 바꾼다: 안 바꾸면 그 프로젝트는 어느 클라이언트에도 이어지지 않는다
  if (await sharedCode(old, num, c)) return 0; // 같은 코드를 쓰는 다른 클라이언트가 있으면 프로젝트는 건드리지 않는다
  return (await exec(`UPDATE fone_project SET client = ? WHERE ${copyIsSql("client")}`, [id, old], c)).affectedRows;
}
/** 코드가 비었으면(탭만 있는 옛 코드 포함) 0: 클라이언트가 빈 프로젝트를 모두 이 클라이언트 것으로 세지 않게 */
export const clientProjectCount = async (code: string | null, db: Db = pool()) =>
  !teamName(code) ? 0 : Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project WHERE ${copyIsSql("client")}`, [teamName(code)], db))?.n ?? 0);
/** why: 아직 쓰는 곳이 있으면 안내 문구 (deleteUnused) */
export const deleteClient = (num: number, seen: string, why: InUse<Client>, gone?: Gone<Client>) =>
  deleteUnused<Client>({ table: "fone_client", key: "num", id: num, seen, keys: CLIENT_VER, get: getClient }, why, (c) => exec("DELETE FROM fone_client WHERE num = ?", [num], c), gone);

/* ───── 업체 fone_partners ───── */
export type Partner = {
  num: number;
  company: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_hphone: string | null;
  account_number: string | null;
  /** 사업자등록번호 숫자 10자리(없으면 ""), 사업자 아님(1), 사용 중지(1): app_partner_info */
  biz_no: string;
  no_biz: number;
  stopped: number;
};
/** biz_no·no_biz 를 안 넘기면 저장된 값을 그대로 둔다 */
export type PartnerInput = Omit<Partner, "num" | "biz_no" | "no_biz" | "stopped"> & { biz_no?: string; no_biz?: boolean };

/** 업체 한 줄을 읽는 칸. t: 표 이름이나 별칭. 화면과 저장(잠가 읽기)이 같은 칸을 읽어야 지문이 맞는다 */
const partnerCols = (t: string) => {
  const info = (col: string) => `(SELECT ${col} FROM app_partner_info I WHERE I.partner_num = ${t}.num)`;
  return `${t}.*, COALESCE(${info("I.biz_no")}, '') AS biz_no, COALESCE(${info("I.no_biz")}, 0) AS no_biz, (${info("I.off_at")} IS NOT NULL) AS stopped`;
};

const FRESH = accountFreshSql("X", "P");
/** 은행·예금주는 나눠 둔 표(app_partner_account)의 값으로 정렬한다. 빈 칸은 맨 뒤로 간다. */
export const PARTNER_SORT: Record<string, string> = {
  company: sqlText("P.company"),
  contact: sqlText("P.contact_name"),
  bank: `(SELECT ${sqlText("X.bank")} FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH})`,
  holder: `(SELECT ${sqlText("X.holder")} FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH})`,
};

/**
 * 번호 사이의 - ( ) . 빈칸만 뺀 것 (전화·계좌번호·사업자등록번호는 - 를 어떻게 적었든 찾는다). 다른 글자는 남긴다:
 * 숫자만 남기면 「신한 12345678 Studio99」이 1234567899 로 이어져, 없는 번호로도 찾아졌다
 */
const noSepSql = (col: string) => `REGEXP_REPLACE(COALESCE(${col}, ''), '[-().[:space:]]', '')`;
/** 번호로 찾기: 전화 칸에 적을 수 있는 글자(전각 포함)만으로 숫자를 세 자리 이상 적었을 때 noSepSql 과 같은 모양. 아니면 "" (업체명 「3M」으로 찾을 때 전화번호까지 걸리지 않게) */
const digitsOf = (q: string) => {
  const t = halfWidth(q).replace(/[\u2010-\u2015]/g, "-");
  return /^[\d\s().+,/~-]+$/.test(t) && t.replace(/\D/g, "").length >= 3 ? t.replace(/[-().\s]/g, "") : "";
};

/** noAcc: 입금 계좌로 쓸 수 없는 업체만(은행·계좌번호·예금주 가운데 빈 칸이 있거나, 자동으로 나눈 값을 확인하지 않음). accounts.usableAccount 와 같은 규칙.
 *  any: 전체 찾기(/search)에서 온 말. q 와 같은 칸에서 찾되 계좌번호로는 찾지 않는다: 그 화면은 열람 기록이 없어, 계좌번호 일부로 어느 업체 계좌인지 알아낼 수 있었다 */
export type PartnerFilter = { q?: string; any?: string; noAcc?: boolean };

/** 업체 찾기: 업체명·담당자·예금주 일부(예금주는 나눠 둔 표의 값, 아직 못 나눈 옛 자료는 계좌 한 줄에서 찾는다), 전화·휴대폰·계좌번호·사업자등록번호의 숫자 일부 */
async function partnerWhere({ q = "", any: word = "", noAcc }: PartnerFilter): Promise<{ sql: string; params: unknown[] }> {
  const w = ["1=1"];
  const p: unknown[] = [];
  // 옛 계좌 한 줄과 저절로 나눈 예금주 칸(sure = 0)에는 계좌번호가 섞여 있을 수 있다: 전체 찾기의 숫자가 든 말은 사람이 확인한 예금주에서만 찾는다
  for (const [q2, acc] of [[q, true], [word, false]] as const) {
    if (!q2) continue;
    const raw = acc || !/\p{Nd}/u.test(q2);
    const any = [looseSql("P.company"), looseSql("P.contact_name"),
      `EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH}${raw ? "" : " AND X.sure = 1"} AND ${looseSql("X.holder")})`,
      ...(raw ? [`(NOT EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH}) AND ${looseSql("P.account_number")})`] : [])];
    p.push(...any.map(() => looseOf(q2)));
    const d = digitsOf(q2);
    if (d) {
      const num = [...[noSepSql("P.contact_phone"), noSepSql("P.contact_hphone")].map((x) => `${x} LIKE ?`), "EXISTS (SELECT 1 FROM app_partner_info I WHERE I.partner_num = P.num AND I.biz_no LIKE ?)"];
      // 확인된 계좌는 계좌번호 칸에서만, 확인 안 된 옛 자료는 번호가 여럿일 수 있어 계좌 한 줄 전체에서 찾는다
      if (acc) num.push(`EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH} AND ${noSepSql("X.account_no")} LIKE ?)`,
        `(NOT EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${FRESH} AND X.sure = 1) AND ${noSepSql("P.account_number")} LIKE ?)`);
      any.push(...num);
      p.push(...num.map(() => `%${d}%`));
    }
    w.push(`(${any.join(" OR ")})`);
  }
  if (noAcc) {
    const usable = await usablePartnerSql("P");
    w.push(`NOT ${usable.sql}`);
    p.push(...usable.params);
  }
  return { sql: w.join(" AND "), params: p };
}

/** 업체 한 곳과 나눈 계좌 세 칸. 목록·수정 화면·지문·변경 기록이 모두 이 모습 하나를 쓴다 */
export type PartnerFull = Partner & { bank: string; account_no: string; holder: string };
/** 업체와 계좌를 한 문장으로 읽는다(accounts.accCols). acc: 확인된 계좌인지와 예전 한 줄까지 */
async function readPartners(tail: string, params: unknown[], db: Db): Promise<(PartnerFull & { acc: PartnerAccount })[]> {
  const list = await rows<Partner & Parameters<typeof splitAcc>[0]>(`SELECT ${partnerCols("P")}, ${accCols("P")} FROM fone_partners P ${accJoin("P")} WHERE ${tail}`, params, db);
  return list.map((r) => {
    const { row, acc } = splitAcc(r);
    return { ...row, bank: acc.bank, account_no: acc.account, holder: acc.holder, acc };
  });
}
export const listPartners = async (f: PartnerFilter = {}, offset = 0, limit = 30, sort?: Sort) => {
  const w = await partnerWhere(f);
  return readPartners(`${w.sql} ORDER BY ${orderSql(sort, PARTNER_SORT, "P.num DESC")} LIMIT ?, ?`, [...w.params, offset, limit], pool());
};
export const countPartners = async (f: PartnerFilter = {}) => {
  const w = await partnerWhere(f);
  return (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_partners P WHERE ${w.sql}`, w.params))?.n ?? 0;
};
/** 목록 한 쪽과 전체 건수를 같은 시점에서(db.snapshot): 따로 읽으면 그사이 등록·삭제된 업체 때문에 줄과 건수가 어긋난다 */
export async function partnerPage(f: PartnerFilter, offset: number, limit: number, sort?: Sort) {
  return snapshot(async () => ({ list: await listPartners(f, offset, limit, sort), total: Number(await countPartners(f)) }));
}
/** 잠근 업체 행에 붙일 나눈 계좌 세 칸 (fresh.lockFresh 의 more) */
async function accountCols(num: number, db: Db) {
  const a = (await partnerAccounts([num], db)).get(num);
  return { bank: a?.bank ?? "", account_no: a?.account ?? "", holder: a?.holder ?? "" };
}
/** 수정 화면용: 업체와 계좌, 확인 여부 */
export const partnerWithAcc = async (num: number, db: Db = pool()) => (await readPartners("P.num = ?", [num], db))[0];
/** 지문·변경 기록용: 칸만 있는 모습 */
export async function getPartner(num: number, db: Db = pool()): Promise<PartnerFull | undefined> {
  const hit = await partnerWithAcc(num, db);
  if (!hit) return undefined;
  const { acc: _acc, ...p } = hit;
  return p;
}

/** 등록된 업체 전부의 번호·업체명·사용 중지 (비슷한 이름 묻기) */
export const partnerList = (db: Db = pool()) =>
  rows<{ num: number; company: string; stopped: number }>(
    `SELECT P.num, COALESCE(P.company, '') AS company, (I.off_at IS NOT NULL) AS stopped FROM fone_partners P LEFT JOIN app_partner_info I ON I.partner_num = P.num
     WHERE COALESCE(P.company, '') <> '' ORDER BY P.company, P.num`, [], db);
/**
 * 견적 항목에서 새로 고를 수 있는 업체명 가운데 적은 글자가 든 것(업체명 칸의 고르기 목록). 짧은 이름부터, 이름의 앞뒤 빈칸은 떼고 준다.
 * 사용 중지한 업체는 뺀다(업체 등록 화면의 검색(all)은 넣는다. 같은 이름의 등록 가운데 하나라도 사용 중이면 고를 수 있다)
 */
export const partnerNames = async (q: string, limit = NAMES_SHOWN, all = false) =>
  q.trim()
    ? [...new Set((await rows<{ company: string }>(
        `SELECT company FROM fone_partners P WHERE company <> '' AND ${looseSql("company")}
           ${all ? "" : "AND NOT EXISTS (SELECT 1 FROM app_partner_info I WHERE I.partner_num = P.num AND I.off_at IS NOT NULL)"}
         GROUP BY company ORDER BY CHAR_LENGTH(company), company LIMIT ?`,
        [looseOf(q), limit],
      )).map((r) => r.company.trim()))]
    : [];
/**
 * 항목에 적은 업체명을 쓸 수 없으면 그 까닭, 쓸 수 있으면 "". 그 이름의 등록이 모두 사용 중지일 때만 막는다(등록에 없는 이름은 예전처럼 적을 수 있다).
 * keep: 고치는 항목에 이미 적혀 있던 업체명. 사용 중지했더라도 그대로 둘 수 있다
 */
export async function stoppedPartnerNote(company: string, keep?: string | null): Promise<string> {
  const name = teamName(company);
  if (!name || name === teamName(keep)) return "";
  const r = await one<{ n: number; off: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(I.off_at IS NOT NULL), 0) off FROM fone_partners P LEFT JOIN app_partner_info I ON I.partner_num = P.num WHERE ${copyIsSql("P.company")}`, [name]);
  if (!Number(r?.n) || Number(r?.off) < Number(r?.n)) return "";
  return partnerStopNote(name);
}
const partnerStopNote = (name: string) => `「${name}」${josa(name, "은는")} 사용 중지한 업체입니다. 다른 업체를 입력하거나, 업체 등록에서 「다시 사용」을 눌러 주세요.`;
/**
 * 견적 항목을 저장하는 트랜잭션 안에서, 새로 적은 업체명의 등록을 잡고 stoppedPartnerNote 와 같은 규칙을 다시 본다.
 * 업체명을 적는 쓰기(lines.insertLine·updateLine·updateLineCells, lineLock.fixLineCompany)가 모두 부른다. 잠그는 차례의 맨 끝(참조 자료).
 * keep: 고치는 항목에 이미 적혀 있던 업체명
 */
export async function holdPartner(company: string, c: Db, keep?: string | null): Promise<void> {
  if (await heldPartnerStopped(company, c, keep)) throw new FormError(partnerStopNote(teamName(company)));
}
/** 업체명의 등록을 잡고, 그 등록이 모두 사용 중지면 true. 복사(lines.copyLines)처럼 멈추지 않고 비워야 하는 저장이 직접 부른다 */
export async function heldPartnerStopped(company: string, c: Db, keep?: string | null): Promise<boolean> {
  const name = teamName(company);
  if (!name || name === teamName(keep)) return false;
  const r = await holdNamed(c, "fone_partners", copyIsSql("company"), [name], "SELECT partner_num FROM app_partner_info WHERE partner_num = ? AND off_at IS NOT NULL", heldPartners.get(c)?.get(name));
  if (r.found && !r.held) throw new FormError(`업체 「${name}」의 이름이 그사이 바뀌었거나 삭제되었습니다. 화면을 새로 불러와 다시 선택해 주세요.`);
  return r.stopped;
}
/**
 * 한 업체의 다른 계좌로 등록된 것: 업체명과 사업자등록번호가 모두 같은 다른 등록. 번호가 없으면 같은 업체인지 알 수 없어 빈 목록.
 * 업체명은 사업자마다 하나여야 하므로 이름을 바꾸면 이것들도 함께 바꾼다
 */
export const sameBizPartners = async (p: Pick<Partner, "num" | "company" | "biz_no">, db: Db = pool()) =>
  p.biz_no ? (await partnersByCompany(p.company ?? "", db)).filter((x) => x.num !== p.num && x.biz_no === p.biz_no) : [];
/** 이렇게 저장하면 업체명이 함께 바뀌는 등록들. 사업자등록번호를 함께 바꾸면 다른 업체가 된 것이라 없다. 저장(updatePartner)과 저장 전 검사(checkSameName·checkSimilar)가 같이 쓴다 */
export const renamedWith = async (cur: Partner, v: Pick<PartnerInput, "company" | "biz_no">, db: Db = pool()) =>
  (cur.company ?? "").trim() !== (v.company ?? "").trim() && (v.biz_no === undefined || v.biz_no === cur.biz_no) ? sameBizPartners(cur, db) : [];
/** 이 이름과 비슷한 이름으로 등록된 업체 (똑같은 이름은 빼고: 똑같은 이름은 계좌를 더하는 등록이라 따로 본다) */
export const similarPartners = async (company: string, exceptNum = 0, db: Db = pool()) =>
  (await partnerList(db)).filter((p) => p.num !== exceptNum && teamName(p.company) !== teamName(company) && similarName(p.company, company));

/** 지급요청서의 예금주·계좌 자동 채움: 업체명이 정확히 같은 등록 업체 모두 (같은 이름이 여럿이면 화면에서 고르게 한다) */
export const partnersByCompany = (company: string, db: Db = pool()) =>
  rows<Partner>(`SELECT ${partnerCols("P")} FROM fone_partners P WHERE ${copyIsSql("P.company")} ORDER BY P.num ASC`, [teamName(company)], db);
/** 업체등록에 없는 이름만 (accounts.unregisteredCompanies: 입금 계좌를 찾는 것과 같은 견주기) */
export const unknownPartners = unregisteredCompanies;
/**
 * 업체 지문에 쓰는 칸: 수정 화면의 칸 전부. 계좌 세 칸은 나눈 값(app_partner_account)으로 견준다:
 * 한 줄 칸(account_number)은 100자에서 잘려, 긴 계좌는 뒤쪽 예금주만 바뀌면 지문이 같아 남이 고친 예금주를 말없이 덮었다(4차 검토 12).
 * 사용 중지(stopped)는 지우면 함께 없어지므로 넣는다(카드·분류 지문과 같다).
 */
export const PARTNER_VER = ["company", "contact_name", "contact_phone", "contact_hphone", "account_number", "bank", "account_no", "holder", "biz_no", "no_biz", "stopped"];

/** 업체를 만들고 고치는 저장은 한 번에 하나씩: 두 사람이 같은 업체를 동시에 등록해도 뒤 사람이 앞 사람 것을 보고 멈춘다 */
export const PARTNER_LOCK = { name: "plant8:partner-master", busy: () => new FormError(busyText("업체 저장")) };

/** 같은 사업자등록번호가 다른 이름으로 등록돼 있으면 그 까닭. 이름이 같으면 한 업체의 다른 계좌라 그대로 둔다 */
async function bizNoTaken(bizNo: string, company: string, exceptNum: number, db: Db): Promise<string> {
  const dup = await one<{ company: string }>(
    `SELECT P.company FROM app_partner_info I JOIN fone_partners P ON P.num = I.partner_num WHERE I.biz_no = ? AND P.num <> ? AND NOT (${copyIsSql("P.company")}) ORDER BY P.num ASC LIMIT 1`,
    [bizNo, exceptNum, teamName(company)], db);
  return dup ? `사업자등록번호 ${showBizNo(bizNo)}${josa(showBizNo(bizNo), "은는")} 이미 「${dup.company}」${josa(dup.company, "으로")} 등록되어 있습니다. 업체 목록에서 그 업체를 찾아 선택해 주세요.` : "";
}
/** 사업자등록번호·「사업자 아님」 저장 (업체 저장과 같은 트랜잭션) */
async function savePartnerBiz(num: number, v: PartnerInput, was: Pick<Partner, "biz_no" | "company"> | undefined, c: Db) {
  if (v.biz_no === undefined) return;
  // 번호가 그대로여도 업체명이 바뀌면 다시 본다: 한 번호가 두 업체명에 남지 않게
  if (v.biz_no && (v.biz_no !== was?.biz_no || teamName(v.company) !== teamName(was?.company))) {
    const note = await bizNoTaken(v.biz_no, v.company ?? "", num, c);
    if (note) throw new FormError(note);
  }
  await exec(
    `INSERT INTO app_partner_info (partner_num, biz_no, no_biz, updated_at) VALUES (?, ?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE biz_no = n.biz_no, no_biz = n.no_biz, updated_at = n.updated_at`,
    [num, v.biz_no, v.no_biz ? 1 : 0, nowKst()], c);
}
/**
 * 업체 「사용 중지」(on)·「다시 사용」. alsoDo: 같은 트랜잭션에서 할 일(변경 기록).
 * done: 바꿨으면 true, 이미 그 상태면 false. name: 잠근 뒤 읽은 업체명(화면이 읽어 둔 이름은 그사이 바뀌었을 수 있다)
 * live: 같은 업체명의 다른 등록 가운데 사용 중인 수. 있으면 이 등록을 중지해도 새 견적 항목에서 그 업체명을 계속 고를 수 있다
 */
export type PartnerOff = { name: string; live: number };
export async function setPartnerOff(num: number, on: boolean, by: string, alsoDo?: (c: PoolConnection, r: PartnerOff) => Promise<unknown>): Promise<PartnerOff & { done: boolean }> {
  return tx(async (c) => {
    const now = await one<{ company: string | null }>("SELECT company FROM fone_partners WHERE num = ? FOR UPDATE", [num], c);
    if (!now) throw new FormError("그사이 삭제된 업체입니다.");
    const r: PartnerOff = { name: teamName(now.company), live: (await partnersByCompany(now.company ?? "", c)).filter((x) => x.num !== num && !Number(x.stopped)).length };
    const cur = await one<{ off_at: string | null }>("SELECT off_at FROM app_partner_info WHERE partner_num = ? FOR UPDATE", [num], c);
    if (!!cur?.off_at === on) return { ...r, done: false };
    await exec(
      `INSERT INTO app_partner_info (partner_num, off_at, off_by, updated_at) VALUES (?, ?, ?, ?) AS n
       ON DUPLICATE KEY UPDATE off_at = n.off_at, off_by = n.off_by, updated_at = n.updated_at`,
      [num, on ? nowKst() : null, on ? by : "", nowKst()], c);
    if (alsoDo) await alsoDo(c, r);
    return { ...r, done: true };
  }, undefined, { readCommitted: true });
}

/** 업체명을 바꿀 때 함께 바뀌는 곳: 아직 아무 페이먼트에도 묶이지 않은 견적 항목 */
const PARTNER_COPIES: CopyAt[] = [{ table: "QUOTATION_LINE", col: "quo_company", pro: "pro_num", where: lineFreeSql("QUOTATION_LINE.") }];
/** 이 이름의 등록 수. except: 빼고 셀 등록(자기 자신, 이름이 함께 바뀌는 다른 계좌 등록) */
const otherSameName = async (company: string, except: number[], db: Db) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_partners WHERE ${copyIsSql("company")} AND num NOT IN (${except.map(() => "?").join(",")})`, [teamName(company), ...except], db))?.n ?? 0);
/**
 * 업체명을 바꾸면 함께 바뀔 견적 항목 수(moved)·승인이 끝나 그대로 둘 수(locked)·이름이 함께 바뀔 같은 사업자의 다른 계좌 등록(accounts)·
 * 그 밖의 같은 이름의 다른 등록 수(twins: 있으면 항목은 하나도 바꾸지 않는다). 저장 전에 보여 준다.
 * apart: 사업자등록번호도 함께 바꿀 때의 같은 값들
 */
export async function partnerRenamePreview(p: Pick<Partner, "num" | "company" | "biz_no">, db: Db = pool()) {
  const [along, others, copies] = await Promise.all([sameBizPartners(p, db), otherSameName(p.company ?? "", [p.num], db), countCopies(p.company ?? "", PARTNER_COPIES, db)]);
  const of = (accounts: number[]) => {
    const twins = others - accounts.length;
    return { twins, accounts, ...(twins ? { moved: 0, locked: 0 } : copies) };
  };
  // 사업자등록번호를 함께 바꾸면 다른 업체가 된 것이라 다른 계좌 등록은 따라 바뀌지 않고 같은 이름의 남의 등록으로 남는다 (renamedWith)
  return { ...of(along.map((x) => x.num)), apart: of([]) };
}

/**
 * 새 업체: 업체·계좌·변경 기록을 한 트랜잭션으로. 예전엔 업체만 생기고 계좌 저장이 끊기면
 * 계좌 없는 업체가 남고, 다시 저장하면 「같은 업체가 이미 있다」로 막혔다.
 * alsoDo: 같은 트랜잭션에서 할 일(변경 기록). check: 차례를 잡은 뒤 다시 볼 것(같은 이름의 업체가 이미 있는지)
 */
export async function insertPartner(v: PartnerInput, acc: Account, alsoDo?: (c: PoolConnection, id: number) => Promise<unknown>, check?: (c: Db) => Promise<unknown>): Promise<number> {
  return tx(async (c) => {
    if (check) await check(c);
    const r = await exec(
      "INSERT INTO fone_partners (company, contact_name, contact_phone, contact_hphone, account_number) VALUES (?, ?, ?, ?, ?)",
      [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number],
      c,
    );
    await savePartnerAccount(r.insertId, acc, c);
    await savePartnerBiz(r.insertId, v, undefined, c);
    if (alsoDo) await alsoDo(c, r.insertId);
    return r.insertId;
  }, PARTNER_LOCK, { readCommitted: true });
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
  alsoDo?: (c: PoolConnection, r: { before: PartnerFull; moved: number; locked: number; accounts: PartnerFull[]; confirmed: boolean }) => Promise<unknown>,
  /** 차례를 잡은 뒤 다시 볼 것(바꾼 이름의 업체가 이미 있는지) */
  check?: (c: Db) => Promise<unknown>,
): Promise<{ moved: number; locked: number; accounts: PartnerFull[] }> {
  return tx(async (c) => {
    // 이름이 함께 바뀔 등록까지 번호 순으로 먼저 잡는다: 이 등록부터 잡으면 같은 이름의 등록을 번호 순으로 잡는 저장(holdNamed)·가져오기와 서로 기다린다
    const was = await getPartner(num, c);
    for (const n of [num, ...(was ? await renamedWith(was, v, c) : []).map((x) => x.num)].sort((a, b) => a - b)) await one("SELECT num FROM fone_partners WHERE num = ? FOR UPDATE", [n], c);
    const cur = await lockFresh<PartnerFull>(c, { table: "fone_partners", key: "num", id: num, seen, keys: PARTNER_VER, gone: "그사이 삭제된 업체입니다.", cols: partnerCols("fone_partners"), more: () => accountCols(num, c) });
    if (check) await check(c);
    // 자동으로 나누지 못한 옛 계좌(빈 칸이 있음)를 그대로 둔 채 다른 칸만 고쳤으면 계좌는 건드리지 않는다:
    // 예전엔 빈 칸을 그대로 적어, 전화번호만 고쳐도 예전 계좌 글자가 사라졌다
    const wasAcc = (await partnerAccounts([num], c)).get(num)!;
    const keepAcc = !wasAcc.sure && !!wasAcc.raw && !accountComplete(acc) && wasAcc.bank === acc.bank && wasAcc.account === acc.account && wasAcc.holder === acc.holder;
    await exec(
      "UPDATE fone_partners SET company = ?, contact_name = ?, contact_phone = ?, contact_hphone = ?, account_number = ? WHERE num = ?",
      [v.company, v.contact_name, v.contact_phone, v.contact_hphone, keepAcc ? cur.account_number : v.account_number, num],
      c,
    );
    if (!keepAcc) await savePartnerAccount(num, acc, c);
    const old = (cur.company ?? "").trim();
    const neo = (v.company ?? "").trim();
    // 같은 사업자의 다른 계좌 등록도 같은 이름으로. 잠근 뒤 읽은 모습을 변경 기록의 before 로 넘긴다:
    // 잠그지 않고 읽으면 그사이 남이 한 「사용 중지」가 이름을 바꾼 사람이 한 것으로 적힌다. 그 뒤의 세기에서도 뺀다(대소문자만 바꾸면 옛 이름으로도 찾아진다)
    const accounts: PartnerFull[] = [];
    for (const x of await renamedWith(cur, v, c)) {
      await one("SELECT num FROM fone_partners WHERE num = ? FOR UPDATE", [x.num], c);
      accounts.push((await getPartner(x.num, c))!);
    }
    for (const x of accounts) await exec("UPDATE fone_partners SET company = ? WHERE num = ?", [v.company, x.num], c);
    await savePartnerBiz(num, v, cur, c);
    let out = { moved: 0, locked: 0 };
    // 아직 아무 페이먼트에도 묶이지 않은 줄만(rules.isFreeLine 의 SQL 짝 lineFreeSql: 줄 상태 칸이 '페이먼트등록'으로 남은 묶인 옛 줄은 뺀다).
    // 잠긴 프로젝트의 줄은 renameCopies 가 그대로 둔다. 묶인 줄·잠긴 줄은 경영관리가 페이먼트 화면에서 업체명을 고친다
    if (old && neo && old !== neo && !(await otherSameName(old, [num, ...accounts.map((x) => x.num)], c))) {
      out = await renameCopies(old, neo, PARTNER_COPIES, c);
      // 올린 페이먼트에는 예전 이름이 그대로 남는다. 번호가 없던 건은 이름이 사라지기 전에 이 등록에 이어 둔다
      await linkByName(num, old, c);
    }
    if (alsoDo) await alsoDo(c, { before: cur, ...out, accounts, confirmed: !wasAcc.sure && !!wasAcc.raw && accountComplete(acc) });
    return { ...out, accounts };
  }, PARTNER_LOCK, RENAME_TX);
}
/** 이 업체명을 쓰는 견적 줄 수 (이름 비교는 renameCopies 와 같은 copyIsSql: 앞뒤 빈칸을 JS trim 과 같게 지운다). 법인카드 줄은 업체 칸에 카드번호가 적혀 있어 세지 않는다 */
export const partnerLineCount = async (company: string, db: Db = pool()) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM QUOTATION_LINE WHERE ${copyIsSql("quo_company")} AND NOT ${cardLineSql("QUOTATION_LINE.")}`, [teamName(company)], db))?.n ?? 0);
/** 이 업체의 페이먼트 수: 이 업체명으로 올린 것과, 예전 업체명으로 올린 것(번호로 이음. paymentPartner.payPartnerIs) */
export const partnerPayCount = async (company: string, db: Db = pool()) => {
  const is = payPartnerIs(company);
  return Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM QUOTATION_PAYMENT A WHERE ${is.sql}`, is.params, db))?.n ?? 0);
};
/** 이 등록을 지우면 그 업체명으로 페이먼트를 만들 수 없게 되는가(sole). lastAcc: 같은 이름의 다른 등록은 있지만 쓸 수 있는 계좌는 이 등록뿐 */
function soleName(p: { num: number; company: string | null; acc: PartnerAccount }, regs: Awaited<ReturnType<typeof registeredOf>>) {
  const name = teamName(p.company), others = (regs.get(name) ?? []).filter((x) => x.num !== p.num);
  const lastAcc = others.length > 0 && usableAccount(p.acc) && !others.some((x) => usableAccount(x.acc));
  return { sole: !!name && (!others.length || lastAcc), lastAcc };
}
/**
 * 업체 삭제: 업체 행을 잠그고, 나눠 둔 계좌(app_partner_account)·더 적어 둔 것(app_partner_info)·업체 행·변경 기록(alsoDo)을 한 트랜잭션으로 지운다.
 * 견적 항목이나 페이먼트에 쓰인 업체는 지우지 않는다: 지우면 그 항목으로 페이먼트를 만들 수 없고, 올린 페이먼트의 계좌를 견줄 곳이 없어진다. 「사용 중지」를 쓴다.
 * 같은 이름의 다른 등록(다른 계좌)이 남아 있으면 이름은 그대로 살아 있으므로 지울 수 있다. 다만 입금 계좌로 쓸 수 있는 등록이 이것뿐이면 역시 막는다.
 * seen: 목록을 열 때의 지문(verOf(p, PARTNER_VER)). 그사이 바뀌었으면 지우지 않는다(5차 검토 31)
 * 반환: 지운 업체. 그사이 지워졌으면 null.
 */
export async function deletePartner(num: number, seen: string, alsoDo?: (c: PoolConnection, r: { before: PartnerFull }) => Promise<unknown>): Promise<{ before: PartnerFull } | null> {
  return tx(async (c) => {
    if (!(await one("SELECT num FROM fone_partners WHERE num = ? FOR UPDATE", [num], c))) return null;
    const { acc, ...before } = (await partnerWithAcc(num, c))!;
    const name = teamName(before.company);
    const regs = await registeredOf([name], c);
    const { sole, lastAcc } = soleName({ num, company: name, acc }, regs);
    if (sole) {
      const lines = await partnerLineCount(name, c), pays = await partnerPayCount(name, c);
      const used = [lines ? `견적 항목 ${lines}건` : "", pays ? `페이먼트 ${pays}건` : ""].filter(Boolean).join(", ");
      if (used && lastAcc)
        throw new FormError(`「${name}」${josa(name, "은는")} ${used}에서 사용 중이고, 같은 업체명의 다른 등록에는 페이먼트에 사용할 수 있는 계좌가 없어 삭제할 수 없습니다. 다른 등록의 은행·계좌번호·예금주를 먼저 채우거나 「사용 중지」를 눌러 주세요.`);
      if (used)
        throw new FormError(`「${name}」${josa(name, "은는")} ${used}에 사용 중이어서 삭제할 수 없습니다.${Number(before.stopped) ? " 이미 사용 중지한 업체라 새 항목에는 선택할 수 없습니다." : " 더 이상 사용하지 않는 업체면 「사용 중지」를 눌러 주세요. 이미 입력된 항목은 그대로 유지되고 새 항목에서만 선택할 수 없게 됩니다."}`);
    }
    checkSeen(seen, before, PARTNER_VER, STALE_DELETE);
    const left = (regs.get(name) ?? []).filter((x) => x.num !== num);
    await moveLinks(num, (left.find((x) => usableAccount(x.acc)) ?? left[0])?.num, c);
    await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [num], c);
    await exec("DELETE FROM app_partner_info WHERE partner_num = ?", [num], c);
    await exec("DELETE FROM fone_partners WHERE num = ?", [num], c);
    if (alsoDo) await alsoDo(c, { before });
    return { before };
  }, PARTNER_LOCK, { readCommitted: true });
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
  // 이미 적혀 있던 번호는 카드를 지웠거나 등록이 없어도 그대로 둘 수 있다(저장할 때 다시 보는 holdCard 와 같은 규칙)
  if (n && n === (keep ?? "").trim()) return "";
  if ((await pickableCards()).some((c) => (c.card_num ?? "").trim() === n)) return "";
  const off = (await listCards()).find((c) => (c.card_num ?? "").trim() === n);
  if (!off) return n ? `카드번호 「${n}」${josa(n, "은는")} 등록되어 있지 않습니다. 그사이 번호가 바뀌었거나 삭제되었을 수 있으니 카드를 다시 선택해 주세요.` : "사용한 카드를 선택해 주세요.";
  return cardStopNote(String(off.card_name ?? n));
}
const cardStopNote = (name: string) => `「${name}」${josa(name, "은는")} 사용 중지한 카드입니다. 다른 카드를 선택해 주세요.`;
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
/**
 * 사용 중지·다시 사용과 같은 트랜잭션에서 할 일(변경 기록). name: 잠근 뒤 읽은 이름(화면이 읽어 둔 이름은 그사이 바뀌었을 수 있다, 4차 검토 14와 같은 원인).
 * under: 소분류일 때, 그 위 대분류가 사용 중지면 그 이름(다시 사용해도 아직 고를 수 없다)
 */
type OffDo = (c: PoolConnection, name: string, under?: string) => Promise<unknown>;
/**
 * 카드번호 겹침 검사 하나. 화면 저장 전에 한 번(바로 안내), 저장 트랜잭션 안에서 잠금을 잡고 한 번 더 부른다
 * (옛 표에는 유일 조건을 걸 수 없어(전환 뒤) 동시에 저장하면 둘 다 통과하던 것을 잠금으로 차례로 돌린다).
 */
export async function cardNumberTaken(cardNum: string, exceptId = 0, db: Db = pool()): Promise<string> {
  const dup = await one<Card>(`${CARD_SELECT} WHERE ${copyIsSql("K.card_num")} AND K.num <> ? ORDER BY K.num ASC LIMIT 1`, [cardNum.trim(), exceptId], db);
  return dup ? `카드번호 「${cardNum}」${josa(String(cardNum), "은는")} 이미 「${dup.card_name ?? ""}」로 등록되어 있습니다.` : "";
}
export const CARD_LOCK = { name: "plant8:card-master", busy: () => new FormError(busyText("카드 저장")) };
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
/** 보유 법인카드 화면(수정·삭제) 지문에 쓰는 칸: 수정 칸 전부(동시-14)와, 지우면 함께 없어지는 사용 중지 표시(app_card_off) */
export const CARD_MASTER_VER = ["card_name", "card_num", "stopped"];
export async function updateCard(
  num: number,
  /** 화면을 열 때의 지문(verOf(card, CARD_MASTER_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh) */
  seen: string,
  name: string,
  cardNum: string,
  /** 같은 트랜잭션에서 할 일(변경 기록). before: 잠근 뒤 읽은 저장 전 모습 */
  alsoDo?: (c: PoolConnection, r: { before: Card; moved: number; locked: number }) => Promise<unknown>,
): Promise<{ moved: number; locked: number; before: Card; /** 같은 번호의 다른 카드가 있어 내역을 옮기지 않았다 */ shared: boolean }> {
  return tx(async (c) => {
    // 잠근 뒤 지문을 견준다: 예전엔 지문이 없어 두 사람이 같은 카드를 고치면 뒤 사람이 앞 사람 것을 말없이 덮었다
    const before = await lockFresh<Card>(c, { table: "fone_card", key: "num", id: num, seen, keys: CARD_MASTER_VER, gone: "그사이 삭제된 카드입니다.", cols: "num, card_name, card_num", more: () => getCard(num, c) });
    await assertCardNumberFree(cardNum, num, c);
    await exec("UPDATE fone_card SET card_name = ?, card_num = ? WHERE num = ?", [name, cardNum, num], c);
    const old = (before.card_num ?? "").trim();
    // 법카 줄은 줄 상태 규칙 하나(rules.cardLineSql)로 고른다: 예전엔 card_num 칸만 보아 「법카사용」 상태로만 적힌 옛 줄은 예전 번호로 남았다.
    // 돌려주는 건수는 사용 내역과 견적 줄을 합친 것이다(줄에서 잠겨 남은 것도 안내에 들어가게)
    const move = !!old && old !== cardNum.trim();
    // 같은 번호로 등록된 다른 카드가 있으면(옛 자료) 어느 카드로 쓴 내역인지 알 수 없어 그대로 둔다(클라이언트 코드의 sharedCode 와 같은 규칙). 예전엔 다른 카드의 내역까지 새 번호로 옮겼다
    const shared = move && !!(await one(`SELECT num FROM fone_card WHERE ${copyIsSql("card_num")} AND num <> ? LIMIT 1`, [old, num], c));
    // 견적 줄 → 카드 사용 차례(잠그는 차례, 분류 이름 바꾸기 renameCopied 와 같게): 거꾸로면 두 이름 바꾸기가 서로 기다렸다(5차 검토 42)
    const r = !move || shared ? { moved: 0, locked: 0 } : await renameCopies(old, cardNum, [
      { table: "QUOTATION_LINE", col: "quo_company", pro: "pro_num", where: cardLineSql("QUOTATION_LINE.") },
      { table: "CARD_USED", col: "card_gbn", pro: "event_num" },
    ], c);
    if (alsoDo) await alsoDo(c, { before, ...r });
    return { ...r, before, shared };
  }, CARD_LOCK, RENAME_TX);
}
/**
 * 카드 사용을 저장하는 트랜잭션 안에서 고른 카드 행을 FOR SHARE 로 잡는다(분류의 resolveCategory 와 같은 방식).
 * 저장이 끝날 때까지 카드 지우기(deleteUnused)·사용 중지(setCardOff)가 기다리고, 그쪽이 먼저 끝났으면 저장을 멈춘다.
 * keep: 고치는 내역에 이미 적혀 있던 카드번호(옛 자료에 남은 번호는 그대로 둘 수 있다)
 */
export async function holdCard(cardNum: string, c: Db, keep?: string | null) {
  const n = cardNum.trim();
  const kept = n === (keep ?? "").trim();
  const r = await holdNamed(c, "fone_card", copyIsSql("card_num"), [n], "SELECT card_id FROM app_card_off WHERE card_id = ?");
  if (r.stopped && !kept) throw new FormError(cardStopNote((await one<{ card_name: string | null }>(`SELECT card_name FROM fone_card WHERE ${copyIsSql("card_num")} LIMIT 1`, [n], c))?.card_name || n));
  if (!r.held && !kept) throw new FormError("선택한 카드가 그사이 삭제되었습니다. 화면을 새로 불러와 다른 카드를 선택해 주세요.");
}
/**
 * 목록에서 「삭제」를 미리 막을 것을 고르려고 한 번에 센다: 등록 번호 → 그 이름·코드를 쓰는 건수(쓰이지 않으면 없음).
 * 견주는 규칙은 지울 때 하나씩 세는 것(copyIsSql)과 같다: 앞뒤 빈칸을 지우고 DB 가 견주며, 이름이 비었으면 세지 않는다(tests/delete-off.test.ts 가 견준다).
 * names: 화면에 보이는 등록의 이름·코드만 센다.
 */
async function usedCounts(m: { table: string; col: string }, use: { table: string; col: string; where?: string }, names: (string | null)[]): Promise<Map<number, number>> {
  const only = [...new Set(names.map(teamName).filter(Boolean))], at = only.map(() => "?").join(",");
  if (!only.length) return new Map();
  const list = await rows<{ num: number; n: number }>(
    `SELECT M.num, U.n FROM (SELECT num, ${teamNameSql(m.col)} k FROM ${m.table} WHERE ${teamNameSql(m.col)} IN (${at})) M
     JOIN (SELECT ${teamNameSql(use.col)} k, COUNT(*) n FROM ${use.table} WHERE ${teamNameSql(use.col)} IN (${at})${use.where ? ` AND ${use.where}` : ""} GROUP BY k) U ON U.k = M.k`, [...only, ...only]);
  return new Map(list.map((r) => [Number(r.num), Number(r.n)]));
}
export const cardUseCounts = (names: (string | null)[]) => usedCounts({ table: "fone_card", col: "card_num" }, { table: "CARD_USED", col: "card_gbn" }, names);
export const clientProjectCounts = (names: (string | null)[]) => usedCounts({ table: "fone_client", col: "partner_id" }, { table: "fone_project", col: "client" }, names);
/** 지울 수 없는 업체의 번호: 쓰인 업체 가운데, 남는 다른 등록이 그 이름을 대신할 수 없는 것 (deletePartner 와 같은 규칙) */
export async function partnersInUse(list: { num: number; company: string | null; acc: PartnerAccount }[]): Promise<Set<number>> {
  const at = { table: "fone_partners", col: "company" }, names = list.map((p) => p.company ?? "");
  const [lines, pays, linked, regs] = await Promise.all([
    usedCounts(at, { table: "QUOTATION_LINE", col: "quo_company", where: `NOT ${cardLineSql("QUOTATION_LINE.")}` }, names),
    usedCounts(at, { table: "QUOTATION_PAYMENT", col: "com_name" }, names),
    linkedNames(names),
    registeredOf(names),
  ]);
  return new Set(list.filter((p) => (lines.has(p.num) || pays.has(p.num) || linked.has(p.num)) && soleName(p, regs).sole).map((p) => p.num));
}
/** 번호가 비었으면 0 (clientProjectCount 와 같은 까닭) */
export const cardUseCount = async (cardNum: string | null, db: Db = pool()) =>
  !teamName(cardNum) ? 0 : Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM CARD_USED WHERE ${copyIsSql("card_gbn")}`, [teamName(cardNum)], db))?.n ?? 0);
/** why: 아직 쓰는 곳이 있으면 안내 문구 (deleteUnused) */
export const deleteCard = (num: number, seen: string, why: InUse<Card>, gone?: Gone<Card>) =>
  deleteUnused<Card>({ table: "fone_card", key: "num", id: num, seen, keys: CARD_MASTER_VER, get: getCard }, why, async (c) => {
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
const STOP1 = (name: string) => `대분류 「${name}」${josa(name, "은는")} 사용 중지한 분류입니다. 다른 대분류를 선택해 주세요.`;
const STOP2 = (name: string) => `소분류 「${name}」${josa(name, "은는")} 사용 중지한 분류입니다. 다른 소분류를 선택해 주세요.`;
/** 소분류 자체는 쓰는 중인데 그 위 대분류를 중지한 경우 (적혀 있던 소분류만 그대로 둘 수 있다) */
const STOP_UNDER = (name1: string) => `대분류 「${name1}」${josa(name1, "을를")} 사용 중지해서 그 아래 소분류는 새로 선택할 수 없습니다. 저장된 소분류를 그대로 두거나 다른 대분류를 선택해 주세요.`;
const stop2Note = (all1: Cate1[], x: Pick<Cate2, "CATE_NUM" | "SUBCATE_TIT" | "stopped">) => {
  const up = all1.find((c) => c.cate_num === Number(x.CATE_NUM));
  return !Number(x.stopped) && up && Number(up.stopped) ? STOP_UNDER(up.cate_title) : STOP2((x.SUBCATE_TIT ?? "").trim());
};
const GONE = (what: string) => `선택한 ${what}가 그사이 삭제되었습니다. 화면을 새로 불러와 다시 선택해 주세요.`;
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
    if (cate1 === CATE1_ETC) return "대분류 '기타'는 소분류를 선택하지 않고 소분류 이름을 직접 입력합니다. 화면을 새로 불러와 다시 입력해 주세요.";
    const c2 = all2.find((x) => x.NUM === cate2);
    if (!c2) return GONE("소분류");
    if (Number(c2.CATE_NUM) !== cate1) return "선택한 소분류가 그 대분류 아래의 것이 아닙니다. 대분류를 다시 선택한 뒤 소분류를 선택해 주세요.";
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
    let under: string | undefined;
    if (level === 2) {
      // 대분류를 먼저 잡는다(대분류 → 소분류 차례). 소분류의 대분류는 바뀌지 않는다
      const p = Number((await getCate2(num, c))?.CATE_NUM ?? 0);
      const up = await one<{ t: string }>("SELECT cate_title t FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR SHARE", [p], c);
      if (up && (await one("SELECT cate_id FROM app_cate_off WHERE level = 1 AND cate_id = ? FOR SHARE", [p], c))) under = up.t;
    }
    const now = await one<{ name: string | null }>(
      // 저장(resolveCategory)이 이 행을 FOR SHARE 로 잡고 중지됐는지 본다: 중지도 FOR SHARE 로 잡으면 둘이 함께 지나가 중지한 분류가 저장된다
      level === 1 ? "SELECT cate_title name FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR UPDATE" : "SELECT SUBCATE_TIT name FROM REPORT_CATEGORY2 WHERE NUM = ? FOR UPDATE", [num], c);
    if (!now) throw new FormError("그사이 삭제된 분류입니다. 화면을 새로 불러와 주세요.");
    const r = on
      ? await exec("INSERT IGNORE INTO app_cate_off (level, cate_id, off_at, off_by) VALUES (?, ?, ?, ?)", [level, num, nowKst(), by], c)
      : await exec("DELETE FROM app_cate_off WHERE level = ? AND cate_id = ?", [level, num], c);
    if (r.affectedRows && alsoDo) await alsoDo(c, now.name ?? "", under);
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
export const getCate1 = (num: number, db: Db = pool()) => one<Cate1>(`${CATE1_SELECT} WHERE C.cate_num = ?`, [num], db);
export const getCate2 = (num: number, db: Db = pool()) => one<Cate2>(`${CATE2_SELECT} WHERE C.NUM = ?`, [num], db);
/** 분류 화면(수정·삭제) 지문에 쓰는 칸 (동시-13): 대분류는 이름, 소분류는 이름·순서. 지우면 함께 없어지는 사용 중지 표시(app_cate_off)도 넣는다 */
export const CATE1_VER = ["cate_title", "stopped"];
export const CATE2_VER = ["SUBCATE_TIT", "SUBCATE_ALIGN", "stopped"];
/**
 * 대분류 이름 겹침 검사 하나. 추가·이름 바꾸기 모두 이 잠금 안에서 한 번 더 본다(소분류의 cate2Lock 과 같은 방식):
 * 예전엔 잠금 없이 검사해 두 사람이 동시에 같은 이름으로 추가·바꾸면 둘 다 통과했다.
 */
export const CATE1_LOCK = { name: "plant8:cate1", busy: () => new FormError(busyText("대분류 저장")) };
export const cate1Taken = (title: string, exceptNum = 0, db: Db = pool()) =>
  one<Cate1>(`${CATE1_SELECT} WHERE ${copyIsSql("C.cate_title")} AND C.cate_num <> ? LIMIT 1`, [title.trim(), exceptNum], db);
async function assertCate1Free(title: string, exceptNum: number, c: Db) {
  if (await cate1Taken(title, exceptNum, c)) throw new FormError(`대분류 「${title}」${josa(String(title), "은는")} 이미 있습니다.`);
}
/**
 * 그 대분류 아래의 소분류인가. 대분류 번호가 글자 칸이라 옛 자료의 「07」·빈칸 붙은 값도 화면(Number)과 같게 7 로 본다.
 * 글자 그대로 견주면 화면에는 보이는 소분류를 못 세어 대분류가 지워지거나 이름이 따라 바뀌지 않았다
 */
const UNDER_CATE1 = `REGEXP_REPLACE(${teamNameSql("CATE_NUM")}, '^0+', '') = ?`;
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
    const before = await lockFresh<Cate1>(c, { table: "REPORT_CATEGORY1", key: "cate_num", id: num, seen, keys: CATE1_VER, gone: "그사이 삭제된 대분류입니다.", cols: "cate_num, cate_title", more: () => getCate1(num, c) });
    if (title === before.cate_title) return { moved: 0, before, same: true };
    await assertCate1Free(title, num, c);
    await exec("UPDATE REPORT_CATEGORY1 SET cate_title = ? WHERE cate_num = ?", [title, num], c);
    await exec(`UPDATE REPORT_CATEGORY2 SET CATE_TIT = ? WHERE ${UNDER_CATE1}`, [title, String(num)], c);
    const moved = await renameCopied(1, num, before.cate_title, title, c);
    if (alsoDo) await alsoDo(c, { before, moved });
    return { moved, before, same: false };
  }, CATE1_LOCK, RENAME_TX);
export const cate2CountOf = async (cate1: number, db: Db = pool()) =>
  Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM REPORT_CATEGORY2 WHERE ${UNDER_CATE1}`, [String(cate1)], db))?.n ?? 0);
/** why: 아직 쓰는 곳(소분류·줄·카드 내역)이 있으면 안내 문구 (deleteUnused) */
export const deleteCate1 = (num: number, seen: string, why: InUse<Cate1>, gone?: Gone<Cate1>) =>
  deleteUnused<Cate1>({ table: "REPORT_CATEGORY1", key: "cate_num", id: num, seen, keys: CATE1_VER, get: getCate1 }, why, async (c) => {
    await exec("DELETE FROM app_cate_off WHERE level = 1 AND cate_id = ?", [num], c);
    await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [num], c);
  }, gone);
/**
 * 같은 대분류 안 소분류 이름 겹침 검사 하나 (카드번호와 같은 방식: 저장 전 안내 + 저장 트랜잭션 안에서 잠금을 잡고 한 번 더)
 */
export async function cate2NameTaken(cate1: number, title: string, exceptNum = 0, db: Db = pool()): Promise<boolean> {
  const r = await one<{ n: number }>(`SELECT COUNT(*) n FROM REPORT_CATEGORY2 WHERE ${UNDER_CATE1} AND ${copyIsSql("SUBCATE_TIT")} AND NUM <> ?`, [String(cate1), title.trim(), exceptNum], db);
  return Number(r?.n ?? 0) > 0;
}
/** 15분 가져오기도 같은 표를 바꿀 때 이 잠금을 잡는다(scripts/syncNameLock.ts) */
export const cate2Lock = (cate1: number) => ({ name: `plant8:cate2:${cate1}`, busy: () => new FormError(busyText("소분류 저장")) });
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
    const before = await lockFresh<Cate2>(c, { table: "REPORT_CATEGORY2", key: "NUM", id: num, seen, keys: CATE2_VER, gone: "그사이 삭제된 소분류입니다.", cols: "NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN", more: () => getCate2(num, c) });
    const from = before.SUBCATE_TIT;
    if (title === from && align === Number(before.SUBCATE_ALIGN ?? 0)) return { moved: 0, before, same: true };
    if (title.trim() !== from.trim()) await assertCate2Free(cate1, title, num, c);
    await exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_TIT = ?, SUBCATE_ALIGN = ? WHERE NUM = ?", [title, align, num], c);
    const moved = title === from ? 0 : await renameCopied(2, num, from, title, c);
    if (alsoDo) await alsoDo(c, { before, moved });
    return { moved, before, same: false };
  }, cate2Lock(cate1), RENAME_TX);
export const deleteCate2 = (num: number, seen: string, why: InUse<Cate2>, gone?: Gone<Cate2>) =>
  deleteUnused<Cate2>({ table: "REPORT_CATEGORY2", key: "NUM", id: num, seen, keys: CATE2_VER, get: getCate2 }, why, async (c) => {
    await exec("DELETE FROM app_cate_off WHERE level = 2 AND cate_id = ?", [num], c);
    await exec("DELETE FROM REPORT_CATEGORY2 WHERE NUM = ?", [num], c);
  }, gone);
export async function usageOfCate(level: 1 | 2, num: number, db: Db = pool()): Promise<number> {
  const col = level === 1 ? "cate1_num" : "cate2_num";
  let n = 0;
  for (const t of ["QUOTATION_LINE", "CARD_USED"]) n += Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`, [num], db))?.n ?? 0);
  return n;
}

/**
 * 줄에 복사해 둘 분류 이름 (옛 insert_quotation_line 규칙). 저장 트랜잭션 안에서 그 연결(db)로 부른다.
 * 고른 분류 행을 FOR SHARE 로 잡아, 저장이 끝날 때까지 관리 화면의 분류 지우기(deleteUnused)가 기다리게 한다.
 * 화면 검사(cateChoiceNote)와 저장 사이에 분류가 지워지거나 사용 중지됐으면 멈춘다: 잠근 행으로 같은 규칙(cateChoiceProblem)을 다시 본다.
 * 중지 여부도 잠가 읽는다(트랜잭션 처음의 사진이 아니라 지금 값).
 * keep: 고치는 중인 내역에 이미 적혀 있던 분류. 옛 자료엔 분류표에 없는 번호가 있어 그 짝은 그대로 둘 수 있다(cateChoiceProblem 과 같은 규칙).
 * 잠그는 차례의 끝쪽(참조 자료)이라 고칠 줄을 모두 잠근 뒤에 부른다. 차례는 db.ts 의 tx 주석.
 */
export async function resolveCategory(
  cate1: number, cate2: number, cate1Text: string, cate2Text: string, db: Db, keep?: { cate1?: number | null; cate2?: number | null },
) {
  const c1 = await one<Omit<Cate1, "stopped">>("SELECT cate_num, cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ? FOR SHARE", [cate1], db);
  const free2 = isFreeCate2(cate2);
  const c2 = free2 && !cate2
    ? undefined
    : await one<Omit<Cate2, "stopped">>("SELECT NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 WHERE NUM = ? FOR SHARE", [cate2], db);
  const stopped = async (level: 1 | 2, id: number) =>
    (await one("SELECT cate_id FROM app_cate_off WHERE level = ? AND cate_id = ? FOR SHARE", [level, id], db)) ? 1 : 0;
  const problem = cateChoiceProblem(
    c1 ? [{ ...c1, stopped: await stopped(1, cate1) }] : [], c2 ? [{ ...c2, stopped: await stopped(2, cate2) }] : [], cate1, cate2, keep);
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
