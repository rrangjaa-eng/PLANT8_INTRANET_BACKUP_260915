/**
 * 저장 관문(src/lib/saveGate.ts)과 전환 예약·서버 켜기가 서로를 놓치지 않는가. 시험용 DB 에 필요한 표만 만들어 돌린다.
 *  - 예약과 저장이 겹치면: 먼저 시작한 저장은 끝까지 기다리고(명단에 보인다), 나중 저장은 막힌다. 막히지도 보이지도 않는 저장은 없다.
 *  - 되살리는 중·전환 중에 서버가 켜지면 표를 건드리지 않는다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/form" }) }));
const who = vi.hoisted(() => ({ user: null as { neo_id: string; neo_name: string } | null }));
vi.mock("@/lib/session", () => ({ currentUser: async () => who.user }));
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { connectionOptions, exec, one, pool, POOL_SIZE, rows, takeConn, tx } from "@/lib/db";
import { enterSave as enterSaveIn, SAVE_MAX_MIN } from "@/lib/saveGate";
import { withOnceSlot } from "@/lib/once";
import { reply, run } from "@/lib/action";
import { recentEditors } from "@/lib/audit";
import * as Members from "@/lib/repo/members";
import { applySchema, MIGRATE_LOCK } from "@/lib/schema";
import { CUTOVER_WIPE, getCutover, savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX } from "@/lib/restoreHold";
import { applySchemaOnStart } from "@/instrumentation-node";
import { reqCut } from "./cutover-req";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const DB = "__t_savegate", HOLD = `${DB}${HOLD_SUFFIX}`;
process.env.DB_NAME = DB;
const ME = { neo_id: "a", neo_name: "관리" };
let admin: mysql.Connection | undefined;
let up = false;
/** 관문은 요청 자리(once.ts) 안에서만 지난다 */
const enterSave = () => withOnceSlot(() => enterSaveIn());
const running = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running"))!.n);
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  for (const d of [DB, HOLD]) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
  await admin.query(`CREATE DATABASE \`${DB}\` DEFAULT CHARACTER SET utf8mb4`);
  for (const t of ["app_cutover", "app_sync_state", "app_sync_log", "app_save_running", "app_saver", "app_audit_log"]) await admin.query(`CREATE TABLE \`${DB}\`.${t} LIKE \`${SRC}\`.${t}`);
});
afterAll(async () => {
  if (!up) return;
  await pool().end();
  for (const d of [DB, HOLD]) await admin!.query(`DROP DATABASE IF EXISTS \`${d}\``);
  await admin!.end();
});
beforeEach(async () => {
  if (!up) return;
  await exec("DELETE FROM app_cutover");
  await exec("DELETE FROM app_save_running");
  await admin!.query(`DROP DATABASE IF EXISTS \`${HOLD}\``);
  await exec("DELETE FROM app_saver");
  who.user = null;
});

describe("저장 관문", () => {
  it("막히지 않았으면 들어가고, 끝나면 표시가 지워진다(전환 줄이 아직 없어도)", async (ctx) => {
    if (!up) return ctx.skip();
    const leave = await enterSave();
    expect(leave).not.toBeNull();
    expect(await running()).toBe(1);
    await leave!();
    expect(await running()).toBe(0);
  });
  it("예약·진행·멈춤·되살리는 중이면 들어가지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const s of ["requested", "running", "broken"]) {
      await exec("REPLACE INTO app_cutover (id, status) VALUES (1, ?)", [s]);
      expect(await enterSave(), s).toBeNull();
    }
    await exec("REPLACE INTO app_cutover (id, status) VALUES (1, 'done')");
    await admin!.query(`CREATE DATABASE \`${HOLD}\``);
    expect(await enterSave()).toBeNull();
    expect(await running()).toBe(0);
  });
  it("저장 동작은 실패해도 표시를 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    let inside = 0;
    const r = await reply([], async () => { inside = await running(); throw new Error("x"); });
    expect([r.ok, inside, await running()]).toEqual([false, 1, 0]);
  });
});

