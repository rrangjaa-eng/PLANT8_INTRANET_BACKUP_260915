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
import { exec, one, pool, rows } from "@/lib/db";
import { addedColumns, applySchema, schemaFiles, sqlDir } from "@/lib/schema";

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
  it("칸 더하기 말고 다른 일이 섞인 문장은 이미 있는 칸이면 그대로 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
    put(`ALTER TABLE ${T} ADD COLUMN a INT, ADD INDEX ix_a (a);`);
    await expect(applySchema(pool(), undefined, dir)).rejects.toThrow(/Duplicate column/);
    expect(await recorded()).toBeUndefined();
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
