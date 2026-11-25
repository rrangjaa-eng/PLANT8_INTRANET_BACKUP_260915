/**
 * 예전 인트라넷(AWS)에서 "바뀐 것만" 새 DB에 반영한다. 표를 통째로 바꾸지 않는다.
 *
 *   base  = 지난번에 반영한 AWS 덤프 (DB 이름 <DB>_aws)
 *   stage = 이번에 받은 AWS 덤프     (DB 이름 <DB>_aws_new)
 *   live  = 새 인트라넷이 쓰는 DB
 *
 * base와 stage를 기본 키로 견주어 AWS에서 추가·수정·삭제된 줄을 찾고 live에 옮긴다.
 *   추가: live에 없으면 넣는다. 같은 번호가 이미 있고 내용이 다르면 AWS 것으로 바꾸고 기록한다
 *         (새 인트라넷·구버전 자료는 번호 1,000,000부터 써서 평소에는 겹치지 않는다).
 *   수정: 칸 단위. AWS에서 바뀐 칸만, live가 base와 같을 때(새 인트라넷에서 손대지 않았을 때) 바꾼다.
 *         같은 칸을 양쪽에서 다르게 고쳤으면 live 값을 두고 기록한다.
 *   삭제: live 줄이 base와 같으면 지운다. 새 인트라넷에서 고친 줄이면 두고 기록한다.
 * live에만 있는 줄(새 인트라넷에서 입력, 구버전 cafe24 자료)은 건드리지 않는다.
 * 한 트랜잭션으로 반영하고, 끝난 뒤 stage를 base로 올린다. 중간에 끊겨 다시 돌아도 결과가 같다.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

/** 새 인트라넷·구버전 자료가 쓰는 번호의 시작. AWS가 매기는 번호와 겹치지 않게 한다. */
export const NATIVE_ID_START = 1_000_000;
/** 가져오지 않는 표: 옛 로그인 세션 */
const SKIP_TABLES = new Set(["ci_sessions"]);

export type MergeNames = { live: string; base: string; stage: string };
export type TableResult = { table: string; inserted: number; updated: number; deleted: number; conflicts: number };
export type MergeResult = {
  tables: TableResult[];
  inserted: number;
  updated: number;
  deleted: number;
  conflicts: number;
  /** 비밀번호가 AWS에서 바뀌었거나 새로 생긴 직원 (해시를 다시 만들 대상) */
  passwordChanged: string[];
  /** AWS 줄 가운데 live와 내용이 다른 줄 수(새 인트라넷에서 고쳤거나 충돌로 남긴 줄). 0이면 AWS 자료가 그대로 보인다 */
  differing: number;
  /** AWS 줄 가운데 live에 없는 줄 수(새 인트라넷에서 지운 줄) */
  missing: number;
  /** 양쪽에 따로 입력한 것으로 보이는 건 */
  duplicates: number;
};

