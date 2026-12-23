/**
 * 메일 비밀번호 암호 저장 (src/lib/secretBox.ts · settings.ts, 2026-12-17 사용자 결정).
 *   - 표에는 「enc1:」 암호로만 남고, 화면·메일은 푼 값을 쓴다
 *   - 규칙 전 평문은 sealStoredSecrets 가 암호로 바꾼다
 *   - SESSION_SECRET 이 바뀌면 예전 값은 「없음」(다시 입력)
 * 끝에 원래 값으로 되돌린다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { nowKst } from "@/lib/dates";
import { isSealed, seal, unseal } from "@/lib/secretBox";
import { forgetSettings, readSettingsNow, saveSettings, sealStoredSecrets } from "@/lib/settings";

const KEY_A = "a".repeat(40);
const KEY_B = "b".repeat(40);
const ME = { neo_id: "__t_secret", neo_name: "시험" };
let up = false;
let saved: { v: string; updated_at: string; updated_by: string | null } | undefined;
const rawPass = async () => (await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'smtpPass'"))?.v;

beforeAll(async () => {
  process.env.SESSION_SECRET = KEY_A;
  up = await dbUp();
  if (up) saved = await one("SELECT v, updated_at, updated_by FROM app_setting WHERE k = 'smtpPass'");
});
afterAll(async () => {
  process.env.SESSION_SECRET = KEY_A;
  if (!up) return;
  await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
  if (saved) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('smtpPass', ?, ?, ?)", [saved.v, saved.updated_at, saved.updated_by]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ME.neo_id]);
  forgetSettings();
});

describe("암호 상자", () => {
  it("넣은 값을 그대로 풀고, 같은 값도 저장마다 다르게 보인다", () => {
    process.env.SESSION_SECRET = KEY_A;
    const a = seal("메일비번!123"), b = seal("메일비번!123");
    expect(isSealed(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain("메일비번");
    expect(unseal(a)).toBe("메일비번!123");
    expect(seal("")).toBe("");
    // 규칙 전 평문은 그대로 읽는다
    expect(unseal("plain")).toBe("plain");
  });

  it("열쇠(SESSION_SECRET)가 바뀌면 풀지 못한다", () => {
    process.env.SESSION_SECRET = KEY_A;
    const a = seal("x1");
    process.env.SESSION_SECRET = KEY_B;
    expect(unseal(a)).toBeNull();
    process.env.SESSION_SECRET = KEY_A;
  });
});

describe("설정 저장·읽기", () => {
  it("설정 저장은 표에 암호로 남기고, 읽으면 푼 값이다", async (ctx) => {
    if (!up) return ctx.skip();
    process.env.SESSION_SECRET = KEY_A;
    await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
    forgetSettings();
    await saveSettings({ smtpPass: "pw-시험" }, ME, undefined, null);
    const raw = await rawPass();
    expect(raw && isSealed(raw)).toBe(true);
    expect(raw).not.toContain("pw-시험");
    expect((await readSettingsNow()).smtpPass).toBe("pw-시험");
    // 같은 값으로 다시 저장해도 바뀐 것이 없다(암호 모양이 달라도 푼 값으로 견준다)
    expect(await saveSettings({ smtpPass: "pw-시험" }, ME, undefined, null)).toEqual([]);
  });

  it("규칙 전 평문은 켤 때 암호로 바꾸고, 두 번째는 할 일이 없다", async (ctx) => {
    if (!up) return ctx.skip();
    process.env.SESSION_SECRET = KEY_A;
    await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
    await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('smtpPass', 'old-plain', ?, NULL)", [nowKst()]);
    expect((await readSettingsNow()).smtpPass).toBe("old-plain");
    expect(await sealStoredSecrets()).toBe(1);
    expect(isSealed((await rawPass())!)).toBe(true);
    expect((await readSettingsNow()).smtpPass).toBe("old-plain");
    expect(await sealStoredSecrets()).toBe(0);
  });

  it("세션 비밀값이 바뀌면 메일 비밀번호는 「없음」으로 보인다(다시 입력)", async (ctx) => {
    if (!up) return ctx.skip();
    process.env.SESSION_SECRET = KEY_B;
    expect((await readSettingsNow()).smtpPass).toBe("");
    process.env.SESSION_SECRET = KEY_A;
  });
});
