/**
 * 메일 비밀번호 암호 저장 (src/lib/secretBox.ts · settings.ts, 2026-12-17 사용자 결정).
 *   - 표에는 「enc1:」 암호로만 남고, 화면·메일은 푼 값을 쓴다
 *   - 규칙 전 평문은 sealStoredSecrets 가 암호로 바꾼다
 *   - SESSION_SECRET 이 바뀌면 예전 값은 「없음」(다시 입력)
 *   - 열쇠를 바꾸는 동안(SESSION_SECRET_PREV) 예전 열쇠로 잠근 값도 풀고, 켤 때 새 열쇠로 다시 잠근다(deploy/rotate-secret.sh)
 * 끝에 원래 값으로 되돌린다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { nowKst } from "@/lib/dates";
import { isSealed, needsReseal, opensNow, seal, unseal } from "@/lib/secretBox";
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
  if (up) await exec("DELETE FROM app_setting WHERE k = '_retiredKeys'"); // 앞 시험이 도중에 멈춰 남긴 것
  if (up) saved = await one("SELECT v, updated_at, updated_by FROM app_setting WHERE k = 'smtpPass'");
});
afterAll(async () => {
  process.env.SESSION_SECRET = KEY_A;
  delete process.env.SESSION_SECRET_PREV;
  if (!up) return;
  await exec("DELETE FROM app_setting WHERE k IN ('smtpPass', '_retiredKeys')");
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

describe("열쇠가 없는 곳(가져오기 작업)", () => {
  it("암호로 잠긴 값을 만나도 오류 없이 「없음」으로 읽는다(전환 도중 설정을 읽다 멈추지 않게). 잠그기는 오류", async (ctx) => {
    process.env.SESSION_SECRET = KEY_A;
    const a = seal("메일");
    try {
      delete process.env.SESSION_SECRET;
      expect(unseal(a)).toBeNull();
      expect(needsReseal(a)).toBe(false);
      expect(() => seal("x")).toThrow(/SESSION_SECRET/);
      if (!up) return ctx.skip();
      await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
      await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('smtpPass', ?, ?, NULL)", [a, nowKst()]);
      expect((await readSettingsNow()).smtpPass).toBe("");
    } finally {
      process.env.SESSION_SECRET = KEY_A;
    }
  });
});

describe("열쇠 바꾸기(예전 열쇠 함께)", () => {
  it("예전 열쇠를 빼도 되는지는 지금 열쇠 하나로 풀리는지로 본다", async (ctx) => {
    process.env.SESSION_SECRET = KEY_A;
    const a = seal("메일");
    process.env.SESSION_SECRET = KEY_B;
    process.env.SESSION_SECRET_PREV = KEY_A;
    try {
      expect(opensNow(a)).toBe(false);
      expect(opensNow("평문")).toBe(false);
      expect(opensNow("")).toBe(true);
      expect(opensNow(seal("새"))).toBe(true);
      if (!up) return ctx.skip();
      await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
      await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('smtpPass', ?, ?, NULL)", [a, nowKst()]);
      expect(await sealStoredSecrets()).toEqual({ resealed: 1, locked: [] });
      // 두 열쇠로도 안 풀리면 풀리지 않는 칸으로 알린다
      await exec("UPDATE app_setting SET v = 'enc1:AAAA' WHERE k = 'smtpPass'");
      expect(await sealStoredSecrets()).toEqual({ resealed: 0, locked: ["smtpPass"] });
    } finally {
      delete process.env.SESSION_SECRET_PREV;
      process.env.SESSION_SECRET = KEY_A;
      if (up) await exec("DELETE FROM app_setting WHERE k = '_retiredKeys'");
    }
  });

  it("새 서버가 다시 잠근 뒤에는 옛 서버(버린 열쇠)의 늦은 저장을 받지 않는다. 앞서 저장한 것은 새 열쇠로 다시 잠긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = () => { process.env.SESSION_SECRET = KEY_A; delete process.env.SESSION_SECRET_PREV; forgetSettings(); };
    const fresh = () => { process.env.SESSION_SECRET = KEY_B; process.env.SESSION_SECRET_PREV = KEY_A; forgetSettings(); };
    try {
      await exec("DELETE FROM app_setting WHERE k IN ('smtpPass', '_retiredKeys')");
      old();
      await saveSettings({ smtpPass: "앞선 저장" }, ME, undefined, null);
      fresh();
      expect(await sealStoredSecrets()).toEqual({ resealed: 1, locked: [] });
      old();
      await expect(saveSettings({ smtpPass: "늦은 저장" }, ME, undefined, null)).rejects.toThrow(/메일 비밀번호를 저장하지 못했습니다/);
      // 옛 서버가 뒤늦게 켜져도 새 열쇠로 잠긴 값을 건드리지 않고, 다른 설정은 그대로 저장된다
      expect(await sealStoredSecrets()).toEqual({ resealed: 0, locked: ["smtpPass"] });
      await saveSettings({ passMin: 9 }, ME, undefined, null);
      fresh();
      delete process.env.SESSION_SECRET_PREV;
      expect((await readSettingsNow()).smtpPass).toBe("앞선 저장");
      await saveSettings({ smtpPass: "새 저장" }, ME, undefined, null);
      expect((await readSettingsNow()).smtpPass).toBe("새 저장");
    } finally {
      old();
      await exec("DELETE FROM app_setting WHERE k IN ('smtpPass', '_retiredKeys', 'passMin')");
      forgetSettings();
    }
  });

  it("예전 열쇠가 있으면 예전 값을 풀고 다시 잠글 값으로 본다. 없으면 못 푼다", () => {
    process.env.SESSION_SECRET = KEY_A;
    const a = seal("메일");
    process.env.SESSION_SECRET = KEY_B;
    expect(unseal(a)).toBeNull();
    process.env.SESSION_SECRET_PREV = KEY_A;
    expect(unseal(a)).toBe("메일");
    expect(needsReseal(a)).toBe(true);
    // 새 열쇠로 잠근 값·빈 값은 다시 잠글 일이 없다
    expect(needsReseal(seal("새"))).toBe(false);
    expect(needsReseal("")).toBe(false);
    delete process.env.SESSION_SECRET_PREV;
    expect(needsReseal(a)).toBe(false);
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
    expect((await sealStoredSecrets()).resealed).toBe(1);
    expect(isSealed((await rawPass())!)).toBe(true);
    expect((await readSettingsNow()).smtpPass).toBe("old-plain");
    expect((await sealStoredSecrets()).resealed).toBe(0);
  });

  it("열쇠를 바꾸는 동안 켜면 예전 열쇠 값을 새 열쇠로 다시 잠가, 예전 열쇠를 뺀 뒤에도 읽힌다", async (ctx) => {
    if (!up) return ctx.skip();
    process.env.SESSION_SECRET = KEY_A;
    await exec("DELETE FROM app_setting WHERE k = 'smtpPass'");
    await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('smtpPass', ?, ?, NULL)", [seal("돌려쓰기"), nowKst()]);
    process.env.SESSION_SECRET = KEY_B;
    process.env.SESSION_SECRET_PREV = KEY_A;
    expect((await sealStoredSecrets()).resealed).toBe(1);
    expect((await sealStoredSecrets()).resealed).toBe(0);
    delete process.env.SESSION_SECRET_PREV;
    expect((await readSettingsNow()).smtpPass).toBe("돌려쓰기");
    // 다음 시험을 위해 원래 열쇠(KEY_A)로 잠근 값으로 되돌린다
    process.env.SESSION_SECRET = KEY_A;
    await exec("DELETE FROM app_setting WHERE k = '_retiredKeys'");
    await exec("UPDATE app_setting SET v = ? WHERE k = 'smtpPass'", [seal("돌려쓰기")]);
  });

  it("세션 비밀값이 바뀌면 메일 비밀번호는 「없음」으로 보인다(다시 입력)", async (ctx) => {
    if (!up) return ctx.skip();
    process.env.SESSION_SECRET = KEY_B;
    expect((await readSettingsNow()).smtpPass).toBe("");
    process.env.SESSION_SECRET = KEY_A;
  });
});
