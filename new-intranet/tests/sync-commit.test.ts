/**
 * 예전 인트라넷 자료 가져오기의 「반영」과 「어디까지 반영했나」가 한 번에 확정되는가.
 * 반영한 뒤 회차가 실패해도 다음 회차가 같은 덤프를 다시 반영해 그사이 직원이 고친 것을 되돌리면 안 된다.
 * 시험용 DB 를 새로 만들어 쓰고 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
import { legacyDump, startFakeGcp, type FakeGcp } from "./fakeGcp";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_commit";
const ORIGIN = "__t_commit_src"; // 예전 인트라넷 쪽 DB(덤프를 뜨는 곳)
process.env.DB_NAME = LIVE;

vi.mock("../scripts/cafe24", async (real) => ({
  ...(await real<typeof import("../scripts/cafe24")>()),
  checkCafe24: () => undefined,
  cafe24Recorded: async () => true,
  applyCafe24: async () => ({ state: "ok", mismatch: null }),
}));
// 반영을 확정한 뒤의 단계(기준 올리기)에서 회차가 실패하는 때를 만든다
const stop = vi.hoisted(() => ({ promote: false }));
vi.mock("../scripts/syncMerge", async (real) => {
  const m = await real<typeof import("../scripts/syncMerge")>();
  return { ...m, promoteStage: async (...a: Parameters<typeof m.promoteStage>) => {
    if (stop.promote) throw new Error("시험: 기준 올리기에서 멈춤");
    return m.promoteStage(...a);
  } };
});

import { connectionOptions, pool } from "@/lib/db";
import { syncDbs } from "@/lib/afterCutover";
import { isLegacyTable } from "@/lib/legacyTables";
import { setPassword } from "@/lib/repo/members";
import { applyAppTables } from "../scripts/dbSetup";

let job: typeof import("../scripts/sync-job");
let fake: FakeGcp;
let admin: mysql.Connection | undefined;
let up = false;
const names = syncDbs(LIVE);
const ALL = [names.live, names.base, names.stage, names.snapshot, names.oldInput, `${LIVE}_recv`, ORIGIN];
const ENV = { PROJECT_ID: "p", BUCKET: "b", INSTANCE: "i", PITR_DAYS: "7", GCP_TOKEN: "t", POLL_MS: "1" };
const run = (sql: string, p: unknown[] = []) => admin!.query(sql, p);
const all = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await run(sql, p))[0] as unknown as T[];
const T = (d: string, x: string) => `\`${d}\`.\`${x}\``;
const P0 = 900_001;
const ref = (s: string) => `sync/${s}.fp.txt`;
const [A, B, C] = ["20261225T010000Z", "20261226T010000Z", "20261227T010000Z"];
const upload = async (stamp: string) => {
  fake.objects.set(`sync/${stamp}.sql.gz`, await legacyDump(ORIGIN, LIVE));
  fake.objects.set(`sync/${stamp}.fp.txt`, Buffer.from(await job.fingerprint(ORIGIN)));
};
const work = () => job.work(ENV.PROJECT_ID, ENV.BUCKET, ENV.INSTANCE, LIVE);
const imported = async () => (await all<{ r: string }>(`SELECT imported_ref r FROM ${T(LIVE, "app_sync_state")}`))[0].r;
const title = async (n: number) => (await all<{ t: string }>(`SELECT project_name t FROM ${T(LIVE, "fone_project")} WHERE pro_num = ?`, [n]))[0]?.t;
const setTitle = (d: string, n: number, v: string) => run(`UPDATE ${T(d, "fone_project")} SET project_name = ? WHERE pro_num = ?`, [v, n]);
const passIs = async (id: string, pass: string) => {
  const [a] = await all<{ h: string }>(`SELECT pass_hash h FROM ${T(LIVE, "app_member_auth")} WHERE neo_id = ?`, [id]);
  return !!a && bcrypt.compareSync(pass, a.h);
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  Object.assign(process.env, ENV);
  fake = await startFakeGcp();
  process.env.STORAGE_BASE = process.env.SQLADMIN_BASE = process.env.METADATA_BASE = fake.url;
  job = await import("../scripts/sync-job");
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query("SET SESSION sql_mode = ''");
}, 60_000);
/** 예전 인트라넷과 새 인트라넷이 같고, 그 자료(A)를 반영한 때 */
beforeEach(async () => {
  if (!up) return;
  stop.promote = false;
  fake.fail = null;
  fake.objects.clear();
  const tables = (await all<{ n: string }>("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC])).map((x) => x.n).filter(isLegacyTable);
  for (const d of ALL) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const d of [LIVE, ORIGIN]) {
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    for (const n of tables) {
      await run(`CREATE TABLE ${T(d, n)} LIKE ${T(SRC, n)}`);
      await run(`INSERT INTO ${T(d, n)} SELECT * FROM ${T(SRC, n)}`);
    }
    await run(`INSERT INTO ${T(d, "fone_project")} (pro_num, project_name) VALUES (?, '하나'), (?, '두울')`, [P0, P0 + 1]);
    await run(`INSERT INTO ${T(d, "fone_member")} (neo_id, neo_name, neo_pass) VALUES ('t_commit', '김시험', 'old-1')`);
  }
  await applyAppTables(() => undefined);
  await run(`INSERT INTO ${T(LIVE, "app_sync_state")} (id, imported_ref) VALUES (1, ?) ON DUPLICATE KEY UPDATE imported_ref = VALUES(imported_ref)`, [ref(A)]);
  await setPassword("t_commit", "old-1");
  await upload(A);
}, 60_000);
afterAll(async () => {
  if (up) for (const d of ALL) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const k of [...Object.keys(ENV), "STORAGE_BASE", "SQLADMIN_BASE", "METADATA_BASE"]) delete process.env[k];
  await admin?.end();
  await fake?.close();
  await pool().end();
});

