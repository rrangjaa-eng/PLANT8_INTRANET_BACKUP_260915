/**
 * 전환 30일 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 정리 모드)와 「전환 뒤 예전 인트라넷 입력」 확인.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { fakeLock, fakeLockCurl } from "./opsFakes";
import { exec, nowKst, one, pool } from "@/lib/db";
import { ackOldInput, cancelCutover, cutoverSeen, getCutover, getSyncState, nextOldInput, noteOldInput, noteSyncCheck, oldInputOpen, oldInputWatch, remindOldInput, requestCutover, type SyncState } from "@/lib/cutover";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

const F1 = "1".repeat(64);
const F2 = "2".repeat(64);

describe("확인하지 않은 경고", () => {
  type St = Pick<SyncState, "old_watched_ref" | "old_input_ref" | "old_input_note" | "old_input_sig" | "old_input_told_at" | "old_input_ack_note" | "old_input_ack_at" | "old_input_ack_by">;
  const none: St = { old_watched_ref: null, old_input_ref: null, old_input_note: null, old_input_sig: null, old_input_told_at: null, old_input_ack_note: null, old_input_ack_at: null, old_input_ack_by: null };
  const open: St = { ...none, old_watched_ref: "r1", old_input_ref: "r1", old_input_note: "n", old_input_sig: "A", old_input_told_at: "2026-12-28 03:00:00" };
  const acked: St = { ...open, old_input_ack_note: "n", old_input_ack_at: "t", old_input_ack_by: "b" };
  const step = (st: St, watched: string, sig: string | null) => {
    const r = nextOldInput(st, watched, sig ? { note: "n", sig } : null);
    return { st: { ...st, ...r.set } as St, alert: r.alert };
  };
  it("지난 상태와 이번에 본 것의 모든 경우", () => {
    const go = (st: St, w: string, sig: string | null) => { const r = step(st, w, sig); return [r.st.old_input_ref, oldInputOpen(r.st), r.alert]; };
    // [지난 상태, 견준 덤프, 내용, 경고의 덤프, 확인 안 함, 알림]
    const cases: [string, St, string, string | null, string | null, boolean, boolean][] = [
      ["없음→없음", none, "r2", null, null, false, false], ["없음→입력", none, "r2", "A", "r2", true, true],
      ["안 봄→없음", open, "r2", null, null, false, false], ["안 봄→같은 덤프", open, "r1", "A", "r1", true, false],
      ["안 봄→같은 내용", open, "r2", "A", "r1", true, false], ["안 봄→다른 내용", open, "r2", "B", "r2", true, true],
      ["확인→없음", acked, "r2", null, null, false, false], ["확인→같은 덤프", acked, "r1", "A", "r1", false, false],
      ["확인→같은 내용", acked, "r2", "A", "r1", false, false], ["확인→다른 내용(건수는 같음)", acked, "r2", "B", "r2", true, true],
      ["지문 없는 확인→같은 덤프", { ...acked, old_input_sig: null }, "r1", "A", "r1", false, false],
      ["지문 없는 확인→새 덤프", { ...acked, old_input_sig: null }, "r2", "A", "r2", true, true],
    ];
    for (const [name, st, w, sig, ...want] of cases) expect([name, ...go(st, w, sig)]).toEqual([name, ...want]);
  });
  it("확인한 A 가 B 를 거치거나 없어졌다가 다시 A 가 되면 새 경고다", () => {
    for (const mid of ["B", null]) {
      const back = step(step(acked, "r2", mid).st, "r3", "A");
      expect([oldInputOpen(back.st), back.alert, back.st.old_input_ref]).toEqual([true, true, "r3"]);
    }
  });
  it("지문이 생기기 전의 경고: 확인은 그대로 이어지고, 옛 버전이 내용만 바꿔 적었으면 확인 안 함", () => {
    expect(oldInputOpen(null)).toBe(false);
    expect(oldInputOpen({ ...acked } satisfies St)).toBe(false);
    expect(oldInputOpen({ ...acked, old_input_note: "n2" })).toBe(true);
  });
  it("확인하지 않은 경고는 한국 시간 오전 9시부터 하루 한 번 다시 알린다. 9시 회차가 늦거나 빠져도 그날 알린다", () => {
    const say = (st: St, at: string) => remindOldInput(st as SyncState, new Date(`${at}+09:00`)) !== null;
    expect([
      say(open, "2026-12-28T09:05:00"), say(open, "2026-12-29T08:50:00"), say(open, "2026-12-29T09:05:00"), say(open, "2026-12-29T13:40:00"),
      say({ ...open, old_input_told_at: "2026-12-29 09:05:10" }, "2026-12-29T09:20:00"), say({ ...open, old_input_told_at: null }, "2026-12-28T10:00:00"), say(acked, "2026-12-29T09:05:00"), say(none, "2026-12-29T09:05:00"),
    ]).toEqual([false, false, true, true, false, true, false, false]);
  });
});

describe("전환 뒤 예전 인트라넷 비교가 어떤가(화면과 정리가 같은 판단)", () => {
  const log = (id: number, run_at: string) => ({ id, run_at, kind: "", tbl: "", pk: "", detail: "" });
  const st = { pending_ref: null as string | null, old_watched_ref: null as string | null, old_input_ref: null, old_input_note: null, old_input_ack_at: null, old_input_ack_note: null };
  const ok = { checked: log(2, "2026-12-28 10:20:00"), failed: null };
  it("비교를 마쳤을 때만 done: 새 자료를 아직 안 봤거나 한 번도 마친 적 없으면 pending, 마지막 회차가 실패면 failed", () => {
    expect(oldInputWatch(st, ok).compare).toBe("done");
    expect(oldInputWatch({ ...st, pending_ref: "b", old_watched_ref: "b" }, ok).compare).toBe("done");
    expect(oldInputWatch({ ...st, pending_ref: "b", old_watched_ref: "a" }, ok).compare).toBe("pending");
    expect(oldInputWatch(st, { checked: null, failed: null }).compare).toBe("pending");
    expect(oldInputWatch(null, ok).compare).toBe("pending");
    expect(oldInputWatch(st, { ...ok, failed: log(3, "2026-12-28 10:35:00") }).compare).toBe("failed");
    expect(oldInputWatch(st, { ...ok, failed: log(1, "2026-12-28 10:05:00") }).compare).toBe("done");
    // 같은 초에 적혔으면 나중에 적은 줄이 마지막이다
    expect(oldInputWatch(st, { ...ok, failed: log(3, ok.checked.run_at) }).compare).toBe("failed");
    expect(oldInputWatch(st, { ...ok, failed: log(1, ok.checked.run_at) }).compare).toBe("done");
  });
});

/** 한 줄짜리 상태 표를 떠 두었다가 되돌린다 */
async function keepRow(table: string) {
  const saved = await one<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = 1`);
  return async () => {
    await exec(`DELETE FROM ${table} WHERE id = 1`);
    if (saved) await exec(`INSERT INTO ${table} SET ?`, [saved as never]);
  };
}
const fail = async () => {
  throw new Error("기록 실패");
};

describe("확인함·예약·취소 저장", () => {
  let up = false;
  const back: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    back.push(await keepRow("app_sync_state"), await keepRow("app_cutover"));
    // 「확인함」은 마지막 회차가 비교를 마쳤을 때만 적힌다
    await noteSyncCheck("__t_close");
    back.push(async () => void (await exec("DELETE FROM app_sync_log WHERE kind = '확인' AND detail = '__t_close'")));
  });
  afterAll(async () => {
    for (const f of back) await f();
  });
  const A = "sync/a.fp.txt";
  const B = "sync/b.fp.txt";
  /** 덤프 ref 에서 처음 본, 내용 지문이 sig 인 경고를 확인 안 한 채로 둔다 */
  const put = (ref: string, sig: string | null) =>
    exec(
      `INSERT INTO app_sync_state (id, checked_at, old_input_ref, old_input_note, old_input_sig) VALUES (1, '2026-12-23 10:00:00', ?, '페이먼트 수정 2', ?)
       ON DUPLICATE KEY UPDATE pending_ref = NULL, old_watched_ref = NULL, old_input_ref = VALUES(old_input_ref), old_input_note = VALUES(old_input_note), old_input_sig = VALUES(old_input_sig), old_input_ack_note = NULL, old_input_ack_at = NULL, old_input_ack_by = NULL`,
      [ref, sig],
    );

  it("화면이 보인 경고가 지금과 같을 때만 적고, 다르면(건수가 같은 새 입력) 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(B, F2);
    expect(await ackOldInput(A, "시험")).toBe("changed");
    expect(oldInputOpen(await getSyncState())).toBe(true);
    const notes: string[] = [];
    expect(await ackOldInput(B, "시험", async (_, note) => notes.push(note))).toBe("ok");
    const st = await getSyncState();
    expect(oldInputOpen(st)).toBe(false);
    expect(st?.old_input_ack_by).toBe("시험");
    // 두 번째로 누른 사람은 적지 않는다(처음 확인한 사람·시각과 기록 한 건을 둔다)
    expect(await ackOldInput(B, "둘째", async (_, note) => notes.push(note))).toBe("already");
    expect(await getSyncState()).toMatchObject({ old_input_ack_by: "시험", old_input_ack_at: st?.old_input_ack_at });
    expect(notes).toEqual(["페이먼트 수정 2"]);
  });
  it("누르고 잠금을 기다리는 사이 새 입력이 적히면 확인함으로 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(A, F1);
    const job = await pool().getConnection(); // 가져오기 회차
    try {
      await job.beginTransaction();
      await job.query("SELECT id FROM app_sync_state WHERE id = 1 FOR UPDATE");
      const ack = ackOldInput(A, "시험");
      await new Promise((ok) => setTimeout(ok, 400));
      await job.query("UPDATE app_sync_state SET old_input_ref = ?, old_input_sig = ? WHERE id = 1", [B, F2]);
      await job.commit();
      expect(await ack).toBe("changed");
    } finally {
      await job.rollback();
      job.release();
    }
    expect(await getSyncState()).toMatchObject({ old_input_ref: B, old_input_sig: F2, old_input_ack_at: null, old_input_ack_by: null });
  });
  it("전환 저장(cutover.ts)의 트랜잭션은 잠금이 맨 앞이다: 앞선 읽기가 보는 시점을 굳히지 않게", () => {
    const code = read("src/lib/cutover.ts");
    const heads = [...code.matchAll(/\btx\(async \(c\) => \{\s*(?:\/\/[^\n]*\n\s*)*([^\n]+)/g)].map((m) => m[1]);
    expect(heads.length).toBe(3); // 취소·확인함·견준 결과 적기
    expect(code).toMatch(/return tx\(\(c\) => requestOn\(c, /);
    expect(code).toMatch(/async function requestOn\([^\n]*\{\n\s*const cur = \(await holdCutover\(c\)\)!;/);
    for (const h of heads) expect(h).toMatch(/holdCutover\(c\)|FOR UPDATE/);
  });
  it("비교를 마치지 못한 동안은 확인할 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(A, F1);
    await exec("UPDATE app_sync_state SET pending_ref = 'sync/b.fp.txt', old_watched_ref = 'sync/a.fp.txt' WHERE id = 1");
    expect(await ackOldInput(A, "시험")).toBe("waiting");
    expect((await getSyncState())?.old_input_ack_by).toBeNull();
  });
  it("확인함은 지문이 그대로일 때만 이어진다: 입력을 되돌렸다가(또는 다른 입력을 거쳐) 같은 입력이 다시 오면 새 경고다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const mid of [null, { note: "클라이언트 수정 1", sig: F2 }]) {
      await put(A, F1);
      expect(await ackOldInput(A, "시험")).toBe("ok");
      await noteOldInput("sync/a2.fp.txt", { note: "페이먼트 수정 2", sig: F1 });
      expect(await getSyncState()).toMatchObject({ old_input_ack_by: "시험", old_input_ack_note: "페이먼트 수정 2" });
      await noteOldInput("sync/b.fp.txt", mid);
      expect(await getSyncState()).toMatchObject({ old_input_ack_by: null, old_input_ack_at: null, old_input_ack_note: null });
      await noteOldInput("sync/c.fp.txt", { note: "페이먼트 수정 2", sig: F1 });
      expect(oldInputOpen(await getSyncState())).toBe(true);
    }
  });
  it("빈 값으로는 확인할 수 없고, 지문이 없는(sql/098 전에 적힌) 경고도 화면이 보인 그 경고면 확인할 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(A, null);
    expect(await ackOldInput("", "시험")).toBe("changed");
    expect(oldInputOpen(await getSyncState())).toBe(true);
    expect(await ackOldInput(A, "시험")).toBe("ok");
  });
  it("함께 하는 기록이 실패하면 확인함·예약·취소도 되돌아간다(같은 트랜잭션)", async (ctx) => {
    if (!up) return ctx.skip();
    await put(A, F1);
    await expect(ackOldInput(A, "시험", fail)).rejects.toThrow("기록 실패");
    expect(oldInputOpen(await getSyncState())).toBe(true);
    await exec("DELETE FROM app_cutover WHERE id = 1");
    await exec("UPDATE app_sync_state SET imported_ref = 'sync/a.fp.txt', pending_ref = NULL, checked_at = '2026-12-23 10:00:00' WHERE id = 1");
    const me = { neo_id: "__t", neo_name: "시험" };
    // 자동 가져오기가 멈춰 있으면 받지 않는다: 저장만 막히고 전환을 시작할 회차가 없다
    expect(await requestCutover(me, "sync/a.fp.txt", cutoverSeen(null))).toMatch(/돌지 않아/);
    expect((await getCutover())?.status).toBe("canceled");
    await exec("UPDATE app_sync_state SET checked_at = ? WHERE id = 1", [nowKst()]);
    const at = cutoverSeen(await getCutover());
    await expect(requestCutover(me, "sync/a.fp.txt", at, undefined, fail)).rejects.toThrow("기록 실패");
    expect((await getCutover())?.status).toBe("canceled");
    // 두 사람이 함께 눌러도 한 사람만 예약되고 기록도 한 번
    let n = 0;
    const both = await Promise.all([1, 2].map(() => requestCutover(me, "sync/a.fp.txt", at, undefined, async () => n++)));
    expect(both.filter((x) => x === null)).toHaveLength(1);
    expect(both.find((x) => x)).toContain("이미 전환이 예약되어 있습니다");
    expect(n).toBe(1);
    const seen = cutoverSeen(await getCutover());
    await expect(cancelCutover(seen, fail)).rejects.toThrow("기록 실패");
    expect((await getCutover())?.status).toBe("requested");
    expect(await cancelCutover(at)).toContain("전환 상태가 바뀌었습니다"); // 예약 전 화면에서 누른 취소
    expect(await cancelCutover(seen)).toBeNull();
  });
});

// 정리 회차의 동작(겹치면 실패, 확인 안 한 경고만 막음, 비밀번호 지문·사본·버킷 덤프 지움)은
// tests/sync-job-flow.test.ts 가 가짜 버킷·Cloud SQL 로 실제로 돌려 본다. 여기서는 셸 스크립트의 차례만 본다.
describe("정리 스크립트 — 차례 검사", () => {
  const stop = read("deploy/stop-sync.sh");

  it("스크립트는 자동 실행을 멈추고 돌고 있는 회차를 본 뒤 정리를 돌리고, 멈출 때는 다시 켠다", () => {
    const pause = stop.indexOf("gcloud scheduler jobs pause");
    const check = stop.indexOf("running_now\n", pause);
    const close = stop.indexOf('CLOSE_ROLLBACK=1"');
    expect(pause).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(pause);
    expect(close).toBeGreaterThan(check);
    expect(stop).toMatch(/trap on_exit EXIT/);
    const body = (name: string) => new RegExp(`^${name}\\(\\) \\{\\n([\\s\\S]*?)^\\}`, "m").exec(stop)?.[1] ?? "";
    expect(body("on_exit")).toMatch(/\[ "\$rc" = 0 \] \|\| undo/); // 실패로 끝날 때 되살린다
    expect(body("undo")).toContain("gcloud scheduler jobs resume");
  });

  it("정리를 못 하고 멈추면 이 스크립트가 끈 자동 실행만 다시 켠다(원래 꺼져 있었으면 그대로)", () => {
    for (const state of ["ENABLED", "PAUSED"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stop-"));
      fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls"
${fakeLock(dir)}case "$*" in
  "sql databases describe"*) echo NOT_FOUND >&2; exit 1;; # 되살리는 중 아님
  "run jobs executions list"*) echo '[]';;
  *"value(state)"*) echo ${state};;
  "storage objects describe"*) echo "not found: 404" >&2; exit 1;; # 앞선 정리가 지우다 멈춘 표시 없음
  "run jobs execute"*) exit 1;;
esac
exit 0
`, { mode: 0o755 });
      fakeLockCurl(dir); // 운영 잠금을 푸는 주소
      fs.renameSync(path.join(dir, "curl"), path.join(dir, "lockcurl"));
      fs.writeFileSync(path.join(dir, "curl"), `#!/bin/sh\ncase "$*" in *run.googleapis.com/v2/*) exec "${dir}/lockcurl" "$@";; esac\nprintf 403\n`, { mode: 0o755 }); // 올리는 통로가 막힘
      fs.writeFileSync(path.join(dir, "sleep"), "#!/bin/sh\n", { mode: 0o755 });
      const id = /^PROJECT_ID=(\S+)$/m.exec(read("deploy/config.env"))![1];
      const r = spawnSync("bash", ["deploy/stop-sync.sh", id], { cwd: ROOT, input: "아니오\n", encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" } });
      const calls = fs.readFileSync(path.join(dir, "calls"), "utf8");
      fs.rmSync(dir, { recursive: true });
      expect(r.status).toBe(1);
      expect(calls).toContain("run jobs execute");
      expect(calls).not.toMatch(/delete/);
      expect(/scheduler jobs pause/.test(calls)).toBe(state === "ENABLED");
      expect(/scheduler jobs resume/.test(calls)).toBe(state === "ENABLED");
    }
  });
  it("예전 서버(EC2)에 붙여 넣을 명령을 안내하지 않는다 (예전 서버는 바꾸지 않는다, 사용자 결정 2026-12-17)", () => {
    for (const f of ["deploy/stop-sync.sh", "docs/cutover-day.md", "README.md"]) expect(read(f), f).not.toMatch(/sudo rm|cron\s?을 지우|EC2\) 브라우저 터미널에 붙여/);
  });
});
