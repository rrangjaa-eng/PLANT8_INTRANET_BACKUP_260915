/**
 * 가져오기 작업 한 회차(scripts/sync-job.ts runOnce·work)를 갈래마다 실제로 돌린다.
 * 예전에는 이 흐름을 코드 글자로만 확인해, 갈래 순서나 조건을 바꿔도 시험이 알아채지 못했다.
 * 버킷·Cloud SQL 은 가짜 서버(tests/fakeGcp.ts)로, DB 는 로컬 시험 DB 에 새로 만든 시험용 DB 로 돌리고 끝에 지운다.
 * 전환 본체(옛 표 통째로 바꾸기)는 tests/cutover-body.test.ts 가 본다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
import { legacyDump, startFakeGcp, type FakeGcp } from "./fakeGcp";

// 복사해 올 곳(로컬 DB)은 지금 설정의 DB, 시험은 새로 만든 DB 에서 (pool 은 처음 쓸 때 DB 이름을 읽는다)
const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_flow";
const ORIGIN = "__t_flow_src"; // 예전 인트라넷 쪽 DB(덤프를 뜨는 곳)
process.env.DB_NAME = LIVE;

import { connectionOptions, pool } from "@/lib/db";
import { afterCutoverDiff, dumpRefOf, syncDbs } from "@/lib/afterCutover";
import { isLegacyTable } from "@/lib/legacyTables";
import { HOLD_SUFFIX } from "@/lib/restoreHold";
import { ackOldInput, getCutover, getSyncState, oldInputOpen, syncHealth } from "@/lib/cutover";
import { applyAppTables } from "../scripts/dbSetup";

type Job = typeof import("../scripts/sync-job");
let job: Job;
let fake: FakeGcp;
let admin: mysql.Connection | undefined;
let up = false;
const names = syncDbs(LIVE);
const ALL = [names.live, names.base, names.stage, names.snapshot, names.oldInput, names.recv, ORIGIN, `${LIVE}${HOLD_SUFFIX}`];
const ENV = { PROJECT_ID: "p", BUCKET: "b", INSTANCE: "i", PITR_DAYS: "7", GCP_TOKEN: "t", POLL_MS: "1" };
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await pool().query(sql, p))[0] as T[];
const work = () => job.work(ENV.PROJECT_ID, ENV.BUCKET, ENV.INSTANCE, LIVE);
const ref = (stamp: string) => `sync/${stamp}.fp.txt`;
const keys = (pre: string) => [...fake.objects.keys()].filter((k) => k.startsWith(pre)).sort();

/** 예전 인트라넷 DB(ORIGIN)를 지금 모습대로 떠서 sync/<stamp> 로 올린다. fp 를 주면 지문 파일을 그 글로(틀린 지문 시험) */
async function upload(stamp: string, fp?: string) {
  fake.objects.set(`sync/${stamp}.sql.gz`, await legacyDump(ORIGIN, LIVE));
  fake.objects.set(`sync/${stamp}.fp.txt`, Buffer.from(fp ?? (await job.fingerprint(ORIGIN))));
}
const clientName = async (db: string) =>
  ((await q<{ name: string }>(`SELECT partner_name name FROM \`${db}\`.fone_client ORDER BY num LIMIT 1`))[0] ?? { name: "" }).name;
/** 운영 DB 의 모든 표 검사합(표 이름 → CHECKSUM). 「운영 DB 에 아무것도 쓰지 않았다」를 보는 데 쓴다 */
async function liveSums() {
  const [t] = await admin!.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY n", [LIVE]);
  const out: Record<string, unknown> = {};
  for (const { n } of t as { n: string }[]) out[n] = ((await admin!.query(`CHECKSUM TABLE \`${LIVE}\`.\`${n}\``))[0] as { Checksum: unknown }[])[0].Checksum;
  return out;
}
const setImported = (r: string | null) => q("UPDATE app_sync_state SET imported_ref = ? WHERE id = 1", [r]);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  Object.assign(process.env, ENV);
  fake = await startFakeGcp();
  process.env.STORAGE_BASE = fake.url;
  process.env.SQLADMIN_BASE = fake.url;
  process.env.METADATA_BASE = fake.url;
  // 주소는 작업 모듈을 불러올 때 읽으므로, 가짜 서버를 띄운 뒤에 불러온다
  job = await import("../scripts/sync-job");
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query("SET SESSION sql_mode = ''");
  for (const d of ALL) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
  // 예전 인트라넷(ORIGIN)·운영 DB(live)·지난 가져오기 기준(base)이 같은 옛 표에서 시작한다
  for (const d of [ORIGIN, names.live, names.base]) await admin.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
  const [t] = await admin.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC]);
  for (const { n } of t as { n: string }[]) {
    if (!isLegacyTable(n)) continue;
    for (const d of [ORIGIN, names.live, names.base]) {
      await admin.query(`CREATE TABLE \`${d}\`.\`${n}\` LIKE \`${SRC}\`.\`${n}\``);
      await admin.query(`INSERT INTO \`${d}\`.\`${n}\` SELECT * FROM \`${SRC}\`.\`${n}\``);
    }
  }
  await applyAppTables(() => undefined);
  await q("INSERT IGNORE INTO app_sync_state (id) VALUES (1)");
}, 120_000);
afterAll(async () => {
  if (up) for (const d of ALL) await admin!.query(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const k of [...Object.keys(ENV), "STORAGE_BASE", "SQLADMIN_BASE", "METADATA_BASE", "REQUIRE_NEW", "CLOSE_ROLLBACK", "CLOSE_FORCE"]) delete process.env[k];
  await admin?.end();
  await fake?.close();
  await pool().end();
});

