/**
 * 설정 빈칸 = 기본값 (G2-09), 팀 이름 바꾸기와 설정 저장은 한 트랜잭션 (G6-02). 로컬 DB가 없으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { exec, one, pool } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { getSettings, saveSettings } from "@/lib/settings";
import { DEFAULTS } from "@/lib/settingsRules";

const actor = { neo_id: "__t_set", neo_name: "시험" };
let up = false;
let before: string | undefined;
beforeAll(async () => {
  up = await one("SELECT 1").then(() => true, () => false);
  if (!up) return;
  await applySchema((sql) => pool().query(sql));
  before = (await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'perAudit'"))?.v;
});
afterAll(async () => {
  if (up) {
    await exec("DELETE FROM app_setting WHERE k = 'perAudit'");
    if (before !== undefined) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('perAudit', ?, NOW(), 'restore')", [before]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [actor.neo_id]);
  }
  await pool().end();
});

describe("설정 빈칸은 저장된 값을 지워 기본값으로 (G2-09)", () => {
  it("숫자를 적으면 저장, 빈칸(null)이면 줄을 지우고 기본값을 읽는다 (-1 같은 표시값 없음)", async (ctx) => {
    if (!up) return ctx.skip();
    await saveSettings({ perAudit: 33 }, actor);
    expect((await getSettings()).perAudit).toBe(33);
    expect(await saveSettings({ perAudit: null }, actor)).toEqual(["perAudit"]);
    expect(await one("SELECT v FROM app_setting WHERE k = 'perAudit'")).toBeUndefined();
    expect((await getSettings()).perAudit).toBe(DEFAULTS.perAudit);
  });
  it("함께 바꾸는 일(also)이 실패하면 설정도 저장되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(saveSettings({ perAudit: 44 }, actor, async () => { throw new Error("중간 실패"); })).rejects.toThrow("중간 실패");
    expect((await getSettings()).perAudit).toBe(DEFAULTS.perAudit);
  });
});