const q = (s: string) => "`" + s.replace(/`/g, "``") + "`";
const t = (db: string, table: string) => `${q(db)}.${q(table)}`;
/** 글자 대소문자·끝 공백까지 구분해 견준다(기본 정렬 규칙은 'a'와 'A'를 같다고 본다) */
const same = (a: string, b: string) => `(BINARY ${a} <=> BINARY ${b})`;

async function rowsOf<T>(c: PoolConnection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await c.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}
async function affected(c: PoolConnection, sql: string, params: unknown[] = []): Promise<number> {
  const [r] = await c.query(sql, params);
  return (r as { affectedRows?: number }).affectedRows ?? 0;
}
async function count(c: PoolConnection, sql: string): Promise<number> {
  return Number((await rowsOf<{ n: number }>(c, sql))[0]?.n ?? 0);
}

async function tablesOf(c: PoolConnection, db: string): Promise<string[]> {
  const r = await rowsOf<{ n: string }>(
    c,
    "SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [db],
  );
  return r.map((x) => x.n);
}
async function columnsOf(c: PoolConnection, db: string, table: string): Promise<{ name: string; pk: boolean }[]> {
  const r = await rowsOf<{ n: string; k: string }>(
    c,
    "SELECT COLUMN_NAME n, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
    [db, table],
  );
  return r.map((x) => ({ name: x.n, pk: x.k === "PRI" }));
}

export async function dbExists(c: PoolConnection, db: string): Promise<boolean> {
  return (await rowsOf(c, "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [db])).length > 0;
}

/** 새 인트라넷에서 새로 만드는 줄이 1,000,000번부터 번호를 받게 한다(이미 그 위면 그대로) */
export async function ensureIdBands(c: PoolConnection, live: string, log: (m: string) => void = () => {}) {
  const r = await rowsOf<{ n: string; a: number }>(
    c,
    "SELECT TABLE_NAME n, AUTO_INCREMENT a FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND AUTO_INCREMENT IS NOT NULL AND TABLE_NAME NOT LIKE 'app\\_%'",
    [live],
  );
  for (const x of r) {
    if (SKIP_TABLES.has(x.n)) continue;
    // information_schema 값은 늦게 바뀔 수 있어 실제 최댓값도 함께 본다
    const cols = await columnsOf(c, live, x.n);
    const pk = cols.filter((k) => k.pk);
    if (pk.length !== 1) continue;
    const max = await count(c, `SELECT COALESCE(MAX(${q(pk[0].name)}), 0) n FROM ${t(live, x.n)}`);
    if (Number(x.a) >= NATIVE_ID_START || max >= NATIVE_ID_START) continue;
    await c.query(`ALTER TABLE ${t(live, x.n)} AUTO_INCREMENT = ${NATIVE_ID_START}`);
    log(`${x.n}: 새 번호를 ${NATIVE_ID_START.toLocaleString("en-US")}부터 쓰도록 맞춤`);
  }
}

async function ensureLog(c: PoolConnection, live: string) {
  await c.query(
    `CREATE TABLE IF NOT EXISTS ${t(live, "app_sync_log")} (
       id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
       run_at DATETIME NOT NULL,
       kind VARCHAR(20) NOT NULL,
       tbl VARCHAR(64) NOT NULL,
       pk VARCHAR(100) NOT NULL,
       detail VARCHAR(500) NOT NULL,
       KEY idx_run (run_at), KEY idx_kind (kind, tbl, pk)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  );
}

/** AWS에서 달라진 것을 live에 반영한다. base가 비어 있어도(첫 실행) 돈다: 그때는 stage의 모든 줄을 "추가"로 본다. */
export async function mergeAws(c: PoolConnection, names: MergeNames, log: (m: string) => void = () => {}): Promise<MergeResult> {
  const { live, base, stage } = names;
  await c.query("SET SESSION sql_mode = ''"); // 옛 자료의 0000-00-00 날짜를 그대로 옮기기 위함
  await c.query("SET SESSION group_concat_max_len = 1000000");
  await ensureLog(c, live);
  const stageTables = (await tablesOf(c, stage)).filter((x) => !SKIP_TABLES.has(x) && !x.startsWith("app_"));
  const baseTables = new Set(await tablesOf(c, base));
  const liveTables = new Set(await tablesOf(c, live));
  const runAt = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace("T", " ");
  const out: MergeResult = { tables: [], inserted: 0, updated: 0, deleted: 0, conflicts: 0, passwordChanged: [], differing: 0, missing: 0, duplicates: 0 };

  // 표·칸 구성이 다르면 손대지 않고 멈춘다 (DDL은 트랜잭션 밖에서 먼저)
  const plan: { table: string; cols: string[]; pk: string[]; hasBase: boolean }[] = [];
  for (const table of stageTables) {
    const sc = await columnsOf(c, stage, table);
    const pk = sc.filter((x) => x.pk).map((x) => x.name);
    if (!pk.length) throw new Error(`${table}: 기본 키가 없어 바뀐 줄을 가려낼 수 없습니다`);
    if (!liveTables.has(table)) {
      await c.query(`CREATE TABLE ${t(live, table)} LIKE ${t(stage, table)}`);
      log(`${table}: 새 표를 만듦`);
    }
    const lc = (await columnsOf(c, live, table)).map((x) => x.name);
    const names_ = sc.map((x) => x.name);
    const miss = names_.filter((n) => !lc.includes(n));
    if (miss.length) throw new Error(`${table}: 예전 인트라넷에 새 칸(${miss.join(", ")})이 생겼습니다. 새 DB에 칸을 먼저 만들어야 합니다`);
    let hasBase = baseTables.has(table);
    if (hasBase) {
      const bc = (await columnsOf(c, base, table)).map((x) => x.name);
      if (names_.some((n) => !bc.includes(n))) hasBase = false; // 칸이 달라졌으면 이번 회차는 전부 "추가"로 견준다
    }
    plan.push({ table, cols: names_, pk, hasBase });
  }

  // 직원 비밀번호: AWS에서 새로 생겼거나 바뀐 사람만 해시를 다시 만든다(새 인트라넷에서 바꾼 비밀번호는 지킨다)
  const member = plan.find((p) => p.table === "fone_member");
  if (member) {
    const r = await rowsOf<{ neo_id: string }>(
      c,
      member.hasBase
        ? `SELECT n.neo_id FROM ${t(stage, "fone_member")} n LEFT JOIN ${t(base, "fone_member")} b ON b.neo_no = n.neo_no
           WHERE n.neo_id IS NOT NULL AND n.neo_pass <> '' AND (b.neo_no IS NULL OR NOT ${same("b.neo_pass", "n.neo_pass")} OR NOT ${same("b.neo_id", "n.neo_id")})`
        : `SELECT n.neo_id FROM ${t(stage, "fone_member")} n LEFT JOIN ${t(live, "fone_member")} l ON l.neo_no = n.neo_no
           WHERE n.neo_id IS NOT NULL AND n.neo_pass <> '' AND (l.neo_no IS NULL OR NOT ${same("l.neo_pass", "n.neo_pass")} OR NOT ${same("l.neo_id", "n.neo_id")})`,
    );
    out.passwordChanged = r.map((x) => x.neo_id);
  }

  await c.beginTransaction();
  try {
    for (const p of plan) {
      const L = t(live, p.table), B = t(base, p.table), N = t(stage, p.table);
      const on = (a: string, b: string) => p.pk.map((k) => `${a}.${q(k)} = ${b}.${q(k)}`).join(" AND ");
      const pkText = (a: string) => `CONCAT_WS(',', ${p.pk.map((k) => `${a}.${q(k)}`).join(", ")})`;
      const data = p.cols.filter((k) => !p.pk.includes(k));
      const colList = p.cols.map(q).join(", ");
      const rowSame = (a: string, b: string) => (data.length ? data.map((k) => same(`${a}.${q(k)}`, `${b}.${q(k)}`)).join(" AND ") : "1");
      const firstPk = q(p.pk[0]);
      const res: TableResult = { table: p.table, inserted: 0, updated: 0, deleted: 0, conflicts: 0 };
      const note = (kind: string, where: string, detail: string, from: string) =>
        affected(
          c,
          `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) SELECT ?, ?, ?, LEFT(${pkText("x")}, 100), ? FROM ${from} WHERE ${where}`,
          [runAt, kind, p.table, detail],
        );
      // AWS에서 새로 생긴 줄
      const isNew = p.hasBase ? `NOT EXISTS (SELECT 1 FROM ${B} b WHERE ${on("b", "x")})` : "1";
      // 같은 번호가 live에 이미 있고 내용이 다르면 AWS 것으로 바꾼다
      if (data.length) {
        const clash = `${isNew} AND NOT (${rowSame("l", "x")})`;
        const n = await note("번호겹침", clash, "같은 번호의 새 인트라넷 자료를 예전 인트라넷 자료로 바꿈", `${N} x JOIN ${L} l ON ${on("l", "x")}`);
        if (n) {
          await c.query(`UPDATE ${L} l JOIN ${N} x ON ${on("l", "x")} SET ${data.map((k) => `l.${q(k)} = x.${q(k)}`).join(", ")} WHERE ${isNew}`);
          res.conflicts += n;
          res.updated += n;
        }
      }
      res.inserted += await affected(
        c,
        `INSERT INTO ${L} (${colList}) SELECT ${p.cols.map((k) => `x.${q(k)}`).join(", ")} FROM ${N} x
         WHERE ${isNew} AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "x")})`,
      );
      if (p.hasBase) {
        // AWS에서 지워진 줄
        const gone = `NOT EXISTS (SELECT 1 FROM ${N} n WHERE ${on("n", "x")})`;
        if (data.length) {
          res.conflicts += await note("삭제안함", `${gone} AND NOT (${rowSame("l", "x")})`, "예전 인트라넷에서는 지워졌지만 새 인트라넷에서 고친 줄이라 남김", `${B} x JOIN ${L} l ON ${on("l", "x")}`);
        }
        res.deleted += await affected(c, `DELETE l FROM ${L} l JOIN ${B} x ON ${on("l", "x")} WHERE ${gone} AND ${rowSame("l", "x")}`);
        // AWS에서 고쳐진 줄: 칸 단위로
        if (data.length) {
          const changed = (k: string) => `NOT ${same(`b.${q(k)}`, `n.${q(k)}`)}`;
          const anyChanged = data.map(changed).join(" OR ");
          const take = (k: string) => `(${changed(k)} AND ${same(`l.${q(k)}`, `b.${q(k)}`)})`;
          const both = (k: string) => `(${changed(k)} AND NOT ${same(`l.${q(k)}`, `b.${q(k)}`)} AND NOT ${same(`l.${q(k)}`, `n.${q(k)}`)})`;
          const join = `${B} b JOIN ${N} n ON ${on("n", "b")} JOIN ${L} l ON ${on("l", "b")}`;
          for (const k of data) {
            const [r] = await c.query<RowDataPacket[]>(
              `SELECT ${pkText("b")} pk FROM ${join} WHERE ${both(k)} LIMIT 200`,
            );
            for (const row of r as unknown as { pk: string }[]) {
              await c.query(`INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) VALUES (?, '양쪽수정', ?, ?, ?)`, [
                runAt, p.table, String(row.pk).slice(0, 100), `${k}: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠`,
              ]);
              res.conflicts++;
            }
          }
          res.conflicts += await affected(
            c,
            `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail)
             SELECT ?, '수정안함', ?, LEFT(${pkText("b")}, 100), '예전 인트라넷에서 고쳤지만 새 인트라넷에서 지운 줄이라 넣지 않음'
             FROM ${B} b JOIN ${N} n ON ${on("n", "b")} WHERE (${anyChanged}) AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "b")})`,
            [runAt, p.table],
          );
          res.updated += await affected(
            c,
            `UPDATE ${L} l JOIN ${B} b ON ${on("l", "b")} JOIN ${N} n ON ${on("n", "b")}
             SET ${data.map((k) => `l.${q(k)} = IF(${take(k)}, n.${q(k)}, l.${q(k)})`).join(", ")}
             WHERE ${data.map(take).join(" OR ")}`,
          );
        }
      }
      // 반영 뒤 견주기: AWS 줄이 live에 그대로 있는가
      out.missing += await count(c, `SELECT COUNT(*) n FROM ${N} x WHERE NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "x")})`);
      if (data.length) out.differing += await count(c, `SELECT COUNT(*) n FROM ${N} x JOIN ${L} l ON ${on("l", "x")} WHERE NOT (${rowSame("l", "x")})`);
      void firstPk;
      if (res.inserted || res.updated || res.deleted || res.conflicts) {
        log(`${p.table}: 추가 ${res.inserted}, 수정 ${res.updated}, 삭제 ${res.deleted}${res.conflicts ? `, 확인 필요 ${res.conflicts}` : ""}`);
      }
      out.tables.push(res);
      out.inserted += res.inserted; out.updated += res.updated; out.deleted += res.deleted; out.conflicts += res.conflicts;
    }
    out.duplicates = await markDuplicates(c, live, stage, runAt);
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  }
  return out;
}

/**
 * 양쪽에 따로 입력한 것으로 보이는 건을 기록한다(합치거나 지우지 않는다. 관리자 확인용).
 * 새 인트라넷에서 만든 줄(번호 1,000,000 이상)과 예전 인트라넷 줄 가운데
 *   프로젝트: 행사명(앞의 [번호] 제외)과 행사 시작일이 같음
 *   지급요청: 업체명·금액·지급일이 같음
 * 구버전(cafe24) 자료는 견적 줄이 1,000,000번대여도 프로젝트 번호가 1,000,000 미만이라 여기서 빠진다.
 */
async function markDuplicates(c: PoolConnection, live: string, stage: string, runAt: string): Promise<number> {
  const log = t(live, "app_sync_log");
  const strip = (a: string) => `TRIM(REGEXP_REPLACE(COALESCE(${a}, ''), '^\\\\s*\\\\[[0-9]+\\\\]\\\\s*', ''))`;
  let n = 0;
  const has = async (table: string, col: string) =>
    (await rowsOf(c, "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?", [stage, table, col])).length > 0;
  if ((await has("fone_project", "project_name")) && (await has("fone_project", "project_date"))) {
    n += await affected(
      c,
      `INSERT INTO ${log} (run_at, kind, tbl, pk, detail)
       SELECT ?, '중복의심', 'fone_project', l.pro_num, LEFT(CONCAT('예전 인트라넷 ', a.pro_num, '번과 행사명·날짜가 같음: ', COALESCE(l.project_name, '')), 500)
       FROM ${t(live, "fone_project")} l JOIN ${t(stage, "fone_project")} a
         ON ${strip("a.project_name")} = ${strip("l.project_name")} AND a.project_date <=> l.project_date
       WHERE l.pro_num >= ${NATIVE_ID_START} AND ${strip("l.project_name")} <> ''
         AND NOT EXISTS (SELECT 1 FROM ${log} g WHERE g.kind = '중복의심' AND g.tbl = 'fone_project' AND g.pk = l.pro_num)`,
      [runAt],
    );
  }
  if ((await has("QUOTATION_PAYMENT", "com_name")) && (await has("QUOTATION_PAYMENT", "pay_money")) && (await has("QUOTATION_PAYMENT", "pay_date"))) {
    n += await affected(
      c,
      `INSERT INTO ${log} (run_at, kind, tbl, pk, detail)
       SELECT ?, '중복의심', 'QUOTATION_PAYMENT', l.num, LEFT(CONCAT('예전 인트라넷 지급요청 ', MIN(a.num), '번과 업체·금액·지급일이 같음: ', COALESCE(l.com_name, '')), 500)
       FROM ${t(live, "QUOTATION_PAYMENT")} l JOIN ${t(stage, "QUOTATION_PAYMENT")} a
         ON a.com_name = l.com_name AND a.pay_money = l.pay_money AND a.pay_date <=> l.pay_date
       WHERE l.num >= ${NATIVE_ID_START} AND l.pro_num >= ${NATIVE_ID_START} AND COALESCE(l.com_name, '') <> ''
         AND NOT EXISTS (SELECT 1 FROM ${log} g WHERE g.kind = '중복의심' AND g.tbl = 'QUOTATION_PAYMENT' AND g.pk = l.num)
       GROUP BY l.num, l.com_name`,
      [runAt],
    );
  }
  return n;
}

/** 반영이 끝난 stage를 base로 올린다(다음 회차의 견줄 기준) */
export async function promoteStage(c: PoolConnection, names: MergeNames) {
  await c.query(`DROP DATABASE IF EXISTS ${q(names.base)}`);
  await c.query(`CREATE DATABASE ${q(names.base)} DEFAULT CHARACTER SET utf8mb4`);
  for (const table of await tablesOf(c, names.stage)) {
    await c.query(`RENAME TABLE ${t(names.stage, table)} TO ${t(names.base, table)}`);
  }
  await c.query(`DROP DATABASE IF EXISTS ${q(names.stage)}`);
}

/** 덤프의 DB 이름을 바꾼다(mysqldump --databases가 넣는 CREATE DATABASE·USE 줄만. 자료 줄은 건드리지 않는다) */
export function retargetDump(sql: string, from: string, to: string): string {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let hits = 0;
  const out = sql
    .replace(new RegExp("^(CREATE DATABASE (?:/\\*!32312 IF NOT EXISTS\\*/ )?)`" + esc + "`", "gm"), (_m, a: string) => { hits++; return `${a}\`${to}\``; })
    .replace(new RegExp("^USE `" + esc + "`;", "gm"), () => { hits++; return `USE \`${to}\`;`; });
  if (!hits) throw new Error("덤프에서 DB 이름 줄(CREATE DATABASE·USE)을 찾지 못했습니다");
  return out;
}
