/**
 * 전환 30일 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 정리 모드)와 「전환 뒤 예전 인트라넷 입력」 확인.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { ackOldInput, getSyncState, oldInputOpen } from "@/lib/cutover";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

describe("확인하지 않은 경고", () => {
  it("입력이 없으면 경고 없음, 있으면 확인한 내용 지문과 같을 때만 확인함", () => {
    expect(oldInputOpen(null)).toBe(false);
    expect(oldInputOpen({ old_input_ref: null, old_input_sig: null, old_input_ack_sig: null })).toBe(false);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_sig: "a1", old_input_ack_sig: null })).toBe(true);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_sig: "a1", old_input_ack_sig: "a1" })).toBe(false);
    // 확인한 뒤 새 입력이 들어와 내용이 달라졌다(건수가 같아도)
    expect(oldInputOpen({ old_input_ref: "sync/b.fp.txt", old_input_sig: "b2", old_input_ack_sig: "a1" })).toBe(true);
  });
});

describe("확인함 저장", () => {
  let up = false;
  let saved: Record<string, unknown> | undefined;
  beforeAll(async () => {
    up = await dbUp();
    if (up) saved = await one("SELECT * FROM app_sync_state WHERE id = 1");
  });
  afterAll(async () => {
    if (!up) return;
    await exec("DELETE FROM app_sync_state WHERE id = 1");
    if (saved) await exec("INSERT INTO app_sync_state SET ?", [saved]);
  });

  it("화면이 보인 경고가 지금과 같을 때만 적고, 다르면(그사이 새 입력) 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(
      `INSERT INTO app_sync_state (id, checked_at, old_input_ref, old_input_note, old_input_sig) VALUES (1, '2026-12-23 10:00:00', 'sync/a.fp.txt', '페이먼트 1건', 'a1')
       ON DUPLICATE KEY UPDATE old_input_ref = VALUES(old_input_ref), old_input_note = VALUES(old_input_note), old_input_sig = VALUES(old_input_sig), old_input_ack_note = NULL, old_input_ack_sig = NULL`,
    );
    expect(await ackOldInput("a0", "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
    expect(await ackOldInput("a1", "시험")).toBe(true);
    const st = await getSyncState();
    expect(oldInputOpen(st)).toBe(false);
    expect(st?.old_input_ack_by).toBe("시험");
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
});