describe("반영과 「여기까지 반영함」은 한 번에 확정한다", () => {
  it("버킷 복사가 실패하면 아무것도 반영하지 않고, 다음 회차가 반영한다", async (ctx) => {
    if (!up) return ctx.skip();
    await setTitle(ORIGIN, P0, "하나 예전");
    await upload(B);
    fake.fail = (_m, path) => path.includes("/rewriteTo/");
    await expect(work()).rejects.toThrow();
    expect([await title(P0), await imported()]).toEqual(["하나", ref(A)]);
    fake.fail = null;
    await work();
    expect([await title(P0), await imported()]).toEqual(["하나 예전", ref(B)]);
  }, 60_000);

  it("반영한 뒤 회차가 실패해도 그사이 직원이 고치고 지우고 비밀번호를 바꾼 것을 다음 회차가 되돌리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setTitle(ORIGIN, P0, "하나 예전");
    await run(`INSERT INTO ${T(ORIGIN, "fone_project")} (pro_num, project_name) VALUES (?, '세엣'), (?, '네엣')`, [P0 + 2, P0 + 3]);
    await run(`UPDATE ${T(ORIGIN, "fone_member")} SET neo_pass = 'old-2' WHERE neo_id = 't_commit'`);
    await upload(B);
    stop.promote = true;
    await expect(work()).rejects.toThrow("기준 올리기에서 멈춤");
    stop.promote = false;
    // 반영한 것과 「여기까지」, 비밀번호가 함께 들어갔다
    expect([await title(P0), await title(P0 + 2), await imported(), await passIs("t_commit", "old-2")]).toEqual(["하나 예전", "세엣", ref(B), true]);

    await setTitle(LIVE, P0, "하나 직원");
    await setTitle(LIVE, P0 + 2, "세엣 직원");
    await run(`DELETE FROM ${T(LIVE, "fone_project")} WHERE pro_num = ?`, [P0 + 3]);
    await setPassword("t_commit", "mine-1");
    const kept = async () => [await title(P0), await title(P0 + 2), await title(P0 + 3), await passIs("t_commit", "mine-1")];
    const want = ["하나 직원", "세엣 직원", undefined, true];
    await work();
    expect(await kept()).toEqual(want);
    // 예전 인트라넷이 다른 건만 고친 새 자료: 뒤처진 기준을 B 로 다시 만들어 견준다
    await setTitle(ORIGIN, P0 + 1, "두울 예전");
    await upload(C);
    await work();
    expect([await title(P0 + 1), await imported()]).toEqual(["두울 예전", ref(C)]);
    expect(await kept()).toEqual(want);
  }, 60_000);
});

