/**
 * 전환 30일 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 정리 모드)와 「전환 뒤 예전 인트라넷 입력」 확인.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
    expect(await ackOldInput({ ref: "sync/a.fp.txt", note: "페이먼트 0건" }, "시험")).toBe(false);
    // 건수가 같아도 다른 자료에서 나온 것이면 새 입력일 수 있다
    expect(await ackOldInput({ ref: "sync/0.fp.txt", note: "페이먼트 1건" }, "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
    expect(await ackOldInput({ ref: "sync/a.fp.txt", note: "페이먼트 1건" }, "시험")).toBe(true);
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

  it("정리를 못 하고 멈추면 이 스크립트가 끈 자동 실행만 다시 켠다(원래 꺼져 있었으면 그대로)", () => {
    for (const state of ["ENABLED", "PAUSED"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stop-"));
      fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls"
case "$*" in
  *"value(state)"*) echo ${state};;
  "run jobs execute"*) exit 1;;
esac
exit 0
`, { mode: 0o755 });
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
});
