/**
 * 가져오기 합치기(scripts/syncMerge.ts mergeAws)와 직원 저장이 같은 순간에 겹칠 때. 연결 두 개로 실제로 겹쳐 본다.
 *  - 합치기가 「받을 칸」을 정한 바로 뒤 직원이 같은 칸을 저장해도 직원 값이 남는다(합치기가 바꾼 뒤 직원 저장이 이어서 들어간다).
 *  - 직원이 그사이 승인한 결재는 「예전 인트라넷에서 바뀜」으로 적지 않는다.
 *  - 예전 인트라넷에서 바뀌지 않은 자료의 저장은 합치기를 기다리지 않는다.
 *  - 바뀔 줄은 무엇을 받을지 정하기 전에 화면 저장과 같은 차례(직원 → 프로젝트 → 견적 항목 → …)·번호 순으로 모두 잠근다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql, { type PoolConnection } from "mysql2/promise";
import { dbUp } from "./dbUp";
import { connectionOptions, pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { LOCK_ORDER, mergeAws } from "../scripts/syncMerge";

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
    await staff.query(`INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','N','N','N'),(11,'[26002] 나','Y','N','N','N'),(12,'[26003] 라','Y','N','N','N')`);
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
    const d = save(`UPDATE ${T("live", "fone_project")} SET confirm_kuckjang = 'Y' WHERE pro_num = 12`);
    await mergeAws(after(/COUNT\(DISTINCT pk\)/, async () => { await a.act(); await b.act(); await d.act(); }), names, { originKnown: true });
    await Promise.all([a.s.done, b.s.done, d.s.done]);
    // 10번은 바뀐 페이먼트(20번)가 딸린 프로젝트, 12번은 이어지지 않은 프로젝트
    expect([a.s.waited, b.s.waited, d.s.waited]).toEqual([false, false, false]);
    expect(await all(`SELECT target, target_num n FROM ${T("live", "app_approval_log")} ORDER BY id`)).toEqual([{ target: "payment", n: 20 }]);
  });
  it("값만 바뀐 페이먼트가 딸린 프로젝트의 승인은 합치기를 기다리지 않고 들어가고, 예전 인트라넷이 바꾼 것으로 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y', PAY_STATUS = 'Y' WHERE num = 20`);
    const { s, act } = save(`UPDATE ${T("live", "fone_project")} SET confirm_kuckjang = 'Y' WHERE pro_num = 10`);
    await mergeAws(after(/COUNT\(DISTINCT pk\)/, act), names, { originKnown: true });
    await s.done;
    expect(s.waited).toBe(false);
    expect(await all(`SELECT confirm_kuckjang k FROM ${T("live", "fone_project")} WHERE pro_num = 10`)).toEqual([{ k: "Y" }]);
    expect(await all(`SELECT target, target_num n FROM ${T("live", "app_approval_log")} ORDER BY id`)).toEqual([{ target: "payment", n: 20 }]);
  });
  it("진행 중인 프로젝트 삭제와 엇갈려도 프로젝트 없는 항목이 남지 않는다(새로 넣을 때·값만 바뀔 때)", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 3`);
    await staff.query(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (4,11,5,1,'S')`);
    // 화면의 프로젝트 삭제: 프로젝트 → 항목을 잠그고 지운다
    await staff.beginTransaction();
    await staff.query(`SELECT 1 FROM ${T("live", "fone_project")} WHERE pro_num = 11 FOR UPDATE`);
    let over = false;
    const m = mergeAws(c, names, { originKnown: true }).then(() => (over = true));
    await wait(300);
    expect(over).toBe(false);
    await staff.query(`DELETE FROM ${T("live", "QUOTATION_LINE")} WHERE pro_num = 11`);
    await staff.query(`INSERT INTO ${T("live", "app_project_gone")} (pro_num, noted_at) VALUES (11, '2026-12-28 10:00:00')`);
    await staff.query(`DELETE FROM ${T("live", "fone_project")} WHERE pro_num = 11`);
    await staff.commit();
    await m;
    expect(await all(`SELECT num FROM ${T("live", "QUOTATION_LINE")} WHERE pro_num = 11`)).toEqual([]);
  });
  it("합치기가 새 항목을 넣는 동안 온 프로젝트 삭제는 끝나기를 기다린다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (4,11,5,1,'S')`);
    const { s, act } = save(`SELECT 1 FROM ${T("live", "fone_project")} WHERE pro_num = 11 FOR UPDATE`);
    await mergeAws(after(/STRAIGHT_JOIN.*FOR UPDATE/s, act), names, { originKnown: true });
    await s.done;
    expect(s.waited).toBe(true);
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
  it("모든 표의 바뀔 줄을 정답 차례·번호 순으로 먼저 잠근 뒤에야 고친다(직원이 프로젝트보다 앞)", async (ctx) => {
    if (!up) return ctx.skip();
    const more: [string, string][] = [["fone_member", "neo_no"], ["CARD_USED", "num"], ["fone_partners", "num"], ["fone_client", "num"], ["REPORT_CATEGORY1", "cate_num"]];
    for (const d of Object.keys(names) as (keyof typeof names)[])
      for (const [x, k] of more) {
        await staff.query(`CREATE TABLE ${T(d, x)} (${k} INT PRIMARY KEY, ${x === "fone_member" ? "neo_id VARCHAR(20), neo_pass VARCHAR(20)," : ""} memo VARCHAR(20))`);
        await staff.query(`INSERT INTO ${T(d, x)} (${k}, memo) VALUES (1,'a'),(2,'a')`);
      }
    for (const [x, k] of [...more, ["fone_project", "pro_num"]]) await staff.query(`UPDATE ${T("stage", x)} SET ${x === "fone_project" ? "project_name" : "memo"} = 'b' WHERE ${k} IN (1, 10)`);
    // 20번대가 앞 칸, 10번대가 뒤 칸이어도(칸 묶음마다 따로 고침) 번호 순으로 잠근다
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 2`);
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET pay_status = 'N' WHERE num = 1`);
    const seen: { sql: string; p: unknown[] }[] = [];
    const spy = new Proxy(c, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        if (k !== "query") return typeof v === "function" ? v.bind(t) : v;
        return (sql: string, p?: unknown[]) => (seen.push({ sql, p: p ?? [] }), t.query(sql, p));
      },
    });
    await mergeAws(spy, names, { originKnown: true });
    const live = new RegExp(`\\\`${names.live}\\\`\\.\\\`(\\w+)\\\``);
    const lock = seen.map((x, i) => ({ ...x, i })).filter((x) => /FOR UPDATE/.test(x.sql));
    expect(lock.map((x) => x.sql.match(live)![1])).toEqual(LOCK_ORDER.filter((x) => [...more.map((m) => m[0]), "fone_project", "QUOTATION_LINE", "QUOTATION_PAYMENT"].includes(x)));
    expect(LOCK_ORDER.slice(0, 5)).toEqual(["fone_member", "fone_project", "QUOTATION_LINE", "QUOTATION_PAYMENT", "CARD_USED"]);
    expect(lock.find((x) => x.sql.includes("QUOTATION_LINE"))!.p).toEqual([1, 2]);
    const write = seen.findIndex((x) => /^\s*(UPDATE|DELETE|INSERT)/.test(x.sql) && !/^\s*DELETE FROM .*app_sync_take/.test(x.sql));
    expect(write).toBeGreaterThan(lock.at(-1)!.i);
  });
  it("견적 항목을 번호 순(1 → 2)으로 잡는 페이먼트 저장과 겹쳐도 서로 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_price = 111 WHERE num = 2`);
    await staff.query(`UPDATE ${T("stage", "QUOTATION_LINE")} SET pay_status = 'N' WHERE num = 1`);
    const logs: string[] = [];
    await staff.beginTransaction();
    await staff.query(`SELECT num FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1 FOR UPDATE`);
    const m = mergeAws(c, names, { originKnown: true }, (x) => logs.push(x)).then(() => null, (e: unknown) => e);
    await wait(500);
    await staff.query(`SELECT num FROM ${T("live", "QUOTATION_LINE")} WHERE num = 2 FOR UPDATE`);
    await staff.commit();
    expect(await m).toBeNull();
    expect(logs.join()).not.toContain("교착");
  });
  it("예전 인트라넷에서 지운 프로젝트의 견적 항목(새 인트라넷에서 만든 것)도 잠근 뒤 지울지 정한다", async (ctx) => {
    if (!up) return ctx.skip();
    await staff.query(`UPDATE ${T("base", "fone_project")} SET confirm_manager = 'N' WHERE pro_num = 11`);
    await staff.query(`UPDATE ${T("live", "fone_project")} SET confirm_manager = 'N' WHERE pro_num = 11`);
    await staff.query(`INSERT INTO ${T("live", "QUOTATION_LINE")} VALUES (1000001,11,5,1,'S')`);
    await staff.query(`DELETE FROM ${T("stage", "fone_project")} WHERE pro_num = 11`);
    await staff.query(`DELETE FROM ${T("stage", "QUOTATION_LINE")} WHERE num = 3`);
    // 직원이 그 항목을 잡고 페이먼트를 만드는 중이면, 끝나기를 기다린 뒤 페이먼트를 보고 프로젝트를 남긴다
    await staff.beginTransaction();
    await staff.query(`SELECT num FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1000001 FOR UPDATE`);
    const m = mergeAws(c, names, { originKnown: true }).then(() => null, (e: unknown) => e);
    await wait(500);
    await staff.query(`INSERT INTO ${T("live", "QUOTATION_PAYMENT")} VALUES (1000001,11,'1000001','병','5','','N','N','N','N')`);
    await staff.commit();
    expect(await m).toBeNull();
    expect(await all(`SELECT num FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1000001`)).toEqual([{ num: 1000001 }]);
    expect(await all(`SELECT pro_num FROM ${T("live", "fone_project")} WHERE pro_num = 11`)).toEqual([{ pro_num: 11 }]);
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
    expect([r.updated, r.lockedRows]).toEqual([1, 2]); // 항목 1번과 그 페이먼트 20번. 값만 바뀌어 프로젝트는 잠그지 않는다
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
