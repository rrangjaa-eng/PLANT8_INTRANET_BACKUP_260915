/**
 * 예전 인트라넷 자료 가져오기가 도는 사이 화면에서 같은 이름·코드·번호를 등록하는 경우(scripts/syncNameLock.ts).
 * 가져오기 연결을 감싸 정해진 문장 앞에서 멈추고, 다른 연결로 직원 저장을 실제로 끼워 넣는다.
 * 시험용 DB 를 새로 만들어 쓰고 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mysql, { type PoolConnection } from "mysql2/promise";
import { dbUp } from "./dbUp";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_sname";
process.env.DB_NAME = LIVE;

import { syncDbs } from "@/lib/afterCutover";
import { connectionOptions, DB_LIMITS, pool, type Db } from "@/lib/db";
import { FormError } from "@/lib/form";
import { isLegacyTable } from "@/lib/legacyTables";
import { cate1ByTitle, clientByCode, insertCard, insertCate1, insertCate2, insertClient, insertPartner, partnersByCompany } from "@/lib/repo/masters";
import { insertMember } from "@/lib/repo/members";
import { insertProject } from "@/lib/repo/projects";
import { applyAppTables } from "../scripts/dbSetup";
import { mergeAws } from "../scripts/syncMerge";

const names = syncDbs(LIVE);
const THREE = [names.live, names.base, names.stage];
const N = 900_000; // 예전 인트라넷 번호 범위(1,000,000 미만) 안에서 로컬 자료와 겹치지 않는 번호
const T = (d: string, x: string) => `\`${d}\`.\`${x}\``;
let admin: mysql.Connection | undefined;
let up = false;
const run = (sql: string, p: unknown[] = []) => admin!.query(sql, p);
const all = async <R = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await run(sql, p))[0] as unknown as R[];
const each = async (sql: (d: string) => string, dbs = THREE) => { for (const d of dbs) await run(sql(d)); };
const stage = (sql: string) => run(sql.replaceAll("@", `\`${names.stage}\`.`));
const live = (sql: string) => run(sql.replaceAll("@", `\`${LIVE}\`.`));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 가져오기 한 회차. at 이 참인 첫 문장(커밋은 「COMMIT」) 바로 앞에서 staff 를 시작하고, 그 저장이 끝나거나 잠금을 기다릴 만큼(0.4초) 지난 뒤 이어 간다.
 * 돌려주는 staff 는 저장이 모두 끝난 결과, waited 는 그 저장이 가져오기를 기다렸는가.
 */
