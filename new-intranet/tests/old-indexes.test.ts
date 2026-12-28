/**
 * 옛 표의 프로젝트 번호 색인(src/lib/schema.ts fitOldTables·OLD_INDEXES).
 * 전환은 덤프로 옛 표를 지우고 다시 만들어 색인이 사라진다. 시험용 DB에 「색인 없는 옛 모양」을 만들어
 * fitOldTables 가 다시 거는지, 두 번 불러도 그대로인지, 프로젝트 번호로 찾는 조회가 그 색인을 쓸 수 있는지 본다. 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import mysql from "mysql2/promise";
import { connectionOptions, pool } from "@/lib/db";
import { OLD_INDEXES, fitOldTables } from "@/lib/schema";

const SCRATCH = "__t_old_indexes";
let up = false;
let c: mysql.Connection | undefined;
const all = async <T>(sql: string, p: unknown[] = []) => (await c!.query(sql, p))[0] as unknown as T[];
const indexes = async (table: string) =>
  (await all<{ n: string }>("SELECT DISTINCT INDEX_NAME n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table])).map((r) => r.n);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  const live = String(((await pool().query("SELECT DATABASE() d")) as unknown as [{ d: string }[]])[0][0].d);
  const admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
  await admin.query(`CREATE DATABASE \`${SCRATCH}\``);
  for (const t of new Set(OLD_INDEXES.map((ix) => ix.table))) await admin.query(`CREATE TABLE \`${SCRATCH}\`.\`${t}\` LIKE \`${live}\`.\`${t}\``);
  for (const ix of OLD_INDEXES) {
    // 덤프로 다시 들인 옛 모양: 새 인트라넷이 건 색인이 없다
    const [has] = (await admin.query(
      "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?",
      [SCRATCH, ix.table, ix.name],
    )) as unknown as [unknown[]];
    if (has.length) await admin.query(`ALTER TABLE \`${SCRATCH}\`.\`${ix.table}\` DROP INDEX \`${ix.name}\``);
  }
  await admin.end();
  c = await mysql.createConnection(connectionOptions({ database: SCRATCH }));
});

afterAll(async () => {
  if (!up) return;
  await c?.end();
  const admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
  await admin.end();
});

describe("옛 표 색인", () => {
  it("시험 DB 본체(표 맞추기를 거친 곳)에는 색인이 모두 있다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const ix of OLD_INDEXES) {
      const [r] = (await pool().query(
        "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
        [ix.table, ix.name],
      )) as unknown as [unknown[]];
      expect(r.length, `${ix.table}.${ix.name}`).toBeGreaterThan(0);
    }
  });

  it("덤프로 다시 들인 옛 모양에 다시 걸고, 두 번 불러도 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const ix of OLD_INDEXES) expect(await indexes(ix.table)).not.toContain(ix.name);
    const said: string[] = [];
    await fitOldTables(c!, (m) => said.push(m));
    for (const ix of OLD_INDEXES) expect(await indexes(ix.table)).toContain(ix.name);
    expect(said.filter((m) => m.startsWith("색인 걺")).length).toBe(OLD_INDEXES.length);
    const again: string[] = [];
    await fitOldTables(c!, (m) => again.push(m));
    expect(again.filter((m) => m.startsWith("색인 걺"))).toEqual([]);
  });

  it("프로젝트 번호로 찾는 조회가 그 색인을 쓸 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const ix of OLD_INDEXES) {
      const plan = await all<{ possible_keys: string | null }>(`EXPLAIN SELECT * FROM \`${ix.table}\` WHERE \`${ix.cols[0]}\` = 1`);
      expect(String(plan[0].possible_keys ?? ""), ix.table).toContain(ix.name);
    }
  });
});
