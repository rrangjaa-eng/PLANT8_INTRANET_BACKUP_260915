/**
 * 전환 30일 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 정리 모드)와 「전환 뒤 예전 인트라넷 입력」 확인.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { ackOldInput, cancelCutover, getCutover, getSyncState, oldInputOpen, oldInputWatch, requestCutover } from "@/lib/cutover";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

const F1 = "1".repeat(64);
const F2 = "2".repeat(64);

describe("확인하지 않은 경고", () => {
  it("입력이 없으면 경고 없음, 있으면 확인한 지문과 같을 때만 확인함", () => {
    expect(oldInputOpen(null)).toBe(false);
    expect(oldInputOpen({ old_input_ref: null, old_input_fp: null, old_input_ack_fp: null })).toBe(false);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_fp: F1, old_input_ack_fp: null })).toBe(true);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_fp: F1, old_input_ack_fp: F1 })).toBe(false);
    // 확인한 뒤 새 입력이 들어와 지문이 달라졌다
    expect(oldInputOpen({ old_input_ref: "sync/b.fp.txt", old_input_fp: F2, old_input_ack_fp: F1 })).toBe(true);
  });
  it("지문이 생기기 전에 적은 경고(NULL)는 확인 안 한 것으로 본다", () => {
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_fp: null, old_input_ack_fp: null })).toBe(true);
  });
});

describe("전환 뒤 예전 인트라넷 비교가 어떤가(화면과 정리가 같은 판단)", () => {
  const log = (id: number, run_at: string) => ({ id, run_at, kind: "", tbl: "", pk: "", detail: "" });
  const st = { pending_ref: null as string | null, old_watched_ref: null as string | null, old_input_ref: null, old_input_fp: null, old_input_ack_fp: null };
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
    if (up) back.push(await keepRow("app_sync_state"), await keepRow("app_cutover"));
  });
  afterAll(async () => {
    for (const f of back) await f();
  });
  const put = (fp: string | null) =>
    exec(
      `INSERT INTO app_sync_state (id, checked_at, old_input_ref, old_input_note, old_input_fp) VALUES (1, '2026-12-23 10:00:00', 'sync/a.fp.txt', '페이먼트 수정 2', ?)
       ON DUPLICATE KEY UPDATE old_input_ref = VALUES(old_input_ref), old_input_note = VALUES(old_input_note), old_input_fp = VALUES(old_input_fp), old_input_ack_note = NULL, old_input_ack_fp = NULL, old_input_ack_by = NULL`,
      [fp],
    );

  it("화면이 보인 지문이 지금과 같을 때만 적고, 다르면(건수가 같은 새 입력) 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(F2);
    expect(await ackOldInput(F1, "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
    const notes: string[] = [];
    expect(await ackOldInput(F2, "시험", async (_, note) => notes.push(note))).toBe(true);
    const st = await getSyncState();
    expect(oldInputOpen(st)).toBe(false);
    expect(st?.old_input_ack_by).toBe("시험");
    expect(notes).toEqual(["페이먼트 수정 2"]);
  });
  it("지문이 없는 경고는 빈 값으로 확인할 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    await put(null);
    expect(await ackOldInput("", "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
  });
  it("함께 하는 기록이 실패하면 확인함·예약·취소도 되돌아간다(같은 트랜잭션)", async (ctx) => {
    if (!up) return ctx.skip();
    await put(F1);
    await expect(ackOldInput(F1, "시험", fail)).rejects.toThrow("기록 실패");
    expect(oldInputOpen(await getSyncState())).toBe(true);
    await exec("DELETE FROM app_cutover WHERE id = 1");
    await exec("UPDATE app_sync_state SET imported_ref = 'sync/a.fp.txt', pending_ref = NULL WHERE id = 1");
    const me = { neo_id: "__t", neo_name: "시험" };
    await expect(requestCutover(me, "sync/a.fp.txt", fail)).rejects.toThrow("기록 실패");
    expect((await getCutover())?.status).toBe("canceled");
    // 두 사람이 함께 눌러도 한 사람만 예약되고 기록도 한 번
    let n = 0;
    const both = await Promise.all([1, 2].map(() => requestCutover(me, "sync/a.fp.txt", async () => n++)));
    expect(both.filter((x) => x === null)).toHaveLength(1);
    expect(both.find((x) => x)).toContain("이미 전환이 예약되어 있습니다");
    expect(n).toBe(1);
    await expect(cancelCutover(fail)).rejects.toThrow("기록 실패");
    expect((await getCutover())?.status).toBe("requested");
    expect(await cancelCutover()).toBe(true);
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
    expect(stop.slice(stop.indexOf("on_exit() {"))).toContain("gcloud scheduler jobs resume");
  });
  it("예전 서버(EC2)에 붙여 넣을 명령을 안내하지 않는다 (예전 서버는 바꾸지 않는다, 사용자 결정 2026-12-17)", () => {
    for (const f of ["deploy/stop-sync.sh", "docs/cutover-day.md", "README.md"]) expect(read(f), f).not.toMatch(/sudo rm|cron\s?을 지우|EC2\) 브라우저 터미널에 붙여/);
  });
});