async function mergeWith<R>(at: (sql: string) => boolean, staff: () => Promise<R>) {
  const c = await pool().getConnection();
  let started: Promise<R> | undefined, waited = false;
  const cut = async (sql: string) => {
    if (started || !at(sql)) return;
    started = staff();
    waited = await Promise.race([started.then(() => false, () => false), sleep(400).then(() => true)]);
  };
  const spy = new Proxy(c, {
    get(o, k) {
      const v = Reflect.get(o, k) as unknown;
      if (k === "query") return async (sql: string, p?: unknown[]) => { await cut(sql); return o.query(sql, p); };
      if (k === "commit") return async () => { await cut("COMMIT"); return o.commit(); };
      return typeof v === "function" ? v.bind(o) : v;
    },
  }) as PoolConnection;
  try {
    const result = await mergeAws(spy, names, { originKnown: true });
    expect(started, "직원 저장이 끼어들지 않았다").toBeDefined();
    return { result, waited, staff: await started! };
  } finally {
    c.release();
  }
}
const merge = async () => {
  const c = await pool().getConnection();
  try {
    return await mergeAws(c, names, { originKnown: true });
  } finally {
    c.release();
  }
};
const freeLocks = async () => {
  const locks = ["plant8:partner-master", "plant8:client-master", "plant8:card-master", "plant8:cate1", `plant8:cate2:${N}`, "plant8:member-new", "plant8_project_code"];
  return (await all<{ f: number }>(`SELECT ${locks.map((x) => `IS_FREE_LOCK('${x}')`).join(" + ")} f`))[0].f === locks.length;
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query("SET SESSION sql_mode = ''");
}, 60_000);
beforeEach(async () => {
  if (!up) return;
  const tables = (await all<{ n: string }>("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC])).map((x) => x.n).filter(isLegacyTable);
  await each((d) => `DROP DATABASE IF EXISTS \`${d}\``);
  for (const d of THREE) {
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    for (const n of tables) {
      await run(`CREATE TABLE ${T(d, n)} LIKE ${T(SRC, n)}`);
      await run(`ALTER TABLE ${T(d, n)} AUTO_INCREMENT = 1000000`);
    }
  }
  await applyAppTables(() => undefined);
}, 60_000);
afterAll(async () => {
  if (up) await each((d) => `DROP DATABASE IF EXISTS \`${d}\``);
  await admin?.end();
  await pool().end();
});

describe("가져오기와 화면 등록이 겹치면", () => {
  it("같은 업체·클라이언트·카드·분류·직원·프로젝트 번호가 둘 생기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await each((d) => `INSERT INTO ${T(d, "REPORT_CATEGORY1")} SET cate_num = ${N}, cate_title = '있던 대분류'`);
    await live("INSERT INTO @fone_client SET partner_name = '있던 곳', partner_id = 'HAVE'");
    await stage(`INSERT INTO @fone_partners SET num = ${N}, company = '겹침'`);
    await stage(`INSERT INTO @fone_client SET num = ${N}, partner_name = '겹침', partner_id = 'DUP'`);
    await stage(`INSERT INTO @fone_card SET num = ${N}, card_num = '9999', card_name = '겹침'`);
    await stage(`INSERT INTO @REPORT_CATEGORY1 SET cate_num = ${N + 1}, cate_title = '겹침'`);
    await stage(`INSERT INTO @REPORT_CATEGORY2 SET NUM = ${N}, CATE_NUM = '${N}', SUBCATE_TIT = '겹침'`);
    await stage(`INSERT INTO @fone_member SET neo_no = ${N}, neo_id = 'dup', neo_name = '겹침', neo_pass = ''`);
    await stage(`INSERT INTO @fone_project SET pro_num = ${N}, project_name = '[31005] 예전'`);
    const c1 = (await cate1ByTitle("있던 대분류"))!;
    const acc = { bank: "", account: "", holder: "" };
    const taken = (hit: (c: Db) => Promise<unknown>) => async (c: Db) => { const h = await hit(c); if (Array.isArray(h) ? h.length : h) throw new FormError("이미 있음"); };
    const { staff } = await mergeWith((s) => s === "COMMIT", () => Promise.allSettled<unknown>([
      insertPartner({ company: "겹침", contact_name: "", contact_phone: "", contact_hphone: "", account_number: "" }, acc, undefined, taken((c) => partnersByCompany("겹침", c))),
      insertClient("겹침", "DUP", undefined, taken((c) => clientByCode("DUP", 0, c))),
      insertCard("겹침", "9999"),
      insertCate1("겹침"),
      insertCate2(c1, "겹침", 1),
      insertMember({ neo_id: "dup", neo_name: "겹침", neo_team: "", neo_subteam: "", neo_manager: "", neo_auth: 1, neo_mail: "" }, "x"),
      insertProject({
        client: "HAVE", client_kor: "", client_name: "", team: "", subteam: "", project_quotation: 0, start_date: "2031-01-01", end_date: "2031-01-02",
        project_place: "", project_target: "", project_name: "직원", po_gbn: "N", po_number: "", description: "", common_project: "",
      }, "dup"),
    ]));
    // 앞의 여섯은 방금 가져온 것을 보고 멈추고, 프로젝트는 그다음 번호를 받는다
    expect(staff.slice(0, 6).map((x) => (x.status === "rejected" ? x.reason instanceof FormError : x.value))).toEqual(Array(6).fill(true));
    expect(staff[6]).toMatchObject({ status: "fulfilled", value: { code: "31006" } });
    const n = async (tb: string, w: string) => (await all<{ n: number }>(`SELECT COUNT(*) n FROM ${T(LIVE, tb)} WHERE ${w}`))[0].n;
    expect([
      await n("fone_partners", "company = '겹침'"), await n("fone_client", "partner_id = 'DUP'"), await n("fone_card", "card_num = '9999'"),
      await n("REPORT_CATEGORY1", "cate_title = '겹침'"), await n("REPORT_CATEGORY2", "SUBCATE_TIT = '겹침'"), await n("fone_member", "neo_id = 'dup'"),
    ]).toEqual([1, 1, 1, 1, 1, 1]);
    expect(await freeLocks()).toBe(true);
  }, 60_000);

  it("이름·번호가 바뀌지 않은 회차는 화면 등록을 기다리게 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await each((d) => `INSERT INTO ${T(d, "fone_partners")} SET num = ${N}, company = 'A', account_number = ''`);
    await stage(`UPDATE @fone_partners SET contact_name = '예전' WHERE num = ${N}`);
    let free = false;
    await mergeWith((s) => s === "COMMIT", async () => { free = await freeLocks(); });
    expect(free).toBe(true);
  }, 60_000);

  it("화면 저장이 끝나지 않으면 아무것도 바꾸지 않고 멈추고, 중간에 실패해도 이름 잠금을 풀어 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await stage(`INSERT INTO @fone_client SET num = ${N}, partner_name = 'A', partner_id = 'A'`);
    await stage(`INSERT INTO @fone_partners SET num = ${N}, company = 'A'`);
    const limits = DB_LIMITS as { lockWaitSec: number }, was = limits.lockWaitSec;
    const none = async () => expect(await all(`SELECT num FROM ${T(LIVE, "fone_client")} UNION SELECT num FROM ${T(LIVE, "fone_partners")}`)).toEqual([]);
    await run("DO GET_LOCK('plant8:partner-master', 0)");
    limits.lockWaitSec = 1;
    try {
      await expect(merge()).rejects.toThrow("화면 저장이 끝나지 않아");
    } finally {
      limits.lockWaitSec = was;
      await run("DO RELEASE_LOCK('plant8:partner-master')");
    }
    await none();
    expect(await freeLocks()).toBe(true);
    await expect(mergeWith((s) => s === "COMMIT", () => Promise.resolve()).then(() => { throw new Error("여기까지 오면 됨"); })).rejects.toThrow("여기까지 오면 됨");
    expect(await freeLocks()).toBe(true);
    // 반영하다 실패(새 DB 의 기록 표가 없음)
    await stage(`UPDATE @fone_client SET partner_name = 'B' WHERE num = ${N}`);
    await live("DROP TABLE @app_sync_take");
    await run(`INSERT INTO ${T(names.base, "fone_client")} SET num = ${N + 5}, partner_name = 'gone'`);
    await expect(merge()).rejects.toThrow("app_sync_take");
    expect(await freeLocks()).toBe(true);
  }, 60_000);
});
