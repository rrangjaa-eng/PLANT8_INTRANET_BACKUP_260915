/**
 * 전환이 자료를 바꾸다 멈춤 → 그 시각으로 DB 를 되살림(afterRestore) → 다시 예약해 끝까지, 를 한 줄로 잇는다.
 * 되살리기는 견줄 기준 DB 를 지우고, 다시 하는 전환은 그 기준으로 「새 인트라넷에서 바꾼 비밀번호」를 가린다. 따로따로 보면 둘 다 맞아 보인다.
 * 버킷·Cloud SQL 은 가짜 서버(fakeGcp), DB 는 새로 만든 시험용 DB. 구버전 자료 넣기는 따로 시험이 있어 바꿔 끼운다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import { dbUp } from "./dbUp";
import { legacyDump, startFakeGcp, type FakeGcp } from "./fakeGcp";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_cutres";
const ORIGIN = "__t_cutres_src"; // 예전 인트라넷 쪽 DB(덤프를 뜨는 곳)
process.env.DB_NAME = LIVE;

vi.mock("../scripts/cafe24", async (real) => ({
  ...(await real<typeof import("../scripts/cafe24")>()),
  checkCafe24: () => undefined,
  cafe24Recorded: async () => true,
  applyCafe24: async () => ({ state: "ok", mismatch: null }),
}));

import { connectionOptions, pool } from "@/lib/db";
import { copyDbs, dumpRefOf, syncDbs } from "@/lib/afterCutover";
import { isLegacyTable } from "@/lib/legacyTables";
import { cutoverSeen, getCutover, getSyncState, requestCutover } from "@/lib/cutover";
import { setPassword } from "@/lib/repo/members";
import { applyAppTables } from "../scripts/dbSetup";
import { afterRestore } from "../scripts/afterRestore";

let job: typeof import("../scripts/sync-job");
let fake: FakeGcp;
let admin: mysql.Connection | undefined;
let up = false;
const names = syncDbs(LIVE);
const ALL = [names.live, ...copyDbs(names.live), ORIGIN];
const ENV = { PROJECT_ID: "p", BUCKET: "b", INSTANCE: "i", PITR_DAYS: "7", GCP_TOKEN: "t", POLL_MS: "1" };
const A = "20261220T010000Z", B = "20261221T010000Z", C = "20261222T010000Z";
const ref = (s: string) => `sync/${s}.fp.txt`;
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await pool().query(sql, p))[0] as T[];
const work = () => job.work(ENV.PROJECT_ID, ENV.BUCKET, ENV.INSTANCE, LIVE);
async function upload(stamp: string) {
  fake.objects.set(`sync/${stamp}.sql.gz`, await legacyDump(ORIGIN, LIVE));
  fake.objects.set(`sync/${stamp}.fp.txt`, Buffer.from(await job.fingerprint(ORIGIN)));
}
const oldPass = (id: string, pass: string) => q(`UPDATE \`${ORIGIN}\`.fone_member SET neo_pass = ? WHERE neo_id = ?`, [pass, id]);
const opens = async (id: string, pass: string) => bcrypt.compare(pass, (await q<{ h: string }>("SELECT pass_hash h FROM app_member_auth WHERE neo_id = ?", [id]))[0].h);
const status = async () => (await getCutover())?.status;
const reserve = async (stamp: string) => expect(await requestCutover({ neo_id: "__cr" }, ref(stamp), cutoverSeen(await getCutover()))).toBeFalsy();
/** 전환이 도는 중인 시각으로 되살린 모습 */
const restore = async () => {
  await q("UPDATE app_cutover SET status = 'running', finished_at = NULL WHERE id = 1");
  await afterRestore(() => undefined);
  expect([await status(), await dumpRefOf(names.base)]).toEqual(["broken", null]);
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  Object.assign(process.env, ENV);
  fake = await startFakeGcp();
  process.env.STORAGE_BASE = process.env.SQLADMIN_BASE = process.env.METADATA_BASE = fake.url;
  job = await import("../scripts/sync-job"); // 주소는 불러올 때 읽는다
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query("SET SESSION sql_mode = ''");
  for (const d of ALL) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const d of [ORIGIN, LIVE]) await admin.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
  const [t] = await admin.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC]);
  for (const { n } of t as { n: string }[]) {
    if (!isLegacyTable(n)) continue;
    await admin.query(`CREATE TABLE \`${ORIGIN}\`.\`${n}\` LIKE \`${SRC}\`.\`${n}\``);
    await admin.query(`INSERT INTO \`${ORIGIN}\`.\`${n}\` SELECT * FROM \`${SRC}\`.\`${n}\``);
  }
  for (const id of ["__cr_both", "__cr_old", "__cr_mine"])
    await admin.query(`INSERT INTO \`${ORIGIN}\`.fone_member (neo_id, neo_name, neo_pass, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, '기획실', '기획1팀', '', 1)`, [id, id, `${id}-0`]);
  for (const { n } of t as { n: string }[]) {
    if (!isLegacyTable(n)) continue;
    await admin.query(`CREATE TABLE \`${LIVE}\`.\`${n}\` LIKE \`${ORIGIN}\`.\`${n}\``);
    await admin.query(`INSERT INTO \`${LIVE}\`.\`${n}\` SELECT * FROM \`${ORIGIN}\`.\`${n}\``);
  }
  await applyAppTables(() => undefined);
}, 120_000);
afterAll(async () => {
  if (up) for (const d of ALL) await admin!.query(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const k of [...Object.keys(ENV), "STORAGE_BASE", "SQLADMIN_BASE", "METADATA_BASE"]) delete process.env[k];
  await admin?.end();
  await fake?.close();
  await pool().end();
});

