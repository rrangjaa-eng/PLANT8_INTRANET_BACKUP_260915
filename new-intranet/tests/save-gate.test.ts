/**
 * 저장 관문(src/lib/saveGate.ts)과 전환 예약·서버 켜기가 서로를 놓치지 않는가. 시험용 DB 에 필요한 표만 만들어 돌린다.
 *  - 예약과 저장이 겹치면: 먼저 시작한 저장은 끝까지 기다리고(명단에 보인다), 나중 저장은 막힌다. 막히지도 보이지도 않는 저장은 없다.
 *  - 되살리는 중·전환 중에 서버가 켜지면 표를 건드리지 않는다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/form" }) }));
const schema = vi.hoisted(() => ({ apply: vi.fn(async () => {}), pending: vi.fn(async () => [] as string[]) }));
vi.mock("@/lib/schema", () => ({ applySchema: schema.apply, pendingSchema: schema.pending }));
import { connectionOptions, exec, one, pool } from "@/lib/db";
import { enterSave, SAVE_MAX_MIN } from "@/lib/saveGate";
import { reply } from "@/lib/action";
import { getCutover, savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX } from "@/lib/restoreHold";
import { applySchemaOnStart } from "@/instrumentation-node";
import { reqCut } from "./cutover-req";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const DB = "__t_savegate", HOLD = `${DB}${HOLD_SUFFIX}`;
process.env.DB_NAME = DB;
const ME = { neo_id: "a", neo_name: "관리" };
let admin: mysql.Connection | undefined;
let up = false;
const running = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running"))!.n);
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  for (const d of [DB, HOLD]) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
  await admin.query(`CREATE DATABASE \`${DB}\` DEFAULT CHARACTER SET utf8mb4`);
  for (const t of ["app_cutover", "app_sync_state", "app_save_running"]) await admin.query(`CREATE TABLE \`${DB}\`.${t} LIKE \`${SRC}\`.${t}`);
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
  schema.apply.mockClear();
  schema.pending.mockResolvedValue([]);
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

describe("전환 예약과 겹친 저장", () => {
  it("먼저 시작한 저장이 끝난 뒤에 명단을 다시 보고 예약한다. 그사이 누른 저장은 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const leave = (await enterSave())!;
    const order: string[] = [];
    const { noteSyncState, requestCutover } = await import("@/lib/cutover");
    const { TEST_REF } = await import("./cutover-req");
    await noteSyncState(TEST_REF, null);
    const res = requestCutover(ME, TEST_REF, async () => { order.push("명단"); return null; });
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
    const { noteSyncState, requestCutover } = await import("@/lib/cutover");
    const { TEST_REF } = await import("./cutover-req");
    await noteSyncState(TEST_REF, null);
    let late: Promise<unknown> | undefined;
    const why = await requestCutover(ME, TEST_REF, async () => { late = enterSave(); await wait(200); return "새 사람"; });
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
  const start = async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => { throw new Error("서버 멈춤"); }) as never);
    try { return await applySchemaOnStart().then(() => "켜짐", (e: Error) => e.message); } finally { exit.mockRestore(); }
  };
  it("되살리는 중이면(운영 DB 가 잠깐 없어도) 표를 건드리지 않고 켠다", async (ctx) => {
    if (!up) return ctx.skip();
    await admin!.query(`CREATE DATABASE \`${HOLD}\``);
    process.env.DB_NAME = DB;
    expect(await start()).toBe("켜짐");
    expect(schema.apply).not.toHaveBeenCalled();
  });
  it("전환 중이면 건너뛰되, 이 버전이 더할 표가 있으면 켜지지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("REPLACE INTO app_cutover (id, status) VALUES (1, 'running')");
    expect(await start()).toBe("켜짐");
    schema.pending.mockResolvedValue(["099_new.sql"]);
    expect(await start()).toBe("서버 멈춤");
    expect(schema.apply).not.toHaveBeenCalled();
  });
  it("보통 때와 예약만 된 때는 표를 맞춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("REPLACE INTO app_cutover (id, status) VALUES (1, 'requested')");
    await start();
    expect(schema.apply).toHaveBeenCalledTimes(1);
  });
});