describe("같은 회차 사이에 비밀번호를 양쪽에서 바꿈", () => {
  const oldPass = (v: string) => run(`UPDATE ${T(ORIGIN, "fone_member")} SET neo_pass = ? WHERE neo_id = 't_commit'`, [v]);
  const told = async () => (await all<{ d: string }>(`SELECT detail d FROM ${T(LIVE, "app_sync_log")} WHERE kind = '양쪽수정' AND tbl = 'fone_member'`)).map((x) => x.d);
  it("새 인트라넷에서 바꾼 것이 이기고 기록에 남는다. 그 뒤 예전 인트라넷에서 또 바꾸면 그것을 따른다", async (ctx) => {
    if (!up) return ctx.skip();
    await setPassword("t_commit", "mine-1");
    await oldPass("old-2");
    await upload(B);
    await work();
    expect([await passIs("t_commit", "mine-1"), await imported()]).toEqual([true, ref(B)]);
    expect(await told()).toEqual(["비밀번호: 양쪽에서 바꿔 새 인트라넷 것을 둠"]);
    // B 를 반영하기 전에 바꾼 것이므로, B 뒤에 예전 쪽에서 새로 바꾼 것이 더 나중이다
    await run(`UPDATE ${T(LIVE, "app_member_auth")} SET updated_at = '2026-12-26 09:00:00' WHERE neo_id = 't_commit'`);
    await oldPass("old-3");
    await upload(C);
    await work();
    expect([await passIs("t_commit", "old-3"), (await told()).length]).toEqual([true, 1]);
  }, 60_000);
  it("새 인트라넷에서 바꾸지 않았으면 예전 인트라넷에서 바꾼 것을 따른다", async (ctx) => {
    if (!up) return ctx.skip();
    await oldPass("old-2");
    await upload(B);
    await work();
    expect([await passIs("t_commit", "old-2"), await told()]).toEqual([true, []]);
    // 가져오기가 맞춘 것은 직원이 바꾼 것으로 치지 않는다
    await oldPass("old-3");
    await upload(C);
    await work();
    expect([await passIs("t_commit", "old-3"), await told()]).toEqual([true, []]);
  }, 60_000);
});

describe("반쯤 바뀐 DB 에는 회차의 다른 일도 손대지 않는다", () => {
  it("전환이 중간에 멈춘 동안에는 업체 계좌를 나누거나 지우지 않고, 끝나면 다시 한다", async (ctx) => {
    if (!up) return ctx.skip();
    await run(`INSERT INTO ${T(LIVE, "app_partner_account")} VALUES (?, '국민', '12345678', '홍', '국민 12345678 홍', 1, '', NOW())`, [P0]); // 전환이 업체 표를 비운 사이의 계좌
    const left = async () => (await all(`SELECT 1 FROM ${T(LIVE, "app_partner_account")} WHERE partner_num = ?`, [P0])).length;
    const cut = (status: string) => run(`INSERT INTO ${T(LIVE, "app_cutover")} (id, status) VALUES (1, ?) ON DUPLICATE KEY UPDATE status = VALUES(status)`, [status]);
    await cut("broken");
    await job.runOnce();
    expect(await left()).toBe(1);
    await run(`DELETE FROM ${T(LIVE, "app_cutover")}`);
    await job.runOnce();
    expect(await left()).toBe(0);
  }, 60_000);
});

describe("처음 설치가 넘겨준 기준", () => {
  const migrate = (o: string) => spawnSync("npx", ["tsx", "scripts/migrate.ts", o], { encoding: "utf8", env: { ...process.env, DB_NAME: LIVE } });
  it("설치에 쓴 덤프를 기준으로 첫 회차가 돌아, 설치 뒤 직원이 고친 것은 두고 예전 쪽 변경만 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 설치 직후: 버킷에는 keep/ 의 설치 덤프뿐이고, 기록은 설치가 적은 것뿐이다
    await run(`DELETE FROM ${T(LIVE, "app_sync_state")}`);
    for (const x of ["sql.gz", "fp.txt"]) {
      fake.objects.set(`keep/${A}.${x}`, fake.objects.get(`sync/${A}.${x}`)!);
      fake.objects.delete(`sync/${A}.${x}`);
    }
    const m = migrate(`--imported-dump=${ref(A)}`);
    expect(m.status, m.stderr).toBe(0);
    expect(await imported()).toBe(ref(A));
    await setTitle(LIVE, P0, "하나 직원");
    await setTitle(ORIGIN, P0 + 1, "두울 예전");
    await upload(B);
    await work();
    expect([await title(P0), await title(P0 + 1), await imported()]).toEqual(["하나 직원", "두울 예전", ref(B)]);
  }, 60_000);
  it("덤프 이름 꼴이 아니면 적지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(migrate("--imported-dump=intranet.sql.gz").status).not.toBe(0);
    expect(await imported()).toBe(ref(A));
  }, 60_000);
});

describe("끝난 전환은 다시 하지 않는다", () => {
  it("명령줄 전환은 어떤 값을 주어도 멈추고 자료와 상태를 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await run(`INSERT INTO ${T(LIVE, "app_cutover")} (id, status) VALUES (1, 'done') ON DUPLICATE KEY UPDATE status = 'done'`);
    await setTitle(LIVE, P0, "하나 직원");
    process.env.FULL_REPLACE = process.env.REDO_CUTOVER = "1";
    try {
      await expect(work()).rejects.toThrow("이미 전환이 끝났습니다");
    } finally {
      delete process.env.FULL_REPLACE; delete process.env.REDO_CUTOVER;
    }
    expect([await title(P0), (await all<{ s: string }>(`SELECT status s FROM ${T(LIVE, "app_cutover")}`))[0].s]).toEqual(["하나 직원", "done"]);
  }, 60_000);
});