describe("비교 기준이 원래 없는 전환", () => {
  const go = () => job.cutoverSources({ project: "p", instance: "i", bucket: "b", database: LIVE, dumps: job.dumpsFrom([...fake.objects.keys()], []) }, ref(A), "");
  it("새 직원·비밀번호가 그대로인 직원만 있으면 막지 않고, 어느 쪽에서 바꿨는지 가릴 수 없는 직원이 있으면 까닭을 알리고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await setPassword("__cr_mine", "__cr_mine-0"); // 해시가 있고 예전 쪽은 그대로
    await oldPass("__cr_old", "changed"); // 해시가 아직 없는 직원(새 직원과 같다)
    await upload(A);
    await expect(go()).resolves.toBeUndefined();
    await setPassword("__cr_old", "__cr_old-0");
    await expect(go()).rejects.toThrow(/비밀번호.*가릴 지난 기준.*없어 전환하지 않았습니다/);
    await oldPass("__cr_old", "__cr_old-0");
    await admin!.query(`DROP DATABASE \`${names.stage}\``);
  });
});

describe("전환이 멈춘 시각으로 되살린 뒤 이어서 전환", () => {
  it("새 인트라넷에서 바꾼 비밀번호를 지키고 예전에서만 바꾼 것은 맞춘다. 기준을 못 만들면 비밀번호를 건드리기 전에 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    // 마지막 가져오기(A) 뒤: both 는 양쪽에서, old 는 예전에서만, mine 은 새 인트라넷에서만 바꿨다
    for (const id of ["__cr_both", "__cr_old", "__cr_mine"]) await setPassword(id, `${id}-0`);
    await q("UPDATE app_member_auth SET updated_at = '2026-12-01 09:00:00'");
    await upload(A);
    for (const x of ["sql.gz", "fp.txt"]) fake.objects.set(`keep/${A}.${x}`, fake.objects.get(`sync/${A}.${x}`)!);
    await q("INSERT INTO app_sync_state (id, imported_ref, checked_at) VALUES (1, ?, NOW()) ON DUPLICATE KEY UPDATE imported_ref = VALUES(imported_ref)", [ref(A)]);
    await setPassword("__cr_both", "both-mine");
    await setPassword("__cr_mine", "mine-mine");
    await oldPass("__cr_both", "both-old");
    await oldPass("__cr_old", "old-new");
    await upload(B);
    // 업체 계좌를 떠 두게 한다(다시 할 때 떠 둔 계좌만 보고 기준을 갖췄다고 하던 곳)
    await q("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) SELECT num, '국민', '1', '가', '국민 1 가', 1, '', NOW() FROM fone_partners ORDER BY num LIMIT 1");
    fake.objects.set("cafe24/import.sql.keep", Buffer.from("x"));

    // 1) 옛 표를 갈아 끼우다 멈춘다
    await q("INSERT INTO app_cutover (id, status, requested_at, requested_by, dump_ref) VALUES (1, 'requested', NOW(), '__cr', ?)", [ref(B)]);
    fake.fail = (_m, p) => p.endsWith("/import") && fake.objects.has(`sync/staged/${LIVE}.sql.gz`);
    await expect(work()).rejects.toThrow("가져오기 요청 실패");
    fake.fail = null;
    expect(await status()).toBe("broken");
    expect((await q("SELECT 1 FROM app_partner_account_keep LIMIT 1")).length).toBe(1);
    await q(`UPDATE fone_member m JOIN \`${ORIGIN}\`.fone_member o USING (neo_id) SET m.neo_pass = o.neo_pass`); // 이미 들어온 표
    await restore();

    // 2) 지난 덤프가 버킷에 없어 기준을 못 만들면 비밀번호와 옛 표를 건드리기 전에 멈춘다
    const kept = [...fake.objects].filter(([k]) => k.includes(A));
    for (const [k] of kept) fake.objects.delete(k);
    const auth = () => q("SELECT * FROM app_member_auth ORDER BY neo_id");
    const was = await auth();
    fake.calls.length = 0;
    await reserve(B);
    await expect(work()).rejects.toThrow("견줄 기준");
    expect([await status(), (await getCutover())!.message]).toEqual(["broken", expect.stringContaining("견줄 기준")]);
    expect(fake.calls).toEqual([]);
    expect(await auth()).toEqual(was);
    for (const [k, v] of kept) fake.objects.set(k, v);

    // 3) 비밀번호를 맞추고 거의 끝까지 간 뒤 멈춰도, 「반영한 자료」는 마지막 가져오기 것 그대로다(다시 할 때 같은 기준으로 가린다)
    await q("RENAME TABLE app_cate_off TO __cr_cate_off");
    await reserve(B);
    await expect(work().finally(() => q("RENAME TABLE __cr_cate_off TO app_cate_off"))).rejects.toThrow(/app_cate_off/);
    expect([await status(), (await getSyncState())!.imported_ref]).toEqual(["broken", ref(A)]);
    expect([await opens("__cr_both", "both-mine"), await opens("__cr_old", "old-new"), await opens("__cr_mine", "mine-mine")]).toEqual([true, true, true]);
    await restore();

    // 4) 그 사이 예전 쪽에서 또 바꾼 더 새 자료로 끝까지
    await oldPass("__cr_both", "both-old-2");
    await oldPass("__cr_old", "old-new-2");
    await upload(C);
    await work(); // 멈춘 동안의 회차: 화면이 보일 가장 새 자료를 적는다
    await reserve(C);
    await work();
    expect(await status()).toBe("done");
    expect([await opens("__cr_both", "both-mine"), await opens("__cr_old", "old-new-2"), await opens("__cr_mine", "mine-mine")]).toEqual([true, true, true]);
    expect((await getSyncState())!.imported_ref).toBe(ref(C));
    expect(fake.objects.has(`keep/${C}.sql.gz`)).toBe(true);
    log.mockRestore();
  }, 180_000);
});
