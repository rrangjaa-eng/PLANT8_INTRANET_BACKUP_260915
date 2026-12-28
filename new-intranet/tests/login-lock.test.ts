/**
 * 로그인 실패 잠금 (결정 2026-12-28 동시-22): 같은 아이디로 비밀번호를 5번 연달아 틀리면 잠기고, 관리팀이 직원현황에서 푼다.
 * 맞히면 셈이 0으로, 새 비밀번호를 정하면 잠금도 풀린다. 여러 기기에서 동시에 틀려도 횟수가 빠지지 않는다.
 * 모든 기기에서 로그아웃(동시-20)은 비밀번호 바꿀 때와 같은 로그인 끊기(cutSessions)를 쓴다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool } from "@/lib/db";
import { insertMember, LOGIN_LOCK_AT, lockedLogins, setPassword, unlockLogin, verifyLogin } from "@/lib/repo/members";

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
    // 꼭 잠기는 횟수만큼 한꺼번에: 더 많이 보내면 먼저 끝난 다섯 번이 잠근 뒤 들어온 것은 규칙대로 세지 않아 횟수가 그때그때 다르다
    await Promise.all(Array.from({ length: LOGIN_LOCK_AT }, () => verifyLogin(ID, "wrong")));
    const s = await state();
    expect(s?.fail_count).toBe(LOGIN_LOCK_AT);
    expect(s?.locked_at).not.toBeNull();
  });

  it("새 비밀번호를 정하면(직원현황·내정보수정·복구 명령이 모두 쓰는 setPassword) 잠금이 풀린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await state())?.locked_at).not.toBeNull();
    await setPassword(ID, "new-pass-22");
    expect(await state()).toMatchObject({ fail_count: 0, locked_at: null });
    expect((await verifyLogin(ID, "new-pass-22")).ok).toBe(true);
  });

  it("없는 아이디는 셀 곳이 없어 잠김으로 답하지 않는다(아이디가 있는지 드러내지 않음)", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < LOGIN_LOCK_AT + 1; i++) expect(await verifyLogin("__t_none_xyz", "wrong")).toEqual({ ok: false, locked: false });
  });
});

describe("로그인 화면 글과 모든 기기 로그아웃 (코드 검사)", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../src/app/login/actions.ts"), "utf8");
  it("잠기지 않은 실패는 아이디가 있든 없든 같은 글이고, 잠금 안내를 미리 적는다", () => {
    expect(src).toMatch(/r\.locked \? LOCKED_MSG : WRONG_MSG/);
    expect(src).toMatch(/WRONG_MSG = `아이디 또는 비밀번호가 맞지 않습니다\. 같은 아이디로 \$\{LOGIN_LOCK_AT\}번 연달아 틀리면/);
  });
  it("모든 기기에서 로그아웃은 로그인한 사람의 로그인을 모두 끊고 기록을 남긴다", () => {
    const body = src.slice(src.indexOf("export async function logoutAllAction"));
    expect(body).toMatch(/requireUser\(\)/);
    // 끊기와 기록은 한 트랜잭션에서
    expect(body).toMatch(/tx\(async \(c\) => \{\s*await cutSessions\(me\.neo_id, c\);\s*await audit\([^;]*, c\);/);
    expect(body).toMatch(/모든 기기 로그아웃/);
    expect(fs.readFileSync(path.resolve(__dirname, "../src/app/(app)/layout.tsx"), "utf8")).toMatch(/action=\{logoutAllAction\}/);
  });
});
