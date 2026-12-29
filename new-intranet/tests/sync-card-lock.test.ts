/**
 * 견적 항목만 달라진 회차에도 그 항목의 법인카드 사용을 함께 잠그는가(syncMerge.lockTouched · cardPairing).
 * 항목을 받을지는 카드가 새 인트라넷 값인지로 정하므로, 카드를 잠그지 않으면 정한 뒤 커밋된 직원 저장과 어긋난다.
 * 따로 만든 DB 세 개로 돌리고 지운다. DB에 닿지 않으면 건너뛴다.
 */
import mysql, { type Connection, type PoolConnection } from "mysql2/promise";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
import { connectionOptions, pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { mergeAws } from "../scripts/syncMerge";

const names = { live: "__t_synccard_live", base: "__t_synccard_base", stage: "__t_synccard_new" };
const T = (d: string, x: string) => `\`${d}\`.${x}`;
const L = (x: string) => T(names.live, x);
let up = false;
let c: PoolConnection, a: Connection, b: Connection;
const all = async (sql: string) => (await c.query(sql))[0];

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  c = await pool().getConnection();
  for (const d of Object.values(names)) {
    await c.query(`DROP DATABASE IF EXISTS \`${d}\``);
    await c.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await c.query(`CREATE TABLE ${T(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100))`);
    await c.query(`CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT, quo_price INT, quo_soo INT, card_num INT, KEY (pro_num))`);
    await c.query(`CREATE TABLE ${T(d, "CARD_USED")} (num INT PRIMARY KEY, event_num INT, used_money INT, cate1_num INT, cate2_num INT)`);
    await c.query(`INSERT INTO ${T(d, "fone_project")} VALUES (10,'가'),(12,'나')`);
    await c.query(`INSERT INTO ${T(d, "CARD_USED")} VALUES (5,10,100,1,1),(6,12,100,1,1)`);
  }
  for (const x of ["app_sync_log", "app_project_gone", "app_cafe24_row", "app_sync_take", "app_approval_log"]) await c.query(createTableSql(x, names.live));
  // 예전 인트라넷에서는 카드 5의 견적 항목만 새로 생겼다(카드 자체는 그대로)
  await c.query(`INSERT INTO ${T(names.stage, "QUOTATION_LINE")} VALUES (9, 10, 100, 1, 5)`);
  a = await mysql.createConnection(connectionOptions());
  b = await mysql.createConnection(connectionOptions());
});
afterAll(async () => {
  await a?.end();
  await b?.end();
  if (up) for (const d of Object.values(names)) await c.query(`DROP DATABASE IF EXISTS \`${d}\``);
  c?.release();
});

it("직원이 카드를 다른 프로젝트로 옮기는 중이면 끝나기를 기다렸다가 그 항목을 받지 않는다. 상관없는 카드는 기다리지 않는다", async (ctx) => {
  if (!up) return ctx.skip();
  await a.beginTransaction();
  await a.query(`UPDATE ${L("CARD_USED")} SET event_num = 12 WHERE num = 5`);
  await b.beginTransaction();
  await b.query(`UPDATE ${L("CARD_USED")} SET used_money = 1 WHERE num = 6`);
  const merging = mergeAws(c, names, { originKnown: true });
  await new Promise((r) => setTimeout(r, 500));
  await a.commit();
  const r = await merging;
  await b.rollback();
  expect(r.lockedMs).toBeLessThan(5000);
  expect(await all(`SELECT num FROM ${L("QUOTATION_LINE")}`)).toEqual([]);
  expect(await all(`SELECT kind, tbl, pk FROM ${L("app_sync_log")} WHERE tbl = 'QUOTATION_LINE'`)).toEqual([{ kind: "추가안함", tbl: "QUOTATION_LINE", pk: "9" }]);
});
