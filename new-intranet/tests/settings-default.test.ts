/**
 * 설정 빈칸 = 기본값, 팀 이름 바꾸기와 설정 저장은 한 트랜잭션. 로컬 DB가 없으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { getSettings, readSettingsNow, saveSettings, settingsVer } from "@/lib/settings";
import { STALE_SAVE } from "@/lib/ver";
import { mergeTaxRules } from "@/lib/taxFormula";
import { DEFAULTS } from "@/lib/settingsRules";

const actor = { neo_id: "__t_set", neo_name: "시험" };
let up = false;
let before: string | undefined;
let others: { k: string; v: string }[] = [];
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  before = (await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'perAudit'"))?.v;
  others = await rows("SELECT k, v FROM app_setting WHERE k IN ('taxRules', 'smtpPass')");
});
afterAll(async () => {
  if (up) {
    await exec("DELETE FROM app_setting WHERE k = 'perAudit'");
    if (before !== undefined) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('perAudit', ?, NOW(), 'restore')", [before]);
    await exec("DELETE FROM app_setting WHERE k IN ('taxRules', 'smtpPass')");
    for (const o of others) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES (?, ?, NOW(), 'restore')", [o.k, o.v]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [actor.neo_id]);
  }
  await pool().end();
});

describe("설정 빈칸은 저장된 값을 지워 기본값으로", () => {
  it("숫자를 적으면 저장, 빈칸(null)이면 줄을 지우고 기본값을 읽는다 (-1 같은 표시값 없음)", async (ctx) => {
    if (!up) return ctx.skip();
    await saveSettings({ perAudit: 33 }, actor, undefined, null);
    expect((await getSettings()).perAudit).toBe(33);
    expect(await saveSettings({ perAudit: null }, actor, undefined, null)).toEqual(["perAudit"]);
    expect(await one("SELECT v FROM app_setting WHERE k = 'perAudit'")).toBeUndefined();
    expect((await getSettings()).perAudit).toBe(DEFAULTS.perAudit);
  });
  it("함께 바꾸는 일(also)이 실패하면 설정도 저장되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(saveSettings({ perAudit: 44 }, actor, async () => { throw new Error("중간 실패"); }, null)).rejects.toThrow("중간 실패");
    expect((await getSettings()).perAudit).toBe(DEFAULTS.perAudit);
  });
});

describe("설정 저장이 놓치던 것 (5차 검토 41·79)", () => {
  it("세금 구분만 지워도 변경 기록에 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await saveSettings({ taxRules: mergeTaxRules([], [{ id: "", name: "__t남김", mode: "none", formula: "" }, { id: "", name: "__t지울것", mode: "none", formula: "" }]) }, actor, undefined, null);
    await saveSettings((cur) => ({ taxRules: mergeTaxRules(cur.taxRules, cur.taxRules.filter((r) => r.name === "__t남김").map((r) => ({ id: r.id ?? "", name: r.name, mode: r.mode, formula: r.formula }))) }), actor, undefined, null);
    const last = await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = ? ORDER BY id DESC LIMIT 1", [actor.neo_id]);
    expect(last?.detail).toMatch(/__t지울것\(계산 없음\)\(삭제함\)/);
  });
  it("메일 비밀번호만 바뀌어도 앞서 연 화면의 저장은 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    await saveSettings({ smtpPass: "시험-하나" }, actor, undefined, null);
    const seen = { keys: ["smtpPass"] as const, ver: settingsVer(await readSettingsNow(), ["smtpPass"]) };
    await saveSettings({ smtpPass: "시험-둘" }, actor, undefined, seen);
    await expect(saveSettings({ smtpPass: "시험-셋" }, actor, undefined, seen)).rejects.toThrow(STALE_SAVE);
    expect((await readSettingsNow()).smtpPass).toBe("시험-둘");
  });
});
