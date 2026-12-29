/**
 * 가져오기 작업 한 회차(scripts/sync-job.ts runOnce·work)를 갈래마다 실제로 돌린다.
 * 예전에는 이 흐름을 코드 글자로만 확인해, 갈래 순서나 조건을 바꿔도 시험이 알아채지 못했다.
 * 버킷·Cloud SQL 은 가짜 서버(tests/fakeGcp.ts)로, DB 는 로컬 시험 DB 에 새로 만든 시험용 DB 로 돌리고 끝에 지운다.
 * 전환 본체(옛 표 통째로 바꾸기)는 tests/cutover-body.test.ts 가 본다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
import { legacyDump, startFakeGcp, type FakeGcp } from "./fakeGcp";

// 복사해 올 곳(로컬 DB)은 지금 설정의 DB, 시험은 새로 만든 DB 에서 (pool 은 처음 쓸 때 DB 이름을 읽는다)
const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_flow";
const ORIGIN = "__t_flow_src"; // 예전 인트라넷 쪽 DB(덤프를 뜨는 곳)
process.env.DB_NAME = LIVE;

import { connectionOptions, pool } from "@/lib/db";
import { afterCutoverDiff, copyDbs, dumpRefOf, moveTemp, oldApart, syncDbs } from "@/lib/afterCutover";
import { SYNC_NEXT } from "@/lib/siteNotesText";
import { isLegacyTable } from "@/lib/legacyTables";
import { HOLD_SUFFIX, RESTORE_HOLD_MSG } from "@/lib/restoreHold";
import { ackOldInput, cancelCutover, getCutover, getSyncState, oldInputOpen, oldInputWatch, requestCutover, syncHealth } from "@/lib/cutover";
import { applyAppTables } from "../scripts/dbSetup";

type Job = typeof import("../scripts/sync-job");
let job: Job;
let fake: FakeGcp;
let admin: mysql.Connection | undefined;
let up = false;
const names = syncDbs(LIVE);
const ALL = [names.live, ...copyDbs(names.live), ORIGIN, `${LIVE}${HOLD_SUFFIX}`];
const ENV = { PROJECT_ID: "p", BUCKET: "b", INSTANCE: "i", PITR_DAYS: "7", GCP_TOKEN: "t", POLL_MS: "1", POLL_LIMIT_MS: "300" };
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
const E2 = "20261224T020000Z";
const E3 = "20261224T030000Z";
const F = "20261224T034500Z";
const E4 = "20261224T040000Z";
const E5 = "20261224T050000Z";
const watched = async () => oldInputWatch(await getSyncState(), await syncHealth());
/** 정리 회차가 적은 결과(버킷). stop-sync.sh 가 CLOSE_RUN 으로 이번 것인지 가린다 */
const result = () => String(fake.objects.get(job.CLOSE_RESULT) ?? "");
const close = async () => {
  process.env.CLOSE_ROLLBACK = "1";
  process.env.CLOSE_RUN = "run-1";
  try {
    return await work();
  } finally {
    delete process.env.CLOSE_ROLLBACK;
    delete process.env.CLOSE_RUN;
  }
};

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

  it("배포하는 사이 옛 작업이 「-」로 남긴 가져오기 기록은 다음 회차가 자동 작업 아이디로 맞춘다. 다른 기록은 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    const ids = [];
    for (const name of ["예전 인트라넷", "사람"])
      ids.push((await pool().query("INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, title) VALUES (NOW(), '-', ?, 'project', '수정', '시험')", [name]).then(([r]) => (r as { insertId: number }).insertId)));
    await work();
    expect((await q<{ a: string }>("SELECT actor_id a FROM app_audit_log WHERE id IN (?) ORDER BY id", [ids])).map((x) => x.a)).toEqual(["system", "-"]);
    await q("DELETE FROM app_audit_log WHERE id IN (?)", [ids]);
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
    fake.flaky = 2; // 끝났는지 물은 답이 두 번 끊겨도 실패로 보지 않고 다시 묻는다
    fake.silent = 1; // 답이 아예 오지 않으면 정한 시간에 끊고 다시 묻는다
    await work();
    expect([fake.flaky, fake.silent]).toEqual([0, 0]);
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
    expect((await watched()).compare).toBe("done");
  });

  it("확인한 뒤 같은 건을 다시 고친 입력은 건수 한 줄이 같아도 다시 경고가 된다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = (await getSyncState())!;
    expect(await ackOldInput(a.old_input_ref!, "시험")).toBe("ok");
    await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 다시') ORDER BY num LIMIT 1`);
    await upload(E2);
    await work();
    const b = (await getSyncState())!;
    expect(b.old_input_note).toBe(a.old_input_note);
    expect(b.old_input_ref).toBe(ref(E2));
    expect(oldInputOpen(b)).toBe(true);
  });

  it("지문이 생기기 전에 적은 경고는 새 덤프가 없어도 다음 회차가 지문을 채워 확인할 수 있게 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = (await getSyncState())!;
    await q("UPDATE app_sync_state SET old_input_sig = NULL WHERE id = 1");
    const calls = fake.calls.length;
    await work();
    expect(fake.calls.length).toBe(calls); // 다시 받지 않고 받아 둔 자료로
    expect(await getSyncState()).toMatchObject({ old_input_sig: a.old_input_sig, old_input_ref: a.old_input_ref, old_watched_ref: a.old_watched_ref });
  });

  it("새 덤프를 견주지 못했으면(미룸·실패·버킷에서 지워짐) 비교를 마친 것으로 치지 않고 정리도 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = (await getSyncState())!;
    await q("UPDATE app_cutover SET finished_at = NOW() - INTERVAL 31 DAY WHERE id = 1");
    await upload(E3);
    fake.busy = true;
    try {
      await work();
      expect((await watched()).compare).toBe("pending");
      // 정리는 스스로 마지막 비교를 해 보고, 못 하면 아무것도 지우지 않고 멈춘다(시작 표시도 없다)
      await expect(close()).rejects.toThrow("아직 비교하지 않아");
    } finally {
      fake.busy = false;
    }
    expect(fake.objects.has(job.CLOSE_MARK)).toBe(false);
    // 화면의 상세 자료는 마지막으로 비교를 마친 덤프 그대로다
    expect(await dumpRefOf(names.oldInput)).toBe(ref(E2));
    expect(await afterCutoverDiff("old", null)).toHaveProperty("diff");
    // 반쯤 올라온(지문이 다른) 덤프도 견주지 않고, 있던 상세 자료를 바꾸지 않는다
    await upload(E3, "틀린 지문");
    await expect(work()).rejects.toThrow("지문 불일치");
    expect(await dumpRefOf(names.oldInput)).toBe(ref(E2));
    expect(await admin!.query("SHOW DATABASES LIKE ?", [names.recv]).then(([r]) => r)).toEqual([]);
    expect(await getSyncState()).toMatchObject({ old_watched_ref: ref(E2), old_input_sig: a.old_input_sig });
    // 견주기 전에 버킷이 지웠다: 「입력 없음」으로 돌아가지 않고 실패로 드러난다
    for (const k of keys(`sync/${E3}`)) fake.objects.delete(k);
    const err = await work().catch((e: unknown) => e);
    expect(String(err)).toContain("버킷에 없어");
    await job.noteRunFail(err);
    expect((await watched()).compare).toBe("failed");
    await expect(close()).rejects.toThrow("비교가 실패한 채라");
    // 다시 오면 비교를 마친다. 바뀐 것이 없는 덤프라 지문은 그대로
    await upload(E3);
    await work();
    expect((await watched()).compare).toBe("done");
    expect(await getSyncState()).toMatchObject({ old_watched_ref: ref(E3), old_input_sig: a.old_input_sig });
    await q("UPDATE app_cutover SET finished_at = NOW() WHERE id = 1");
  });

  it("운영 DB 만 되살려 비교 결과가 옛것이 되면 상세 자료를 섞어 보이지 않고, 다음 회차가 받아 둔 자료로 다시 견준다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = (await getSyncState())!;
    await q("UPDATE app_sync_state SET pending_ref = ?, old_watched_ref = ?, old_input_ref = NULL, old_input_note = NULL, old_input_sig = NULL WHERE id = 1", [ref(E), ref(E)]);
    expect(await afterCutoverDiff("old", null)).toEqual({ why: oldApart(SYNC_NEXT) });
    const kept = keys(`sync/${E3}`).map((k) => [k, fake.objects.get(k)!] as const);
    for (const [k] of kept) fake.objects.delete(k); // 버킷에서 지워졌어도
    const calls = fake.calls.length;
    await work();
    expect(fake.calls.length).toBe(calls);
    expect(await getSyncState()).toMatchObject({ old_watched_ref: ref(E3), old_input_sig: a.old_input_sig, old_input_note: a.old_input_note });
    expect(await afterCutoverDiff("old", null)).toHaveProperty("diff");
    for (const [k, v] of kept) fake.objects.set(k, v);
  });

  it("감시가 버킷 보관 날수(이틀) 넘게 멎었고 새 덤프가 없으면 「입력 없음」이라 하지 않고 아직 비교 안 함으로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = (await getSyncState())!;
    await q("UPDATE app_sync_state SET checked_at = ? WHERE id = 1", [new Date(Date.now() + 9 * 3600_000 - 3 * 86_400_000).toISOString().slice(0, 19).replace("T", " ")]);
    await expect(work()).rejects.toThrow("버킷에 없어");
    expect((await watched()).compare).toBe("pending");
    expect((await getSyncState())!.pending_ref! > a.pending_ref!).toBe(true);
    // 뒤 시험을 위해 되돌린다
    await q("UPDATE app_sync_state SET pending_ref = ? WHERE id = 1", [a.pending_ref]);
    await work();
    expect((await watched()).compare).toBe("done");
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
    expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe("ok");
    await work();
    expect((await getSyncState())!.old_input_sig).toBe(sig);
    expect(oldInputOpen(await getSyncState())).toBe(false);
    await q("UPDATE app_sync_state SET old_input_ack_at = NULL, old_input_ack_note = NULL");
  });

  it("다시 알림은 새 덤프가 같은 내용이어도, Cloud SQL 이 바빠도 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = "2026-12-01 09:05:00", told = async () => (await getSyncState())!.old_input_told_at;
    const { nowKst } = await import("@/lib/db");
    const was = (await getSyncState())!.old_input_ref;
    const nine = nowKst().slice(11, 13) >= "09"; // 오전 9시 전에 돌리면 알리지 않는 것이 맞다
    await upload("20261224T033000Z"); // 내용이 같은 새 덤프
    for (const busy of [true, false]) {
      await q("UPDATE app_sync_state SET old_input_told_at = ?", [old]);
      fake.busy = busy;
      await work().finally(() => (fake.busy = false));
      expect((await told()) !== old).toBe(nine);
    }
    expect((await getSyncState())!).toMatchObject({ old_input_ref: was, old_watched_ref: ref("20261224T033000Z") });
  });

  describe("한 달 뒤 정리(CLOSE_ROLLBACK)", () => {
    it("30일이 안 됐거나 확인하지 않은 경고가 있으면 멈추고, 확인한 뒤에는 사본·지문·버킷 덤프를 지운다", async (ctx) => {
      if (!up) return ctx.skip();
      await expect(close()).rejects.toThrow("30일이 지난 뒤");
      await q("UPDATE app_cutover SET finished_at = NOW() - INTERVAL 31 DAY WHERE id = 1");
      await expect(close()).rejects.toThrow("확인하지 않았습니다");
      // 멈춘 정리는 비교 실패로 적지 않는다(적으면 확인한 뒤 다시 돌린 정리도 막힌다)
      process.env.CLOSE_ROLLBACK = "1";
      try {
        await job.noteRunFail(new Error("정리 멈춤"));
      } finally {
        delete process.env.CLOSE_ROLLBACK;
      }
      expect((await watched()).compare).toBe("done");
      // 확인한 뒤 같은 건을 또 고친 자료가 아직 견주지 않은 채 올라와 있으면, 정리가 먼저 살펴보고(건수는 같아도) 다시 멈춘다
      expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe("ok");
      await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 또 고침') ORDER BY num LIMIT 1`);
      await upload(F);
      const note = (await getSyncState())!.old_input_note;
      fake.busy = true;
      await expect(close()).rejects.toThrow("아직 비교하지 않아").finally(() => (fake.busy = false));
      await expect(close()).rejects.toThrow("확인하지 않았습니다");
      expect((await getSyncState())!.old_input_note).toBe(note);
      await q("INSERT INTO app_cutover_pass (neo_id, pass_sha) VALUES ('__flow', SHA2('x', 256))");
      expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe("ok");
      // 마지막 회차 뒤에 온 덤프는 정리가 스스로 견주고, 새 입력이면 확인을 받으러 멈춘다
      await q(`UPDATE \`${ORIGIN}\`.fone_client SET partner_name = CONCAT(partner_name, ' 끝에') ORDER BY num LIMIT 1`);
      await upload(E4);
      await expect(close()).rejects.toThrow("확인하지 않았습니다");
      expect((await getSyncState())?.old_watched_ref).toBe(ref(E4));
      expect(await ackOldInput((await getSyncState())!.old_input_ref!, "시험")).toBe("ok");
      // 지문 파일이 아직 안 온 덤프: 올라오는 중이라 멈춘다
      fake.objects.set(`sync/${E5}.sql.gz`, Buffer.from("x"));
      await expect(close()).rejects.toThrow("올라오는 중");
      fake.objects.delete(`sync/${E5}.sql.gz`);
      expect(fake.objects.has(job.CLOSE_MARK)).toBe(false); // 여기까지는 아무것도 지우지 않았다
      expect(result()).toMatch(/^run-1 refused .*올라오는 중/); // 스크립트가 까닭과 상태를 여기서 읽는다
      // 표를 옮기다 끊겨 남은 임시 DB 와 옛 버전이 쓰던 DB(예전 비밀번호가 들어 있다)도 함께 지워야 한다
      for (const d of [moveTemp(names.oldInput), `${names.live}_old_input_new`]) await admin!.query(`CREATE DATABASE IF NOT EXISTS \`${d}\``);
      expect(keys("keep/").length).toBeGreaterThan(0);
      // 지우는 도중에 새 파일이 오면 그 파일은 두고 「도중에 멈춤」으로 끝나며 시작 표시가 남는다
      const del = fake.objects.delete.bind(fake.objects);
      fake.objects.delete = (k) => (fake.objects.set(`sync/${E5}.sql.gz`, Buffer.from("x")), del(k));
      try {
        await expect(close()).rejects.toThrow("한 달 뒤 정리를 하다 멈췄습니다");
      } finally {
        fake.objects.delete = del;
      }
      expect(fake.objects.has(job.CLOSE_MARK)).toBe(true);
      expect(keys("sync/")).toEqual([`sync/${E5}.sql.gz`]);
      expect((await getCutover())?.closed_at).toBeNull();
      // 그 상태에서 도는 감시 회차는 지워진 자료와 견주지 않는다
      const calls = fake.calls.length;
      await work();
      expect(fake.calls.length).toBe(calls);
      expect((await syncHealth()).checked?.detail).toContain("도중에 멈춰");
      expect(result()).toMatch(/^run-1 half /);
      // 사흘 뒤에 다시 돌린다. 그동안 감시가 멎은 것은 정리가 스스로 끈 것이라 「놓친 자료」로 보지 않는다
      await q("UPDATE app_sync_state SET checked_at = NOW() - INTERVAL 3 DAY WHERE id = 1");
      // 다시 돌리면 마저 지운다
      fake.objects.delete(`sync/${E5}.sql.gz`);
      await close();
      expect(fake.objects.has(job.CLOSE_MARK)).toBe(false);
      const [dbs] = await admin!.query("SELECT SCHEMA_NAME n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?)", [copyDbs(names.live)]);
      expect(dbs).toEqual([]);
      expect(await q("SELECT neo_id FROM app_cutover_pass")).toEqual([]);
      expect(keys("sync/")).toEqual([]);
      expect(keys("keep/")).toEqual([]);
      expect((await getCutover())?.closed_at).toBeTruthy();
      expect(result()).toBe("run-1 done");
      // 다 지운 뒤 다시 돌려도(받는 곳 지우기 등 뒷일이 남음) 끝남이다. 30일 전에 사람이 확인하고 정리한 것이어도
      await q("UPDATE app_cutover SET finished_at = NOW() - INTERVAL 3 DAY WHERE id = 1");
      await close();
      expect(result()).toBe("run-1 done");
      // 시작 표시는 지워졌는데 그 응답만 끊김: 끝난 정리다. 표시가 정말 남았으면 실패로 끝내되 「끝남」을 덮지 않는다
      const markDel = (m: string, p: string) => m === "DELETE" && decodeURIComponent(p).endsWith(job.CLOSE_MARK);
      fake.fail = (m, p) => markDel(m, p) && fake.objects.delete(job.CLOSE_MARK);
      await close().finally(() => (fake.fail = null));
      expect([fake.objects.has(job.CLOSE_MARK), result()]).toEqual([false, "run-1 done"]);
      fake.fail = markDel;
      await expect(close().finally(() => (fake.fail = null))).rejects.toThrow("지우기 실패");
      expect([fake.objects.has(job.CLOSE_MARK), result()]).toEqual([true, "run-1 done"]);
      await close();
      // 다 지운 뒤 다시 돌린 정리가 시작도 못 하고 실패해도 「지우기 전 거절」로 적지 않는다(스크립트가 통로를 다시 연다)
      fake.fail = (m, p) => m === "GET" && p.endsWith("/o");
      await expect(close().finally(() => (fake.fail = null))).rejects.toThrow("버킷 목록 실패");
      expect(result()).toMatch(/^run-1 half /);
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
    it("회차가 끝나면 잠금을 스스로 풀어 바로 이어 돌린 회차가 건너뛰지 않는다", async (ctx) => {
      if (!up) return ctx.skip();
      // DB 가 끊긴 연결을 늦게 알아채는 것처럼, 회차가 연결을 닫아도 닫히지 않게 한다
      const open: mysql.Connection[] = [];
      const real = mysql.createConnection.bind(mysql) as (o: mysql.ConnectionOptions) => Promise<mysql.Connection>;
      const spy = vi.spyOn(mysql, "createConnection").mockImplementation((async (o: mysql.ConnectionOptions) => {
        const c = await real(o);
        open.push(c);
        return new Proxy(c, { get: (t, k) => (k === "end" ? async () => {} : typeof t[k as keyof typeof t] === "function" ? (t[k as keyof typeof t] as (...a: unknown[]) => unknown).bind(t) : t[k as keyof typeof t]) });
      }) as never);
      try {
        await admin!.query(`CREATE DATABASE \`${LIVE}${HOLD_SUFFIX}\``); // 되살리는 중: 자료를 건드리지 않고 끝나는 회차
        await job.runOnce();
        expect(open.length).toBeGreaterThan(0);
        const [r] = await admin!.query("SELECT IS_FREE_LOCK('plant8_intranet_sync') free");
        expect(Number((r as { free: number }[])[0].free)).toBe(1);
      } finally {
        spy.mockRestore();
        await admin!.query(`DROP DATABASE IF EXISTS \`${LIVE}${HOLD_SUFFIX}\``);
        for (const c of open) await c.end().catch(() => {});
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
        // 사람이 돌린 회차는 「한 것」으로 오해하지 않게 실패로 끝나고, 되살리는 DB 에 실패 기록도 적지 않는다
        for (const k of ["FULL_REPLACE", "REQUIRE_NEW", "CLOSE_ROLLBACK"]) {
          process.env[k] = "1";
          try {
            const e = await job.runOnce().catch((x: unknown) => x);
            expect(String(e)).toContain("되살리는 중이라 실행하지 않았습니다");
            await job.noteRunFail(e);
          } finally {
            delete process.env[k];
          }
        }
        // 예약·예약 취소·확인함도 저장하지 않는다
        await expect(ackOldInput("a", "시험")).rejects.toThrow(RESTORE_HOLD_MSG);
        await expect(cancelCutover("")).rejects.toThrow(RESTORE_HOLD_MSG);
        await expect(requestCutover({ neo_id: "__t" }, ref(D), "")).rejects.toThrow(RESTORE_HOLD_MSG);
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
