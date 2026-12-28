/**
 * 표 바꾸기가 「문장은 돌았는데 기록은 못 적은 채」 끊겨도 다음에 켤 때 이어서 끝난다(schema.alreadyAdded).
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
    expect(addedColumns("-- 설명\nALTER TABLE a ADD COLUMN x DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'a, b' AFTER k,\n  ADD COLUMN `y` INT NULL")).toEqual({ table: "a", cols: ["x", "y"] });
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
  const recorded = () => one("SELECT file FROM app_migration WHERE file = ?", [FILE]);
  it("칸이 이미 다 있으면 끝난 문장으로 보고 기록한다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(`CREATE TABLE ${T} (id INT, a INT, b INT)`);
    put(`ALTER TABLE ${T} ADD COLUMN a INT,\n ADD COLUMN b INT;`);
    expect(await applySchema(pool(), undefined, dir)).toEqual([FILE]);
    expect(await recorded()).toBeTruthy();
  });
  it("하나라도 없으면 넘어가지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
    put(`ALTER TABLE ${T} ADD COLUMN a INT,\n ADD COLUMN c INT;`);
    await expect(applySchema(pool(), undefined, dir)).rejects.toThrow(/Duplicate column/);
    expect(await recorded()).toBeUndefined();
    expect((await rows<{ Field: string }>(`SHOW COLUMNS FROM ${T}`)).map((r) => r.Field)).toEqual(["id", "a", "b"]);
  });
});
