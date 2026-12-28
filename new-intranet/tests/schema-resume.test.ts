/**
 * 표 바꾸기가 「문장은 돌았는데 기록은 못 적은 채」 끊겨도 다음에 켤 때 이어서 끝난다(schema.addMissing).
 * 칸이 일부만 있으면(처음 판이 다르게 돈 DB) 없는 칸만 더한다.
 * MySQL 의 ALTER TABLE 은 바로 굳으므로 그 사이에 끊기면 같은 문장이 다시 돌아 「이미 있는 칸」으로 서버가 매번 멈췄다.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import mysql from "mysql2/promise";
import { connectionOptions, exec, one, pool, rows } from "@/lib/db";
import { addedColumns, addedParts, applySchema, schemaFiles, sqlDir } from "@/lib/schema";

const T = "app_t_resume", FILE = "999_t_resume.sql";
let up = false;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sql-"));
const clean = async () => {
  await exec(`DROP TABLE IF EXISTS ${T}`);
  await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  fs.copyFileSync(path.join(sqlDir(), "000_app_migration.sql"), path.join(dir, "000_app_migration.sql"));
});
afterAll(async () => {
  if (up) await clean();
  fs.rmSync(dir, { recursive: true });
  await pool().end();
});

describe("칸 더하기 문장 읽기", () => {
  it("칸 더하기만 하는 문장이면 표와 칸, 다른 일이 섞이면 null", () => {
    expect(addedColumns("-- 설명\nALTER TABLE a ADD COLUMN x DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'a, b' AFTER k,\n  ADD COLUMN `y` INT NULL")).toEqual({
      table: "a",
      cols: [{ name: "x", add: "ADD COLUMN x DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'a, b' AFTER k" }, { name: "y", add: "ADD COLUMN `y` INT NULL" }],
    });
    expect(addedColumns("ALTER TABLE a ADD COLUMN x INT, ADD INDEX ix (x)")).toBeNull();
    expect(addedColumns("CREATE TABLE a (x INT)")).toBeNull();
  });
  it("색인 더하기도 읽는다. 모양을 견줄 수 없는 색인·다른 일이 섞이면 null", () => {
    expect(addedParts("ALTER TABLE a ADD COLUMN x INT, ADD KEY ix (x, `Y`), ADD UNIQUE KEY u (x), ADD UNIQUE v (x)")!.parts.map((p) => [p.name, p.index])).toEqual([
      ["x", undefined], ["ix", { cols: ["x", "y"], unique: false }], ["u", { cols: ["x"], unique: true }], ["v", { cols: ["x"], unique: true }],
    ]);
    for (const x of ["ADD KEY (x)", "ADD KEY ix (x(10))", "ADD KEY ix (x DESC)", "ADD FULLTEXT KEY ix (x)", "ADD PRIMARY KEY (x)", "DROP COLUMN y", "ADD UNIQUE KEY (x)"])
      expect(addedParts(`ALTER TABLE a ADD COLUMN x INT, ${x}`), x).toBeNull();
  });
  it("한 파일이 같은 표에 칸을 더할 때는 한 문장으로 한다(080 부터): 나누면 사이에서 끊겼을 때 반만 생긴다", () => {
    for (const f of schemaFiles().filter((x) => x.file >= "080")) {
      const tables = f.statements.map((s) => addedColumns(s)?.table).filter(Boolean);
      expect(new Set(tables).size, f.file).toBe(tables.length);
    }
  });
});

describe("끊긴 뒤 다시 켜기 (로컬 DB)", () => {
  const put = (sql: string) => fs.writeFileSync(path.join(dir, FILE), sql);
  const fields = async () => (await rows<{ Field: string }>(`SHOW COLUMNS FROM ${T}`)).map((r) => r.Field);
  const recorded = () => one("SELECT file FROM app_migration WHERE file = ?", [FILE]);
  it("칸이 이미 다 있으면 끝난 문장으로 보고 기록한다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(`CREATE TABLE ${T} (id INT, a INT, b INT)`);
    put(`ALTER TABLE ${T} ADD COLUMN a INT,\n ADD COLUMN b INT;`);
    expect(await applySchema(pool(), undefined, dir)).toEqual([FILE]);
    expect(await recorded()).toBeTruthy();
  });
  it("일부만 있으면 없는 칸만 더하고 기록한다(있던 칸과 값은 그대로)", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
    await exec(`INSERT INTO ${T} (id, a) VALUES (1, 7)`);
    put(`ALTER TABLE ${T} ADD COLUMN a INT,\n ADD COLUMN c DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'x, y' AFTER a;`);
    expect(await applySchema(pool(), undefined, dir)).toEqual([FILE]);
    expect(await recorded()).toBeTruthy();
    expect(await fields()).toEqual(["id", "a", "c", "b"]);
    expect(await one(`SELECT id, a FROM ${T}`)).toEqual({ id: 1, a: 7 });
  });
  it("칸·색인 더하기 말고 다른 일이 섞인 문장은 이미 있는 칸이면 그대로 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
    put(`ALTER TABLE ${T} ADD COLUMN a INT, DROP COLUMN b;`);
    await expect(applySchema(pool(), undefined, dir)).rejects.toThrow(/Duplicate column/);
    expect(await recorded()).toBeUndefined();
  });
  it("색인만 더하고 끊긴 DB 도 이어지고, 칸과 색인이 섞였으면 없는 것만 더한다", async (ctx) => {
    if (!up) return ctx.skip();
    const keys = async () => (await rows<{ Key_name: string; Column_name: string }>(`SHOW INDEX FROM ${T}`)).map((r) => `${r.Key_name}:${r.Column_name}`);
    for (const had of ["KEY ix (a, b)", "KEY ix (a, b), c INT", "KEY ix (a, b), c INT, UNIQUE KEY u (c)", "c INT"]) {
      await clean();
      await exec(`CREATE TABLE ${T} (id INT, a INT, b INT, ${had})`);
      put(`ALTER TABLE ${T} ADD KEY ix (a, b);\nALTER TABLE ${T} ADD COLUMN c INT, ADD UNIQUE KEY u (c), ADD KEY ix2 (b);`);
      expect(await applySchema(pool(), undefined, dir), had).toEqual([FILE]);
      expect((await keys()).sort(), had).toEqual(["ix2:b", "ix:a", "ix:b", "u:c"]);
      expect(await recorded()).toBeTruthy();
    }
  });
  it("이름만 같고 모양이 다른 색인이면 끝난 것으로 보지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const had of ["KEY ix (b, a)", "KEY ix (a)", "UNIQUE KEY ix (a, b)", "KEY ix (a, b DESC)"]) {
      await clean();
      await exec(`CREATE TABLE ${T} (id INT, a INT, b INT, ${had})`);
      put(`ALTER TABLE ${T} ADD KEY ix (a, b);`);
      await expect(applySchema(pool(), undefined, dir), had).rejects.toThrow(/Duplicate key name/);
      expect(await recorded()).toBeUndefined();
    }
  });
  it("계정 잠금 파일: 처음 판이 돌지 않은·첫 칸만 더한·다 더한 DB 모두 두 칸으로 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    // 실제 파일의 문장을 시험 표에 돌린다(직원 비밀번호 표는 건드리지 않는다)
    const [stmt] = schemaFiles().find((f) => f.file === "081_account_lock.sql")!.statements;
    put(`${stmt.replace("app_member_auth", T)};`);
    for (const had of ["", ", fail_count INT NOT NULL DEFAULT 0", ", fail_count INT NOT NULL DEFAULT 0, locked_at DATETIME NULL"]) {
      await clean();
      await exec(`CREATE TABLE ${T} (neo_id INT, pass_hash INT${had}, updated_at INT)`);
      expect(await applySchema(pool(), undefined, dir)).toEqual([FILE]);
      expect(await fields()).toEqual(["neo_id", "pass_hash", "fail_count", "locked_at", "updated_at"]);
      expect(await applySchema(pool(), undefined, dir)).toEqual([]);
    }
  });
});

/** 빈 시험 DB 에 옛 표만 만들어 놓고 sql/ 전체를 돌린다. 한 번에 돈 DB 와, 문장마다 끊긴 DB 를 견준다 */
describe("모든 sql 파일이 어느 문장 뒤에 끊겨도 이어진다 (로컬 DB)", () => {
  const dbs: string[] = [];
  const open = (database: string) => mysql.createConnection(connectionOptions({ database }));
  /** 옛 표(예전 인트라넷에서 온 것) 모양만 있는 새 DB. 새 인트라넷이 넓힌 칸·더한 색인은 이미 있는 모양이다 */
  async function fresh(tag: string) {
    const from = (await one<{ d: string }>("SELECT DATABASE() d"))!.d, name = `${from}_t_${tag}`;
    dbs.push(name);
    await exec(`DROP DATABASE IF EXISTS \`${name}\``);
    await exec(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    for (const t of await rows<{ n: string }>("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME NOT LIKE 'app\\_%'"))
      await exec(`CREATE TABLE \`${name}\`.\`${t.n}\` LIKE \`${from}\`.\`${t.n}\``);
    return name;
  }
  /** 표 모양 전부(칸·색인) */
  const shape = async (name: string) => [
    await rows("SELECT TABLE_NAME t, COLUMN_NAME c, ORDINAL_POSITION p, COLUMN_TYPE y, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY 1, 3", [name]),
    await rows("SELECT TABLE_NAME t, INDEX_NAME i, SEQ_IN_INDEX s, COLUMN_NAME c, NON_UNIQUE u FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY 1, 2, 3", [name]),
  ];
  /** 처음 보는 문장을 하나 돌릴 때마다 그 직후에 서버가 죽는다(연결이 끊겨 세션 값·잠금도 사라짐). 끝까지 갈 때까지 다시 켠다. 돌려주는 값: 끊긴 횟수 */
  async function crashing(name: string) {
    const seen = new Set<string>();
    for (let cuts = 0; ; cuts++) {
      expect(cuts).toBeLessThan(2000);
      const c = await open(name);
      let cut = false;
      const dying = {
        query: async (sql: string, params?: unknown[]) => {
          if (cut) throw new Error("끊김");
          const out = params ? await c.query(sql, params) : await c.query(sql);
          const key = `${sql}${JSON.stringify(params?.filter((x) => !/^\d{4}-/.test(String(x))) ?? "")}`;
          if (/^\s*SELECT\b/i.test(sql) || seen.has(key)) return out;
          seen.add(key);
          cut = true;
          throw new Error("끊김");
        },
      };
      try {
        await applySchema(dying as unknown as typeof c);
        return cuts;
      } catch (e) {
        if (!cut) throw e; // 끊은 것이 아닌 오류: 이어지지 못했다
      } finally {
        await c.end();
      }
    }
  }
  afterAll(async () => {
    if (up) for (const d of dbs) await exec(`DROP DATABASE IF EXISTS \`${d}\``);
  });

  it("문장마다 끊겨도 한 번에 돈 것과 표 모양·기록이 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await fresh("once"), b = await fresh("cut");
    const c = await open(a);
    const ran = await applySchema(c);
    await c.end();
    expect(await crashing(b)).toBeGreaterThan(ran.length);
    expect(await shape(b)).toEqual(await shape(a));
    const done = (d: string) => rows(`SELECT file, sha FROM \`${d}\`.app_migration ORDER BY file`);
    expect(await done(b)).toEqual(await done(a));
  }, 180_000);

  it("업체 계좌를 떠 둔 옛 표를 옮기던 중(020) 끊겨도 줄을 잃지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const name = await fresh("keep");
    // 예전 판이 만든 모양: 이름 칸이 없다
    await exec(`CREATE TABLE \`${name}\`.app_partner_account_keep (partner_num INT PRIMARY KEY, bank VARCHAR(30) NOT NULL, account_no VARCHAR(40) NOT NULL, holder VARCHAR(100) NOT NULL, raw VARCHAR(100) NULL, sure TINYINT NOT NULL, note VARCHAR(100) NOT NULL, updated_at DATETIME NOT NULL)`);
    await exec(`INSERT INTO \`${name}\`.app_partner_account_keep VALUES (7, '은행', '1-2-3', '예금주', NULL, 1, '', '2026-12-01 00:00:00'), (8, '은행', '4-5-6', '예금주', NULL, 1, '', '2026-12-01 00:00:00')`);
    await crashing(name);
    expect(await rows(`SELECT partner_num, account_no, has_base FROM \`${name}\`.app_partner_account_keep ORDER BY 1`)).toEqual([
      { partner_num: 7, account_no: "1-2-3", has_base: 0 }, { partner_num: 8, account_no: "4-5-6", has_base: 0 },
    ]);
    expect(await rows("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'app_partner_account_keep_old'", [name])).toEqual([]);
  }, 180_000);
});
