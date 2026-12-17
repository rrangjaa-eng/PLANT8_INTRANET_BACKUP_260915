/**
 * 12-17 증상만 덮은 코드 전수조사 A 갈래(가져오기·전환·배포) 근원 수정 시험 (로컬 DB). 만든 자료는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 *  - G5-05 sql 파일은 한 번씩만 실행되고 기록된다
 *  - G5-01 전환 「멈춤」은 from_broken 칸으로만 판단한다(메시지 글자와 무관)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one, pool, rows } from "@/lib/db";
import { applySchema, pendingSchema, schemaFiles } from "@/lib/schema";

let up = false;
let savedCut: Record<string, unknown> | undefined;
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
  if (up) savedCut = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
});
afterAll(async () => {
  if (!up) return;
  await exec("DELETE FROM app_cutover WHERE id = 1");
  if (savedCut) {
    const keys = Object.keys(savedCut);
    await exec(`INSERT INTO app_cutover (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => savedCut![k] as never));
  }
});

describe("G5-05 표 만들기(마이그레이션)", () => {
  it("모든 sql 파일이 기록돼 있고, 다시 돌려도 아무 파일도 실행하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await applySchema(pool())).toEqual([]);
    expect(await pendingSchema(pool())).toEqual([]);
    const done = (await rows<{ file: string }>("SELECT file FROM app_migration")).map((r) => r.file);
    for (const f of schemaFiles()) if (f.file !== "000_app_migration.sql") expect(done).toContain(f.file);
  });

  it("화면 요청 길(db.ts)에는 표를 만드는 코드가 없다", () => {
    const db = fs.readFileSync("src/lib/db.ts", "utf8");
    expect(db).not.toMatch(/applySchema|CREATE TABLE|ALTER TABLE/);
  });
});

describe("G5-01 전환 상태", () => {
  const setCut = (status: string, message: string | null, fromBroken = 0) =>
    exec(
      "INSERT INTO app_cutover (id, status, message, from_broken) VALUES (1, ?, ?, ?) AS n ON DUPLICATE KEY UPDATE status = n.status, message = n.message, from_broken = n.from_broken",
      [status, message, fromBroken],
    );

  it("멈춘 전환을 다시 예약한 뒤 메시지 글자가 바뀌어도 취소하면 멈춤으로 돌아간다", async (ctx) => {
    if (!up) return ctx.skip();
    const { requestCutover, cancelCutover, getCutover } = await import("@/lib/cutover");
    await setCut("broken", "시험 멈춤");
    expect(await requestCutover({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    const req = await getCutover();
    expect(req?.status).toBe("requested");
    expect(req?.from_broken).toBe(1);
    expect(req?.message).toBe("시험 멈춤"); // 왜 멈췄는지는 그대로 보인다
    await exec("UPDATE app_cutover SET message = '아무 글자' WHERE id = 1");
    expect(await cancelCutover()).toBe(true);
    expect((await getCutover())?.status).toBe("broken");
  });

  it("멈춘 적 없는 예약은 메시지가 옛 머리말로 시작해도 취소하면 「취소」", async (ctx) => {
    if (!up) return ctx.skip();
    const { requestCutover, cancelCutover, getCutover } = await import("@/lib/cutover");
    await setCut("failed", null);
    expect(await requestCutover({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    await exec("UPDATE app_cutover SET message = '[멈춘 전환을 다시 예약함] 글자만' WHERE id = 1");
    expect(await cancelCutover()).toBe(true);
    expect((await getCutover())?.status).toBe("canceled");
  });

  it("명령줄 실행: 멈춘 뒤 다시 예약한 상태에서 시작해 실패하면 멈춤, 처음부터 정상이던 것은 실패", async (ctx) => {
    if (!up) return ctx.skip();
    const { requestCutover, markCutoverRunning, finishCutover, getCutover } = await import("@/lib/cutover");
    await setCut("broken", "시험 멈춤");
    expect(await requestCutover({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    await markCutoverRunning();
    expect((await getCutover())?.from_broken).toBe(1);
    await finishCutover(false, "백업 실패");
    expect((await getCutover())?.status).toBe("broken");
    await setCut("canceled", null, 1); // 칸에 1이 남아 있어도 지금 상태가 멈춤이 아니면 새로 정한다
    await markCutoverRunning();
    await finishCutover(false, "백업 실패");
    expect((await getCutover())?.status).toBe("failed");
  });

  it("옛 머리말 글자는 018 이 칸으로 옮기고 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const { getCutover } = await import("@/lib/cutover");
    const move = schemaFiles().find((f) => f.file === "018_cutover_from_broken.sql")!.statements.find((s) => s.includes("UPDATE app_cutover"))!;
    await setCut("requested", "[멈춘 전환을 다시 예약함] 앞서 멈춤");
    await exec(move);
    const c = await getCutover();
    expect(c?.from_broken).toBe(1);
    expect(c?.message).toBe("앞서 멈춤");
  });
});