const A = "20261220T010000Z";
const B = "20261221T010000Z";
const C = "20261222T010000Z";
const D = "20261223T010000Z";
const E = "20261224T010000Z";
const F = "20261224T020000Z";

describe("가져오기 한 회차 — 갈래마다 실제로", () => {
  it("버킷에 덤프가 없으면 아무것도 하지 않고, 넘어가는 날 실행(REQUIRE_NEW)이면 실패로 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(work()).resolves.toBeUndefined();
    expect((await getSyncState())?.imported_ref ?? null).toBeNull();
    process.env.REQUIRE_NEW = "1";
    try {
      await expect(work()).rejects.toThrow("REQUIRE_NEW=1");
    } finally {
      delete process.env.REQUIRE_NEW;
    }
  });

  it("이미 반영한 덤프면 바꾸지 않고 keep/ 에 한 벌 남기며 「바뀐 것 없음」을 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await upload(A);
    await setImported(ref(A));
    await work();
    expect(keys("keep/")).toEqual([`keep/${A}.fp.txt`, `keep/${A}.sql.gz`]);
    expect((await syncHealth()).checked?.detail).toMatch(/^바뀐 것 없음/);
    expect(fake.calls).toEqual([]);
  });

  it("이미 반영한 것보다 오래된 덤프로는 되돌리지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await setImported(ref(E));
    try {
      await expect(work()).rejects.toThrow("과거로 되돌리지 않고 멈춥니다");
    } finally {
      await setImported(ref(A));
    }
  });

  it("받은 덤프의 지문이 원본과 다르면 운영 DB 에 손대지 않고 멈추며 오류를 버킷에 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await clientName(LIVE);
    await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 바뀜') ORDER BY num LIMIT 1`);
    await upload(B, "틀린 지문");
    await expect(work()).rejects.toThrow("지문 불일치");
    expect(fake.objects.get("state/last-error.txt")?.toString()).toContain("지문 불일치");
    expect(await clientName(LIVE)).toBe(before);
    expect((await getSyncState())?.imported_ref).toBe(ref(A));
  });

  it("Cloud SQL 이 다른 작업 중이면 다음 회차로 미루고 반영 기록을 올리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await clientName(LIVE);
    await upload(B); // 같은 이름으로 맞는 지문을 다시 올린다
    fake.busy = true;
    try {
      await expect(work()).resolves.toBeUndefined();
    } finally {
      fake.busy = false;
    }
    expect(await clientName(LIVE)).toBe(before);
    expect((await getSyncState())?.imported_ref).toBe(ref(A));
  });

  it("새 덤프는 바뀐 줄만 운영 DB 에 옮기고, 기준을 올린 뒤에야 「반영함」으로 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const want = await clientName(ORIGIN);
    expect(await clientName(LIVE)).not.toBe(want);
    await work();
    expect(await clientName(LIVE)).toBe(want);
    expect(await clientName(names.base)).toBe(want); // 다음 회차가 견줄 기준도 이번 덤프
    const st = await getSyncState();
    expect(st?.imported_ref).toBe(ref(B));
    expect((await syncHealth()).checked?.detail).toMatch(/자료까지 반영함/);
    expect(keys("keep/")).toContain(`keep/${B}.sql.gz`);
  });

  it("전환도 마지막으로 반영한 덤프로 비교 기준을 갖춘 뒤에만 한다: 없거나 반쪽이면 다시 만들고, 못 만들면 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const x = () => ({ project: ENV.PROJECT_ID, instance: ENV.INSTANCE, bucket: ENV.BUCKET, database: LIVE, dumps: job.dumpsFrom(keys("sync/"), keys("keep/")) });
    const go = () => job.cutoverSources(x(), ref(B), ref(B));
    for (const broke of [`DROP DATABASE \`${names.base}\``, `DROP TABLE \`${names.base}\`.app_dump_ref`]) {
      await admin!.query(broke);
      fake.busy = true;
      await expect(go().finally(() => (fake.busy = false))).rejects.toThrow("다른 작업이 진행 중");
      expect(await dumpRefOf(names.base)).toBeNull();
      await go();
      expect([await dumpRefOf(names.base), await dumpRefOf(names.stage)]).toEqual([ref(B), ref(B)]);
    }
    await expect(job.cutoverSources(x(), ref(B), ref("20261201T000000Z"))).rejects.toThrow("견줄 기준");
  });

  it("견줄 기준이 없고 지난번 덤프도 버킷에 없으면 덮어쓰지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await admin!.query(`DROP DATABASE \`${names.base}\``);
    for (const k of keys("").filter((k) => k.includes(B))) fake.objects.delete(k);
    await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 또') ORDER BY num LIMIT 1`);
    await upload(C);
    const before = await clientName(LIVE);
    await expect(work()).rejects.toThrow("견줄 기준");
    expect(fake.objects.get("state/last-error.txt")?.toString()).toContain("견줄 기준");
    expect(await clientName(LIVE)).toBe(before);
    expect((await getSyncState())?.imported_ref).toBe(ref(B));
  });

  it("전환이 끝난 뒤에는 가져오지 않고, 예전 인트라넷에 들어온 입력만 화면에 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await upload(D);
    await q(
      "INSERT INTO app_cutover (id, status, finished_at, dump_ref) VALUES (1, 'done', NOW(), ?) ON DUPLICATE KEY UPDATE status = 'done', finished_at = NOW(), dump_ref = VALUES(dump_ref), closed_at = NULL",
      [ref(D)],
    );
    const before = await clientName(LIVE);
    await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 전환뒤') ORDER BY num LIMIT 1`);
    await upload(E);
    await work();
    expect(await clientName(LIVE)).toBe(before); // 운영 DB 는 그대로
    const st = await getSyncState();
    expect(st?.old_input_ref).toBe(ref(E));
    expect(oldInputOpen(st)).toBe(true);
  });

  it("견준 뒤 비교 기준이 없어지거나 표시가 없으면 같은 덤프라도 다시 만들고, 확인 상태는 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const was = (await getSyncState())!;
    const detail = async () => { const r = await afterCutoverDiff("old", null); return "diff" in r ? r.diff.map((x) => [x.table, x.added, x.changed, x.deleted]) : r.why; };
    const want = [["fone_client", 0, 1, 0]];
    expect(await detail()).toEqual(want);
    for (const n of [names.stage, names.oldInput])
      for (const how of [`DROP DATABASE \`${n}\``, `DROP TABLE \`${n}\`.app_dump_ref`]) {
        await admin!.query(how);
        expect(await detail()).toContain("다시 준비");
        // 바쁘면 앞의 것을 건드리지 않고 받던 DB 도 남기지 않는다. 온전하지 않은 채로는 보이지 않는다
        fake.busy = true;
        await work().finally(() => (fake.busy = false));
        expect(await detail()).toContain("다시 준비");
        expect(await q("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [names.recv])).toEqual([]);
        await work();
        expect(await detail()).toEqual(want);
        expect(await getSyncState()).toMatchObject({ old_input_ref: was.old_input_ref, old_input_sig: was.old_input_sig, old_input_ack_at: null });
      }
    expect(await dumpRefOf(names.stage)).toBe(ref(D));
    // 이미 온전하면 다시 받지 않는다
    fake.calls.length = 0;
    await work();
    expect(fake.calls).toEqual([]);
  });

  it("지문 없는 옛 경고: 원본이 있으면 지문을 채워 이미 확인한 것을 열지 않고, 원본이 없어도 확인할 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const sig = (await getSyncState())!.old_input_sig;
    await q("UPDATE app_sync_state SET old_input_sig = NULL");
    expect(await ackOldInput(ref(E), "시험")).toBe(true);
    await work();
    expect((await getSyncState())!.old_input_sig).toBe(sig);
    expect(oldInputOpen(await getSyncState())).toBe(false);
    await q("UPDATE app_sync_state SET old_input_ack_at = NULL, old_input_ack_note = NULL");
  });

  it("다시 알림은 새 덤프가 같은 내용이어도, Cloud SQL 이 바빠도 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = "2026-12-01 09:05:00", told = async () => (await getSyncState())!.old_input_told_at;
    const { nowKst } = await import("@/lib/db");
    const nine = nowKst().slice(11, 13) >= "09"; // 오전 9시 전에 돌리면 알리지 않는 것이 맞다
    await upload("20261224T013000Z"); // 내용이 같은 새 덤프
    for (const busy of [true, false]) {
      await q("UPDATE app_sync_state SET old_input_told_at = ?", [old]);
      fake.busy = busy;
      await work().finally(() => (fake.busy = false));
      expect((await told()) !== old).toBe(nine);
    }
    expect((await getSyncState())!).toMatchObject({ old_input_ref: ref(E), old_watched_ref: ref("20261224T013000Z") });
  });

  describe("한 달 뒤 정리(CLOSE_ROLLBACK)", () => {
    const close = async () => {
      process.env.CLOSE_ROLLBACK = "1";
      try {
        return await work();
      } finally {
        delete process.env.CLOSE_ROLLBACK;
      }
    };
    it("30일이 안 됐거나 확인하지 않은 경고가 있으면 멈추고, 확인한 뒤에는 사본·지문·버킷 덤프를 지운다", async (ctx) => {
      if (!up) return ctx.skip();
      await expect(close()).rejects.toThrow("30일이 지난 뒤");
      await q("UPDATE app_cutover SET finished_at = NOW() - INTERVAL 31 DAY WHERE id = 1");
      await expect(close()).rejects.toThrow("확인하지 않았습니다");
      // 확인한 뒤 같은 건을 또 고친 자료가 아직 견주지 않은 채 올라와 있으면, 정리가 먼저 살펴보고(건수는 같아도) 다시 멈춘다
      expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe(true);
      await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 또 고침') ORDER BY num LIMIT 1`);
      await upload(F);
      const note = (await getSyncState())!.old_input_note;
      fake.busy = true;
      await expect(close()).rejects.toThrow("아직 살펴보지 못해").finally(() => (fake.busy = false));
      await expect(close()).rejects.toThrow("확인하지 않았습니다");
      expect((await getSyncState())!.old_input_note).toBe(note);
      await q("INSERT INTO app_cutover_pass (neo_id, pass_sha) VALUES ('__flow', SHA2('x', 256))");
      expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe(true);
      // 살펴본 뒤 지우기 전에 올라온 것(지문 없이 덤프만 올라온 것 포함)이 있으면 지우지 않는다
      fake.objects.set("sync/20261224T030000Z.sql.gz", Buffer.from("x"));
      await expect(close()).rejects.toThrow("더 들어와");
      expect(keys("sync/")).toContain(`sync/${F}.sql.gz`);
      fake.objects.delete("sync/20261224T030000Z.sql.gz");
      await close();
      const [dbs] = await admin!.query("SELECT SCHEMA_NAME n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?)", [[names.snapshot, names.stage, names.oldInput, names.base]]);
      expect(dbs).toEqual([]);
      expect(await q("SELECT neo_id FROM app_cutover_pass")).toEqual([]);
      expect(keys("sync/")).toEqual([]);
      expect(keys("keep/")).toEqual([]);
      expect((await getCutover())?.closed_at).toBeTruthy();
      // 정리를 마친 뒤 회차는 아무것도 하지 않는다
      await upload(E);
      await expect(work()).resolves.toBeUndefined();
    });
  });

  describe("한 번에 한 회차(runOnce)", () => {
    it("앞 회차가 도는 중이면 15분 회차는 건너뛰고, 사람이 돌린 정리 회차는 실패로 끝난다", async (ctx) => {
      if (!up) return ctx.skip();
      const other = await mysql.createConnection(connectionOptions({ database: undefined }));
      try {
        await other.query("SELECT GET_LOCK('plant8_intranet_sync', 0)");
        await expect(job.runOnce()).resolves.toBeUndefined();
        process.env.CLOSE_ROLLBACK = "1";
        await expect(job.runOnce()).rejects.toThrow("아직 진행 중");
      } finally {
        delete process.env.CLOSE_ROLLBACK;
        await other.end();
      }
    });
    it("DB 를 되살리는 중이면 운영 DB 에 아무것도 하지 않는다", async (ctx) => {
      if (!up) return ctx.skip();
      // 새 덤프가 올라와 있어도(막지 않으면 가져올 것) 운영 DB 의 모든 표가 그대로여야 한다(업체 계좌 나눔 포함)
      await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 되살리는중') ORDER BY num LIMIT 1`);
      await upload("20261225T010000Z");
      await admin!.query(`CREATE DATABASE \`${LIVE}${HOLD_SUFFIX}\``);
      const before = await liveSums();
      const calls = fake.calls.length;
      const objs = keys("");
      try {
        await expect(job.runOnce()).resolves.toBeUndefined();
        process.env.CLOSE_ROLLBACK = "1"; // 사람이 돌린 회차는 한 것으로 오해하지 않게 실패로 끝난다
        await expect(job.runOnce()).rejects.toThrow("되살리는 중");
      } finally {
        delete process.env.CLOSE_ROLLBACK;
        await admin!.query(`DROP DATABASE \`${LIVE}${HOLD_SUFFIX}\``);
      }
      expect(fake.calls.length).toBe(calls);
      expect(keys("")).toEqual(objs);
      expect(await liveSums()).toEqual(before);
    });
  });
});
