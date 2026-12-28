/**
 * 전환 30일 뒤 정리(deploy/stop-sync.sh → 가져오기 작업 정리 모드)와 「전환 뒤 예전 인트라넷 입력」 확인.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { ackOldInput, getSyncState, nextOldInput, oldInputOpen, remindOldInput, type SyncState } from "@/lib/cutover";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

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
      `INSERT INTO app_sync_state (id, checked_at, old_input_ref, old_input_note, old_input_sig) VALUES (1, '2026-12-23 10:00:00', 'sync/a.fp.txt', '페이먼트 1건', NULL)
       ON DUPLICATE KEY UPDATE old_input_ref = VALUES(old_input_ref), old_input_note = VALUES(old_input_note), old_input_sig = VALUES(old_input_sig), old_input_ack_note = NULL, old_input_ack_at = NULL`,
    );
    expect(await ackOldInput("sync/0.fp.txt", "시험")).toBe(false);
    expect(oldInputOpen(await getSyncState())).toBe(true);
    expect(await ackOldInput("sync/a.fp.txt", "시험")).toBe(true);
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
