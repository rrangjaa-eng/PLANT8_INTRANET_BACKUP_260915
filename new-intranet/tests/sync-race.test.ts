/**
 * 가져오기 합치기(scripts/syncMerge.ts mergeAws)와 직원 저장이 같은 순간에 겹칠 때. 연결 두 개로 실제로 겹쳐 본다.
 *  - 합치기가 「받을 칸」을 정한 바로 뒤 직원이 같은 칸을 저장해도 직원 값이 남는다(합치기가 바꾼 뒤 직원 저장이 이어서 들어간다).
 *  - 직원이 그사이 승인한 결재는 「예전 인트라넷에서 바뀜」으로 적지 않는다.
 *  - 예전 인트라넷에서 바뀌지 않은 자료의 저장은 합치기를 기다리지 않는다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql, { type PoolConnection } from "mysql2/promise";
import { dbUp } from "./dbUp";
import { connectionOptions, pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { mergeAws } from "../scripts/syncMerge";

const names = { live: "__t_race_live", base: "__t_race_base", stage: "__t_race_new" };
const T = (d: keyof typeof names, x: string) => `\`${names[d]}\`.${x}`;
let up = false;
let c: PoolConnection; // 합치기
let staff: mysql.Connection; // 직원
const all = async <R>(sql: string) => (await staff.query(sql))[0] as R[];
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** 합치기가 when 에 맞는 질의를 끝낸 바로 뒤 한 번 act 를 한다 */
function after(when: RegExp, act: () => Promise<unknown>): PoolConnection {
  let done = false;
  return new Proxy(c, {
    get(t, k) {
      const v = Reflect.get(t, k) as unknown;
      if (k !== "query") return typeof v === "function" ? v.bind(t) : v;
      return async (sql: string, p?: unknown[]) => {
        const r = await t.query(sql, p);
        if (!done && when.test(sql)) (done = true, await act());
        return r;
      };
    },
  });
}
/** 직원 저장을 보내고 조금만 기다린다: 합치기가 잠갔으면 합치기가 끝난 뒤 들어간다 */
function save(sql: string) {
  const s = { waited: false, done: Promise.resolve() as Promise<unknown> };
  return {
    s,
    act: async () => {
      let over = false;
      s.done = staff.query(sql).then(() => (s.waited = over));
      await wait(300);
      over = true;
    },
  };
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  c = await pool().getConnection();
  staff = await mysql.createConnection(connectionOptions({ database: undefined }));
});
afterAll(async () => {
  if (!up) return;
  for (const d of Object.values(names)) await staff.query(`DROP DATABASE IF EXISTS \`${d}\``);
  await staff.end();
  c.release();
});
beforeEach(async () => {
  if (!up) return;
  for (const d of Object.keys(names) as (keyof typeof names)[]) {
    await staff.query(`DROP DATABASE IF EXISTS \`${names[d]}\``);
    await staff.query(`CREATE DATABASE \`${names[d]}\` DEFAULT CHARACTER SET utf8mb4`);
    await staff.query(`CREATE TABLE ${T(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1))`);
    await staff.query(`CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT, quo_price INT, quo_soo INT, pay_status VARCHAR(2))`);
    await staff.query(`CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT, quo_num VARCHAR(255), com_name VARCHAR(45), pay_money VARCHAR(45), pay_date VARCHAR(45), REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), PAY_STATUS VARCHAR(2), REQ_CEO VARCHAR(2))`);
    await staff.query(`INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','N','N','N'),(11,'[26002] 나','Y','N','N','N')`);
    await staff.query(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1,10,100,1,'S'),(2,10,100,1,'S'),(3,11,100,1,'S')`);
    await staff.query(`INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (20,10,'1','갑','100','','N','N','N','N'),(21,10,'2','을','200','','N','N','N','N')`);
  }
  for (const x of ["app_sync_log", "app_project_gone", "app_cafe24_row", "app_sync_take", "app_approval_log"]) await staff.query(createTableSql(x, names.live));
});

describe("합치기와 직원 저장이 겹칠 때", () => {
  it("받을 칸을 정한 뒤 직원이 저장한 값을 덮지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 1`);
    const { s, act } = save(`UPDATE ${T("live", "QUOTATION_LINE")} SET quo_price = 999 WHERE num = 1`);
    await mergeAws(after(/COUNT\(DISTINCT pk\)/, act), names, { originKnown: true });
    await s.done;
    expect(await all(`SELECT quo_price p FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1`)).toEqual([{ p: 999 }]);
  });
  it("그사이 직원이 승인한 결재(페이먼트·프로젝트)를 예전 인트라넷이 바꾼 것으로 적지 않고, 바뀌지 않은 자료의 저장은 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 예전 인트라넷이 바꾼 것은 20번 페이먼트 승인과 11번 프로젝트 이름뿐
    await staff.query(`UPDATE ${T("stage", "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 20`);
    await staff.query(`UPDATE ${T("stage", "fone_project")} SET project_name = '[26002] 다' WHERE pro_num = 11`);
    const a = save(`UPDATE ${T("live", "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 21`);
    const b = save(`UPDATE ${T("live", "fone_project")} SET confirm_kuckjang = 'Y' WHERE pro_num = 10`);
    await mergeAws(after(/COUNT\(DISTINCT pk\)/, async () => { await a.act(); await b.act(); }), names, { originKnown: true });
    await Promise.all([a.s.done, b.s.done]);
    expect([a.s.waited, b.s.waited]).toEqual([false, false]);
    expect(await all(`SELECT target, target_num n FROM ${T("live", "app_approval_log")} ORDER BY id`)).toEqual([{ target: "payment", n: 20 }]);
  });
  it("같은 페이먼트에 묶인 항목의 상태도 함께 잠근다: 결재만 받고 항목 반려는 직원 것으로 남는 어긋남이 없다", async (ctx) => {
    if (!up) return ctx.skip();
    // 예전 인트라넷은 페이먼트 결재만 바꿈. 받기로 정한 순간 직원이 그 항목 상태를 반려로 바꾸려 하면 합치기가 끝날 때까지 기다린다
    await staff.query(`UPDATE ${T("stage", "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 20`);
    const { s, act } = save(`UPDATE ${T("live", "QUOTATION_LINE")} SET pay_status = 'R' WHERE num = 1`);
    await mergeAws(after(/COUNT\(DISTINCT pk\)/, act), names, { originKnown: true });
    await s.done;
    expect(s.waited).toBe(true);
  });
  it("합치기가 잠그기를 기다리는 동안 직원이 항목을 더 묶으면, 새로 묶인 항목까지 잠근 뒤 정한다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 20`);
    await staff.beginTransaction();
    await staff.query(`SELECT num FROM ${T("live", "QUOTATION_PAYMENT")} WHERE num = 20 FOR UPDATE`);
    const { s, act } = save(`UPDATE ${T("live", "QUOTATION_LINE")} SET pay_status = 'R' WHERE num = 2`);
    const m = mergeAws(after(/COUNT\(DISTINCT pk\)/, act), names, { originKnown: true });
    await wait(300);
    await staff.query(`UPDATE ${T("live", "QUOTATION_PAYMENT")} SET quo_num = '1,2' WHERE num = 20`);
    await staff.commit();
    await m;
    await s.done;
    expect(s.waited).toBe(true);
  });
  it("직원 저장과 교착이 나면 되돌리고 처음부터 한 번 더 해 끝낸다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 1`);
    let n = 0;
    const failing = new Proxy(c, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        if (k !== "query") return typeof v === "function" ? v.bind(t) : v;
        return async (sql: string, p?: unknown[]) => {
          if (/COUNT\(DISTINCT pk\)/.test(sql) && !n++) throw Object.assign(new Error("Deadlock found"), { errno: 1213 });
          return t.query(sql, p);
        };
      },
    });
    const r = await mergeAws(failing, names, { originKnown: true });
    expect([r.updated, r.lockedRows]).toEqual([1, 2]); // 항목 1번과 그 페이먼트 20번
    expect(await all(`SELECT quo_price p FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1`)).toEqual([{ p: 111 }]);
  });
  it("앞 자료를 잠근 뒤 다음 자료의 잠금을 기다리다 실패해도, 그동안 잠근 건수로 느려짐 경고를 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 1`);
    const real = Date.now;
    let late = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + late);
    const out: string[] = [];
    const spies = [process.stdout, process.stderr].map((x) => vi.spyOn(x, "write").mockImplementation((m) => (out.push(String(m)), true)));
    const failing = new Proxy(c, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        if (k !== "query") return typeof v === "function" ? v.bind(t) : v;
        return async (sql: string, p?: unknown[]) => {
          if (/QUOTATION_PAYMENT.*FOR UPDATE/.test(sql)) {
            late = 15_000;
            throw Object.assign(new Error("Lock wait timeout exceeded"), { errno: 1205 });
          }
          return t.query(sql, p);
        };
      },
    });
    try {
      await expect(mergeAws(failing, names, { originKnown: true })).rejects.toThrow("Lock wait");
    } finally {
      clock.mockRestore();
      spies.forEach((x) => x.mockRestore());
    }
    expect(out.join("\n")).toMatch(/바뀐 자료 1건을 잠가/);
  });
});