describe("오래 걸리는 저장", () => {
  afterEach(() => vi.restoreAllMocks());
  /** 관문을 지난 뒤 min 분이 흐른 것으로 하고 저장한다. before: 저장을 확정하기 전에 할 일 */
  const slowSave = (min: number, before: () => Promise<unknown>) =>
    reply([], async () => {
      await tx(async (c) => {
        await exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title) VALUES (NOW(), 'x', 'setting', '시험', '느린 저장')", [], c);
        const now = Date.now();
        vi.spyOn(Date, "now").mockReturnValue(now + min * 60_000);
        await before();
      });
      return { ok: true, msg: "저장" };
    });
  const saved = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_audit_log WHERE title = '느린 저장'"))!.n);

  it("살아 있는 저장은 표시를 새로 적어, 전환이 끝날 때까지 기다린다", async (ctx) => {
    if (!up) return ctx.skip();
    let at: { m: number } | undefined;
    const r = await reply([], async () => {
      await exec("UPDATE app_save_running SET started_at = DATE_SUB(started_at, INTERVAL 5 MINUTE)");
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 5 * 60_000);
      await rows("SELECT 2");
      vi.restoreAllMocks();
      at = await one<{ m: number }>("SELECT ABS(TIMESTAMPDIFF(MINUTE, started_at, ?)) m FROM app_save_running", [(await import("@/lib/db")).nowKst()]);
      return { ok: true, msg: "" };
    });
    expect([r.ok, Number(at?.m) < 5]).toEqual([true, true]);
  });
  it("표시가 치워진 뒤에는 확정하지 않고 되돌린다(전환이 시작됐을 수 있다)", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_audit_log");
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const r = await slowSave(7, async () => admin!.query(`DELETE FROM \`${DB}\`.app_save_running`));
    err.mockRestore();
    expect(r.ok).toBe(false);
    expect(r.msg).toContain("저장 시간이 초과되어");
    vi.restoreAllMocks();
    expect(await saved()).toBe(0);
  });
});

describe("저장을 시작한 사람과 되살리는 중", () => {
  it("변경 기록을 남기지 못한 저장도 「최근 저장한 사람」에 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_audit_log");
    who.user = { neo_id: "u9", neo_name: "저장한이" };
    await reply([], async () => ({ ok: true, msg: "" }));
    expect(await recentEditors(20)).toEqual([{ id: "u9", name: "저장한이" }]);
  });
  it("전환 예약·취소처럼 전환 중에도 받는 동작도 되살리는 중에는 막고, 로그인만 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    await admin!.query(`CREATE DATABASE \`${HOLD}\``);
    const fn = vi.fn(async () => 1);
    await expect(run(null, fn, "/x", { duringCutover: true })).rejects.toThrow("NEXT_REDIRECT");
    expect(fn).not.toHaveBeenCalled();
    expect(await run(null, fn, "/x", { duringCutover: true, duringRestore: true })).toBe(1);
  });
});

describe("전환 때 비우는 두 번 눌림 방지 표", () => {
  it("남는 리저브 장부를 만든 표는 남기고 나머지만 비운다", async (ctx) => {
    if (!up) return ctx.skip();
    await admin!.query(`CREATE TABLE IF NOT EXISTS \`${DB}\`.app_submit_token LIKE \`${SRC}\`.app_submit_token`);
    await exec("INSERT INTO app_submit_token (token, created_at, made_url) VALUES ('a', NOW(), '/reserve/bill/3'), ('b', NOW(), '/projects/7'), ('c', NOW(), NULL)");
    await exec("INSERT INTO app_submit_token (token, created_at, kept) VALUES ('d', NOW(), 1)"); // 저장은 됐는데 주소를 못 적은 리저브 등록
    const w = CUTOVER_WIPE.find((x) => x.table === "app_submit_token")!;
    await exec(`DELETE FROM app_submit_token WHERE ${w.where}`);
    expect(await rows("SELECT token FROM app_submit_token ORDER BY token")).toEqual([{ token: "a" }, { token: "d" }]);
  });
});

