/**
 * 로그인 실패 잠금 (결정 2026-12-28 동시-22): 같은 아이디로 비밀번호를 5번 연달아 틀리면 잠기고, 관리팀이 직원 현황에서 푼다.
 * 맞히면 셈이 0으로, 새 비밀번호를 정하면 잠금도 풀린다. 여러 기기에서 동시에 틀려도 횟수가 빠지지 않는다.
 * 로그아웃(2026-12-30 요청: 모든 기기에서)은 비밀번호 바꿀 때와 같은 로그인 끊기(cutSessions)를 쓴다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, tx } from "@/lib/db";
import { ACTIONS, actionLabel, LOGOUT_ACTION } from "@/lib/auditLabels";
import { cutSessions, insertMember, LOGIN_LOCK_AT, lockedLogins, setPassword, unlockLogin, verifyLogin } from "@/lib/repo/members";
import { nameKey } from "@/lib/roles";
import { sessionValid } from "@/lib/sessionEnd";

const ID = "__t_lock";
const PASS = "right-pass-1";
let up = false;
const state = () => one<{ fail_count: number; locked_at: string | null }>("SELECT fail_count, locked_at FROM app_member_auth WHERE neo_id = ?", [ID]);

async function clean() {
  await exec("DELETE FROM app_member_auth WHERE neo_id = ?", [ID]);
  await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [ID]);
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [ID]);
}
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await clean();
  await insertMember({ neo_id: ID, neo_name: "잠금시험", neo_team: "", neo_subteam: "__t잠금팀", neo_manager: "", neo_auth: 1, neo_mail: "" }, PASS);
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

describe("로그인 실패 잠금 (로컬 DB)", () => {
  it("4번 틀린 뒤 맞히면 셈이 0으로 돌아간다", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < LOGIN_LOCK_AT - 1; i++) expect(await verifyLogin(ID, "wrong")).toEqual({ ok: false, locked: false });
    expect((await state())?.fail_count).toBe(LOGIN_LOCK_AT - 1);
    expect((await verifyLogin(ID, PASS)).ok).toBe(true);
    expect(await state()).toMatchObject({ fail_count: 0, locked_at: null });
  });

  it("5번째에 잠기고, 잠긴 뒤엔 맞는 비밀번호도 들이지 않는다. 관리팀이 풀면 다시 들어온다", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < LOGIN_LOCK_AT - 1; i++) expect((await verifyLogin(ID, "wrong")).ok).toBe(false);
    expect(await verifyLogin(ID, "wrong")).toEqual({ ok: false, locked: true });
    expect(await verifyLogin(ID, PASS)).toEqual({ ok: false, locked: true });
    expect((await lockedLogins()).has(ID)).toBe(true);
    let audited = false;
    const seen = (await lockedLogins()).get(ID)!;
    expect(await unlockLogin(ID, "2020-01-01 00:00:00", async () => { audited = true; })).toBe("again"); // 화면이 본 잠금이 아니면 풀지 않는다
    expect(audited).toBe(false);
    expect((await state())?.locked_at).not.toBeNull();
    expect(await unlockLogin(ID, seen, async () => { audited = true; })).toBe("done");
    expect(audited).toBe(true);
    expect(await unlockLogin(ID, seen)).toBe("free"); // 이미 풀림
    expect((await verifyLogin(ID, PASS)).ok).toBe(true);
  });

  it("여러 기기에서 동시에 틀려도 횟수가 빠지지 않고 꼭 잠긴다", async (ctx) => {
    if (!up) return ctx.skip();
    // 잠그는 수만큼만 동시에: 더 보내면 잠긴 뒤에 읽은 요청은 비밀번호를 견주지 않고 세지도 않아(verifyLogin) 셈이 때마다 다르다.
    // 정확히 이 수면 하나라도 빠질 때 잠기지 않는다
    const r = await Promise.all(Array.from({ length: LOGIN_LOCK_AT }, () => verifyLogin(ID, "wrong")));
    expect(r.every((x) => !x.ok)).toBe(true);
    const s = await state();
    expect(s?.fail_count).toBe(LOGIN_LOCK_AT);
    expect(s?.locked_at).not.toBeNull();
  });

  it("새 비밀번호를 정하면(직원 현황·내 정보·복구 명령이 모두 쓰는 setPassword) 잠금이 풀린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await state())?.locked_at).not.toBeNull();
    await setPassword(ID, "new-pass-22");
    expect(await state()).toMatchObject({ fail_count: 0, locked_at: null });
    expect((await verifyLogin(ID, "new-pass-22")).ok).toBe(true);
  });

  it("비밀번호를 견주는 사이 비밀번호가 바뀌면 옛 비밀번호로 들어오지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    let login!: ReturnType<typeof verifyLogin>;
    await tx(async (c) => {
      await setPassword(ID, "new-pass-33", c);
      login = verifyLogin(ID, "new-pass-22"); // 아직 저장되지 않은 새 비밀번호는 안 보이므로 옛 것과 견준다
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(await login).toEqual({ ok: false, locked: false });
    expect((await verifyLogin(ID, "new-pass-33")).ok).toBe(true);
  });

  it("비밀번호를 견주는 사이 로그인이 차단되면 들이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    let login!: ReturnType<typeof verifyLogin>;
    await tx(async (c) => {
      await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = ?", [ID], c);
      login = verifyLogin(ID, "new-pass-33");
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(await login).toEqual({ ok: false, locked: false });
    await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_id = ?", [ID]);
  });

  it("비밀번호를 바꾼 바로 그 1초 안에 다른 기기에서 먼저 한 로그인도 끊긴다. 새 비밀번호로 한 로그인은 통한다", async (ctx) => {
    if (!up) return ctx.skip();
    const valid = async (cut: number) =>
      sessionValid({ iat: Math.floor(Date.now() / 1000), cut }, (await one<{ cut_at: number }>("SELECT cut_at FROM app_session_cut WHERE neo_id = ?", [ID]))?.cut_at ?? 0);
    // 끊기를 연달아 해도(같은 초) 번호가 늘 바뀐다
    await cutSessions(ID);
    const a = await verifyLogin(ID, "new-pass-33");
    if (!a.ok) throw new Error("로그인하지 못함");
    expect(await valid(a.cut)).toBe(true);
    await cutSessions(ID);
    expect(await valid(a.cut)).toBe(false);
    const b = await verifyLogin(ID, "new-pass-33");
    expect(b.ok && (await valid(b.cut))).toBe(true);
  });

  it("로그인 기록을 남기지 못하면 실패 횟수·잠금·마지막 로그인 시각도 바뀌지 않는다(한 트랜잭션)", async (ctx) => {
    if (!up) return ctx.skip();
    const stop = async () => { throw new Error("기록 못 함"); };
    const entered = () => one("SELECT enter_date FROM fone_member WHERE neo_id = ?", [ID]);
    await exec("UPDATE fone_member SET enter_date = '2020-01-01 00:00:00' WHERE neo_id = ?", [ID]);
    await exec("UPDATE app_member_auth SET fail_count = ?, locked_at = NULL WHERE neo_id = ?", [LOGIN_LOCK_AT - 1, ID]);
    const was = [await state(), await entered()];
    await expect(verifyLogin(ID, "wrong", stop)).rejects.toThrow("기록 못 함");
    await expect(verifyLogin(ID, "new-pass-33", stop)).rejects.toThrow("기록 못 함");
    expect([await state(), await entered()]).toEqual(was);
  });

  it("비밀번호 표와 직원 표의 아이디 대소문자가 달라도 잠김으로 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE app_member_auth SET neo_id = ?, locked_at = '2026-12-28 10:00:00' WHERE neo_id = ?", [ID.toUpperCase(), ID]);
    expect((await lockedLogins()).get(nameKey(ID))).toBe("2026-12-28 10:00:00");
    let who: string | undefined;
    expect(await unlockLogin(ID, "2026-12-28 10:00:00", async (_c, m) => { who = m?.neo_name; })).toBe("done");
    expect(who).toBe("잠금시험");
  });

  it("없는 아이디는 셀 곳이 없어 잠김으로 답하지 않는다(아이디가 있는지 드러내지 않음)", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < LOGIN_LOCK_AT + 1; i++) expect(await verifyLogin("__t_none_xyz", "wrong")).toEqual({ ok: false, locked: false });
  });
});

describe("로그인 화면 글과 로그아웃 단추 (코드 검사)", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../src/app/login/actions.ts"), "utf8");
  it("잠기지 않은 실패는 아이디가 있든 없든 같은 글이고, 잠금 안내를 미리 적는다", () => {
    expect(src).toMatch(/r\.locked \? LOCKED_MSG : WRONG_MSG/);
    expect(src).toMatch(/WRONG_MSG = `아이디 또는 비밀번호가 맞지 않습니다\. 같은 아이디로 \$\{LOGIN_LOCK_AT\}번 연속으로 잘못 입력하면/);
  });
  it("로그아웃 단추는 하나이고(위 띠), 휴대폰 「전체」 메뉴에 따로 두지 않는다. 화면 이름은 「로그아웃」이다(2026-12-30 요청)", () => {
    const layout = fs.readFileSync(path.resolve(__dirname, "../src/app/(app)/layout.tsx"), "utf8");
    expect(layout.match(/<LogoutButton/g)).toHaveLength(1);
    expect(layout).toMatch(/<ActionForm action=\{logoutAction\}>\s*<LogoutButton>로그아웃<\/LogoutButton>/);
    expect(layout).not.toMatch(/모든 기기/);
    // 예전 기록과 같은 값으로 저장하고 화면에는 「로그아웃」으로 보인다(검색이 갈리지 않게)
    expect(ACTIONS).toContain(LOGOUT_ACTION);
    expect(actionLabel(LOGOUT_ACTION)).toBe("로그아웃");
    expect(ACTIONS.map(actionLabel).filter((a) => /기기/.test(a))).toEqual([]);
  });
});
