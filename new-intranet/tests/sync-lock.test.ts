/**
 * 가져오기가 반영하는 동안 직원이 저장해도 그 저장이 사라지지 않는가 (5차 검토 45·46).
 * 반영 트랜잭션이 보내는 문장마다 그 바로 앞에 직원 저장을 끼워 넣어 본다(어느 틈에 들어와도 같아야 한다):
 *   - 끝난 저장의 값은 남는다: 금액 묶음, 페이먼트 금액, 프로젝트, 결재+줄 상태(덩어리), 지워진 페이먼트의 줄, 지워진 프로젝트에 올린 페이먼트
 *   - 직원이 한 승인은 「예전 인트라넷에서 바뀜」으로 남지 않는다
 * 따로 만든 DB 세 개로 돌리고 지운다. DB에 닿지 않으면 건너뛴다.
 */
import mysql, { type Connection, type PoolConnection, type ResultSetHeader } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
import { connectionOptions, pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { mergeAws } from "../scripts/syncMerge";

const names = { live: "__t_synclock_live", base: "__t_synclock_base", stage: "__t_synclock_new" };
const T = (d: string, x: string) => `\`${d}\`.${x}`;
const L = (x: string) => T(names.live, x);
const TABLES = ["fone_project", "QUOTATION_LINE", "QUOTATION_PAYMENT"];
const APP = ["app_sync_log", "app_project_gone", "app_cafe24_row", "app_sync_take", "app_approval_log"];
const NATIVE = 1_000_001;
let up = false;
let c: PoolConnection;
const staff: Connection[] = [];
const run = (sql: string, p: unknown[] = []) => c.query(sql, p);
const all = async <R,>(sql: string) => (await c.query(sql))[0] as unknown as R[];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const n = async (q: Connection, sql: string) => ((await q.query(sql))[0] as ResultSetHeader).affectedRows;

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  c = await pool().getConnection();
  for (const d of Object.values(names)) {
    await run(`DROP DATABASE IF EXISTS \`${d}\``);
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await run(`CREATE TABLE ${T(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1))`);
    await run(`CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT, quo_price INT, quo_soo INT, pay_status VARCHAR(2), KEY (pro_num))`);
    await run(`CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT, quo_num VARCHAR(255), com_name VARCHAR(45) INVISIBLE, pay_money VARCHAR(45), REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), PAY_STATUS VARCHAR(2), REQ_CEO VARCHAR(2), KEY (pro_num))`);
    await run(`INSERT INTO ${T(d, "fone_project")} VALUES (10,'가','N','N','N','N'),(12,'나','N','N','N','N'),(13,'다','N','N','N','N'),(14,'라','N','N','N','N')`);
    await run(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1,10,100,1,'N'),(2,10,100,1,'N'),(3,10,100,1,'Y'),(4,10,100,1,'Y')`);
    await run(`INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (21,10,'2','200','N','N','N','N'),(22,12,'','300','N','N','N','N'),(23,10,'3','300','N','N','Y','N'),(24,10,'4','300','N','N','Y','N')`);
  }
  for (const x of APP) await run(createTableSql(x, names.live));
  const st = names.stage;
  // 예전 인트라넷: 줄 1 단가, 페이먼트 22 금액, 프로젝트 12 이름, 21번과 줄 2 승인, 페이먼트 23과 프로젝트 13 삭제. 24는 건드리지 않음
  await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET quo_price = 500 WHERE num = 1`);
  await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_money = '350' WHERE num = 22`);
  await run(`UPDATE ${T(st, "fone_project")} SET project_name = '나-예전' WHERE pro_num = 12`);
  await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 21`);
  await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET pay_status = 'Y' WHERE num = 2`);
  await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num = 23`);
  await run(`DELETE FROM ${T(st, "fone_project")} WHERE pro_num = 13`);
  for (let i = 0; i < saves.length; i++) staff.push(await mysql.createConnection(connectionOptions()));
});
afterAll(async () => {
  for (const s of staff) await s.end();
  if (up) for (const d of Object.values(names)) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  c?.release();
});

async function reset() {
  for (const x of [...APP, ...TABLES]) await run(`DELETE FROM ${L(x)}`);
  for (const x of TABLES) await run(`INSERT INTO ${L(x)} SELECT * FROM ${T(names.base, x)}`);
  await run(`INSERT INTO ${L("QUOTATION_LINE")} VALUES (${NATIVE}, 13, 100, 1, 'N')`); // 새 인트라넷에서 프로젝트 13에 더한 줄
}