describe("자리 없이 관문을 지나는 저장", () => {
  it("enterSave 를 run·reply·withOnceSlot 밖에서 부르면 아무것도 적지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(enterSaveIn()).rejects.toThrow(/안에서만/);
    expect(await running()).toBe(0);
  });
  it("계정 복구가 오래 멈춘 사이 전환이 시작돼 표시가 치워졌으면, 이어져도 확정하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recoverInGate } = await import("../scripts/recover-admin");
    const real = Date.now;
    // 관문을 지나 직원을 읽는 순간 멈췄다가 7분 뒤에 이어진다
    await exec("CREATE TABLE IF NOT EXISTS fone_member LIKE `" + SRC + "`.fone_member");
    vi.spyOn(Members, "getMemberById").mockImplementation(async () => {
      vi.spyOn(Date, "now").mockImplementation(() => real() + (SAVE_MAX_MIN + 1) * 60_000);
      await admin!.query(`DELETE FROM \`${DB}\`.app_save_running`); // 전환이 오래된 표시를 치웠다(saveGate.waitSavesDone)
      return undefined;
    });
    try {
      await expect(recoverInGate("t_late", "recover-pass-1")).rejects.toThrow(/너무 오래/);
    } finally {
      vi.restoreAllMocks();
    }
    expect(await rows("SELECT neo_id FROM fone_member WHERE neo_id = 't_late'")).toEqual([]);
  });
});

describe("전환 예약과 겹친 저장", () => {
  it("기다리는 저장들이 연결을 모두 쥐고 있어도 예약은 제 연결 하나로 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    const { cutoverSeen, noteSyncState, requestCutover } = await import("@/lib/cutover");
    const { TEST_REF } = await import("./cutover-req");
    await noteSyncState(TEST_REF, null);
    const SEEN = cutoverSeen(await getCutover());
    await enterSave();
    const res = requestCutover(ME, TEST_REF, SEEN, async (db) => (await recentEditors(20, db), null));
    await wait(400); // 예약이 연결 하나를 쥐고 저장이 끝나기를 기다린다
    const held = await Promise.all(Array.from({ length: POOL_SIZE - 1 }, () => takeConn()));
    try {
      await admin!.query(`DELETE FROM \`${DB}\`.app_save_running`);
      expect(await res).toBeNull();
    } finally {
      for (const c of held) c.release();
    }
  });
  it("먼저 시작한 저장이 끝난 뒤에 명단을 다시 보고 예약한다. 그사이 누른 저장은 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const leave = (await enterSave())!;
    const order: string[] = [];
    const { cutoverSeen, noteSyncState, requestCutover } = await import("@/lib/cutover");
    const { TEST_REF } = await import("./cutover-req");
    await noteSyncState(TEST_REF, null);
    const SEEN = cutoverSeen(await getCutover());
    const res = requestCutover(ME, TEST_REF, SEEN, async () => { order.push("명단"); return null; });
    await wait(500);
    const late = enterSave(); // 예약이 정해지기 전에 누른 저장: 관문에서 기다린다
    await wait(300);
    order.push("저장 끝");
    await leave();
    expect(await res).toBeNull();
    expect(order).toEqual(["저장 끝", "명단"]);
    expect(await late).toBeNull();
    expect(await savesBlocked()).toContain("전환");
  });
  it("명단에 새 사람이 있으면 예약하지 않은 것으로 되돌리고, 기다리던 저장은 들어간다", async (ctx) => {
    if (!up) return ctx.skip();
    const { cutoverSeen, noteSyncState, requestCutover } = await import("@/lib/cutover");
    const { TEST_REF } = await import("./cutover-req");
    await noteSyncState(TEST_REF, null);
    const SEEN = cutoverSeen(await getCutover());
    let late: Promise<unknown> | undefined;
    const why = await requestCutover(ME, TEST_REF, SEEN, async () => { late = enterSave(); await wait(200); return "새 사람"; });
    expect(why).toBe("새 사람");
    expect((await getCutover())?.status).toBe("canceled");
    expect(await late).not.toBeNull();
  });
  it("저장이 끝나지 않으면 예약하지 않는다. 서버가 꺼져 남은 오래된 표시는 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO app_save_running (id, started_at) VALUES ('old', DATE_SUB(NOW(), INTERVAL ? MINUTE))", [SAVE_MAX_MIN + 60 * 24]);
    const leave = (await enterSave())!;
    expect(await reqCut(ME)).toContain("지금 저장 중인 직원이 있어");
    expect((await getCutover())?.status).toBe("canceled");
    await leave();
    expect(await reqCut(ME)).toBeNull();
  });
});

