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
  it("입력이 없으면 경고 없음, 있으면 확인한 한 줄과 같을 때만 확인함", () => {
    expect(oldInputOpen(null)).toBe(false);
    expect(oldInputOpen({ old_input_ref: null, old_input_note: null, old_input_ack_note: null })).toBe(false);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_note: "페이먼트 1건", old_input_ack_note: null })).toBe(true);
    expect(oldInputOpen({ old_input_ref: "sync/a.fp.txt", old_input_note: "페이먼트 1건", old_input_ack_note: "페이먼트 1건" })).toBe(false);
    // 확인한 뒤 새 입력이 들어와 한 줄이 달라졌다
    expect(oldInputOpen({ old_input_ref: "sync/b.fp.txt", old_input_note: "페이먼트 2건", old_input_ack_note: "페이먼트 1건" })).toBe(true);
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

  it("화면이 보인 한 줄이 지금과 같을 때만 적고, 다르면(그사이 새 입력) 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(
      `INSERT INTO app_sync_state (id, checked_at, old_input_ref, old_input_note) VALUES (1, '2026-12-23 10:00:00', 'sync/a.fp.txt', '페이먼트 1건')
       ON DUPLICATE KEY UPDATE old_input_ref = VALUES(old_input_ref), old_input_note = VALUES(old_input_note), old_input_ack_note = NULL`,
    );
    expect(await ackOldInput("페이먼트 0건", "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
    expect(await ackOldInput("페이먼트 1건", "시험")).toBe(true);
    const st = await getSyncState();
    expect(oldInputOpen(st)).toBe(false);
    expect(st?.old_input_ack_by).toBe("시험");
  });
});

describe("정리 차례 — 코드 검사", () => {
  const job = read("scripts/sync-job.ts");
  const stop = read("deploy/stop-sync.sh");

  it("정리 회차는 다른 회차와 겹치면 건너뛰지 않고 실패로 끝난다", () => {
    const busy = job.slice(job.indexOf("if (!lock) {"), job.indexOf("return log(\"앞선 회차가 아직 진행 중"));
    expect(busy).toContain('process.env.CLOSE_ROLLBACK === "1"');
    expect(busy).toContain("throw new Error");
  });

  it("정리는 확인하지 않은 경고만 막고, 예전 비밀번호 지문도 지운다", () => {
    const close = job.slice(job.indexOf("async function closeAfterCutover"));
    expect(close).toContain("oldInputOpen(st)");
    expect(close).toContain("await clearPasswordNotes()");
  });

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