/** 직원 저장. 화면 저장과 같은 차례로 잠근다(줄 → 페이먼트). 저장됐으면 true */
const saves: ((q: Connection) => Promise<boolean>)[] = [
  async (q) => (await n(q, `UPDATE ${L("QUOTATION_LINE")} SET quo_price = 700 WHERE num = 1`)) > 0,
  async (q) => (await n(q, `UPDATE ${L("QUOTATION_PAYMENT")} SET pay_money = '380' WHERE num = 22`)) > 0,
  async (q) => (await n(q, `UPDATE ${L("fone_project")} SET project_name = '나-직원' WHERE pro_num = 12`)) > 0,
  async (q) => {
    await q.beginTransaction();
    const k = await n(q, `UPDATE ${L("QUOTATION_LINE")} SET pay_status = 'R' WHERE num = 2`);
    await q.query(`UPDATE ${L("QUOTATION_PAYMENT")} SET PAY_STATUS = 'R' WHERE num = 21`);
    await q.commit();
    return k > 0;
  },
  // 예전 인트라넷에서 지운 페이먼트 23의 줄을 새 인트라넷에서 반려: 페이먼트가 먼저 지워졌으면 저장하지 않는다
  async (q) => {
    await q.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await q.beginTransaction();
    await q.query(`SELECT num FROM ${L("QUOTATION_LINE")} WHERE num = 3 FOR UPDATE`);
    const [p] = await q.query(`SELECT num FROM ${L("QUOTATION_PAYMENT")} WHERE num = 23 FOR UPDATE`);
    const ok = (p as unknown[]).length > 0;
    if (ok) await q.query(`UPDATE ${L("QUOTATION_LINE")} SET pay_status = 'R' WHERE num = 3`);
    await q.commit();
    return ok;
  },
  async (q) => (await n(q, `UPDATE ${L("QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y' WHERE num = 24`)) > 0,
  // 예전 인트라넷에서 지운 프로젝트 13의 줄로 페이먼트를 올림
  async (q) => {
    await q.beginTransaction();
    const [l] = await q.query(`SELECT num FROM ${L("QUOTATION_LINE")} WHERE num = ${NATIVE} FOR UPDATE`);
    const ok = (l as unknown[]).length > 0;
    if (ok) await q.query(`INSERT INTO ${L("QUOTATION_PAYMENT")} VALUES (${NATIVE}, 13, '${NATIVE}', '100', 'N', 'N', 'N', 'N')`);
    await q.commit();
    return ok;
  },
];

/** 반영의 at 번째 문장 바로 앞에서 직원 저장을 모두 시작한다. 잠금을 기다리는 저장은 두고 반영을 이어 간다 */
async function mergeWith(at: number) {
  let i = 0;
  let tx = false;
  let started: Promise<boolean[]> | undefined;
  const query = async (...a: unknown[]) => {
    if (tx && i++ === at) {
      started = Promise.all(saves.map((s, k) => s(staff[k])));
      await Promise.race([started, sleep(60)]);
    }
    return (c.query as (...x: unknown[]) => unknown)(...a);
  };
  const spy = new Proxy(c, {
    get(o, k) {
      if (k === "query") return query;
      if (k === "beginTransaction") return async () => (await o.beginTransaction(), (tx = true));
      if (k === "commit") return async () => ((tx = false), await o.commit());
      const v = Reflect.get(o, k);
      return typeof v === "function" ? v.bind(o) : v;
    },
  });
  await mergeAws(spy, names, { originKnown: true });
  return { saved: await started, statements: i };
}