describe("자료를 통째로 바꾸는 중에 서버가 켜질 때", () => {
  // 작은 sql 폴더로 표 맞추기를 실제로 돌린다
  let dir = "";
  const file = (name: string, sql: string) => fs.writeFileSync(path.join(dir, name), sql);
  const ran = async (table: string) => (await rows("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?", [DB, table])).length > 0;
  const status = (st: string, fromBroken = 0) => exec("REPLACE INTO app_cutover (id, status, from_broken) VALUES (1, ?, ?)", [st, fromBroken]);
  beforeAll(async () => {
    if (!up) return;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sql-"));
    fs.copyFileSync("sql/000_app_migration.sql", path.join(dir, "000_app_migration.sql"));
    fs.copyFileSync("sql/051_migration_sha.sql", path.join(dir, "051_migration_sha.sql")); // 지문 칸
    file("001_a.sql", "CREATE TABLE app_t_one (a INT);");
    process.env.SQL_DIR = dir;
  });
  afterAll(() => {
    delete process.env.SQL_DIR;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
  const start = async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => { throw new Error("서버 멈춤"); }) as never);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try { return await applySchemaOnStart().then(() => "켜짐", (e: Error) => e.message); } finally { exit.mockRestore(); err.mockRestore(); }
  };
  it("되살리는 중이면(운영 DB 가 잠깐 없어도) 표를 건드리지 않고 켠다", async (ctx) => {
    if (!up) return ctx.skip();
    await admin!.query(`CREATE DATABASE \`${HOLD}\``);
    expect(await start()).toBe("켜짐");
    expect(await ran("app_t_one")).toBe(false);
  });
  it("보통 때와 예약만 된 때는 표를 맞춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await status("requested");
    expect(await start()).toBe("켜짐");
    expect(await ran("app_t_one")).toBe(true);
  });
  it("전환 중이면 건너뛰되, 이 버전이 더할 표가 있으면 켜지지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await status("running");
    expect(await start()).toBe("켜짐");
    file("099_new.sql", "CREATE TABLE app_t_two (a INT);");
    expect(await start()).toBe("서버 멈춤");
    expect(await ran("app_t_two")).toBe(false);
  });
  it("잠금을 기다리는 사이 전환이 시작돼도 표를 건드리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    fs.rmSync(path.join(dir, "099_new.sql"), { force: true });
    await admin!.query("SELECT GET_LOCK(?, 0)", [MIGRATE_LOCK]); // 전환이 옛 표를 갈아 끼우며 쥔 잠금
    const said: string[] = [];
    const res = applySchema(pool(), (m) => said.push(m));
    await wait(200);
    await status("running");
    try { expect(await res).toEqual([]); } finally { await admin!.query("SELECT RELEASE_LOCK(?)", [MIGRATE_LOCK]); }
    expect(said.join()).toContain("건너뜁니다");
  }, 15_000);
  it("전환이 멈춘 DB 에서는 새 표만 만들고 옛 표와 딸린 기록은 건드리지 않는다. 작업에게 「진행 중」은 멈춘 것이다", async (ctx) => {
    if (!up) return ctx.skip();
    // 반쯤 들어온 옛 표: 페이먼트는 비었고, 묶은 항목 기록은 남아 있다
    await exec("CREATE TABLE QUOTATION_PAYMENT (num INT PRIMARY KEY, quo_num VARCHAR(45))");
    await exec("CREATE TABLE QUOTATION_LINE (num INT PRIMARY KEY)");
    await exec("CREATE TABLE app_payment_line (pay_num INT, line_num INT, pos INT)");
    await exec("INSERT INTO app_payment_line VALUES (1, 2, 0)");
    const left = async () => (await rows("SELECT 1 FROM app_payment_line")).length;
    file("099_new.sql", "CREATE TABLE app_t_two (a INT);");
    await status("requested", 1);
    expect(await applySchema(pool())).toEqual(["099_new.sql"]);
    expect(await left()).toBe(1);
    await status("running");
    await applySchema(pool(), () => {}, dir, { job: true });
    expect(await left()).toBe(1);
  });
});