describe("가져오는 사이의 직원 저장", () => {
  it("어느 문장 앞에 끼어들어도 끝난 저장은 남고, 직원의 승인은 예전 인트라넷 것으로 남지 않는다", { timeout: 240_000 }, async (ctx) => {
    if (!up) return ctx.skip();
    await reset();
    const { statements } = await mergeWith(-1);
    expect(statements).toBeGreaterThan(30);
    // 끼어들지 않으면 예전 인트라넷 값이 모두 들어온다(시험 자료가 맞는지)
    expect(await all(`SELECT quo_price v FROM ${L("QUOTATION_LINE")} WHERE num = 1`)).toEqual([{ v: 500 }]);
    expect(await all(`SELECT target_num FROM ${L("app_approval_log")}`)).toEqual([{ target_num: 21 }]);
    const bad: string[] = [];
    for (let at = 0; at < statements; at++) {
      await reset();
      const { saved } = await mergeWith(at);
      if (!saved) continue;
      const one = async (sql: string) => String(Object.values((await all<Record<string, unknown>>(sql))[0] ?? { v: "없음" })[0]);
      const line = (k: number, col: string) => one(`SELECT ${col} FROM ${L("QUOTATION_LINE")} WHERE num = ${k}`);
      const pay = (k: number, col: string) => one(`SELECT ${col} FROM ${L("QUOTATION_PAYMENT")} WHERE num = ${k}`);
      const want = (what: string, got: string, exp: string) => got !== exp && bad.push(`${at}번째 문장: ${what} ${got} (바라는 값 ${exp})`);
      if (saved[0]) want("줄 1 단가", await line(1, "quo_price"), "700");
      if (saved[1]) want("페이먼트 22 금액", await pay(22, "pay_money"), "380");
      if (saved[2]) want("프로젝트 12 이름", await one(`SELECT project_name FROM ${L("fone_project")} WHERE pro_num = 12`), "나-직원");
      if (saved[3]) want("줄 2·페이먼트 21 상태", `${await line(2, "pay_status")}${await pay(21, "PAY_STATUS")}`, "RR");
      if (saved[4]) want("줄 3·페이먼트 23", `${await line(3, "pay_status")}${await pay(23, "num")}`, "R23");
      if (saved[5]) want("직원이 승인한 24", `${await pay(24, "REQ_MANAGER")}${await one(`SELECT COUNT(*) FROM ${L("app_approval_log")} WHERE target_num = 24`)}`, "Y0");
      if (saved[6]) want("프로젝트 13의 줄", `${await line(NATIVE, "num")} ${await one(`SELECT pro_num FROM ${L("fone_project")} WHERE pro_num = 13`)}`, `${NATIVE} 13`);
    }
    expect(bad).toEqual([]);
  });

  it("직원이 저장하는 중(잠근 채 커밋 전)이면 기다렸다가 양쪽수정으로 남기고, 상관없는 줄을 고치는 저장은 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset();
    const [a, b] = staff;
    await a.beginTransaction();
    await a.query(`UPDATE ${L("QUOTATION_LINE")} SET quo_price = 700 WHERE num = 1`);
    // 예전 인트라넷에서 달라지지 않은 줄 4는 다른 직원이 끝까지 쥐고 있어도 된다
    await b.beginTransaction();
    await b.query(`UPDATE ${L("QUOTATION_LINE")} SET quo_price = 1 WHERE num = 4`);
    const merging = mergeAws(c, names, { originKnown: true });
    await sleep(300);
    await a.commit();
    const r = await merging;
    await b.rollback();
    expect(r.lockedMs).toBeLessThan(5000);
    const other = (await b.query(`SELECT quo_price v FROM ${L("QUOTATION_LINE")} WHERE num = 1`))[0];
    expect(other).toEqual([{ v: 700 }]);
    expect(await all(`SELECT tbl, pk FROM ${L("app_sync_log")} WHERE kind = '양쪽수정'`)).toEqual([{ tbl: "QUOTATION_LINE", pk: "1" }]);
  });

  it("교착으로 되돌려지면 한 번 다시 해서 끝낸다(다음 회차까지 미루지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    await reset();
    let left = 1;
    const spy = new Proxy(c, {
      get(o, k) {
        if (k === "query")
          return async (sql: string, ...a: unknown[]) => {
            if (/^UPDATE .*fone_project/s.test(sql) && left && left--) throw Object.assign(new Error("Deadlock found"), { errno: 1213 });
            return (o.query as (...x: unknown[]) => unknown)(sql, ...a);
          };
        const v = Reflect.get(o, k);
        return typeof v === "function" ? v.bind(o) : v;
      },
    });
    const r = await mergeAws(spy, names, { originKnown: true });
    expect(left).toBe(0);
    expect({ u: r.updated, d: r.deleted }).toEqual({ u: 5, d: 2 });
    // 되돌려진 첫 번의 기록이 두 벌로 남지 않는다
    expect(await all(`SELECT target_num FROM ${L("app_approval_log")}`)).toEqual([{ target_num: 21 }]);
  });
});
