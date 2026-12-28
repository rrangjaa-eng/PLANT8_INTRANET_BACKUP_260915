/**
 * 로그인 끊기(members.cutSessions)와 로그인(login/actions)이 겹칠 때: 끊기 전에 비밀번호를 확인한 로그인은 같은 초에 받았어도, 쿠키를 나중에 받았어도 통하지 않는다.
 * 계정 복구 명령이 저장 관문을 지나는지도 여기서 본다. 로컬 DB 의 시험 직원만 쓰고 지운다.
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const jar = vi.hoisted(() => ({ v: undefined as string | undefined, slow: null as null | (() => Promise<void>), blocked: false, left: 0 }));
class Moved extends Error {}
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-p8-path": "/login" }),
  cookies: async () => ({ get: () => (jar.v ? { value: jar.v } : undefined), set: (_n: string, v: string) => void (jar.v = v), delete: () => void (jar.v = undefined) }),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("@/lib/audit", async (orig) => ({ ...(await orig<typeof import("@/lib/audit")>()), pruneAudit: async () => undefined }));
vi.mock("@/lib/saveGate", async (orig) => ({ ...(await orig<typeof import("@/lib/saveGate")>()), enterSave: async () => (jar.blocked ? null : async () => void jar.left++) }));
vi.mock("bcryptjs", async (orig) => {
  const real = (await orig<{ default: typeof import("bcryptjs") }>()).default;
  // 비밀번호 확인이 끝난 바로 뒤에 다른 일이 끼어드는 것을 흉내 낸다
  return { default: { ...real, compare: async (a: string, b: string) => { const ok = await real.compare(a, b); const f = jar.slow; jar.slow = null; await f?.(); return ok; } } };
});
import { SignJWT } from "jose";
import { exec, pool, one } from "@/lib/db";
import { dbUp } from "./dbUp";
import { currentUser } from "@/lib/session";
import { loginAction } from "@/app/login/actions";
import { cutSessions, getMemberById, insertMember, sessionCut, setPassword } from "@/lib/repo/members";
import { recoverInGate } from "../scripts/recover-admin";

const ID = "__t_cut";
process.env.SESSION_SECRET = "s".repeat(40);
let up = false;
let no = 0;
const wipe = async () => {
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [ID]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = ? OR title LIKE ?", [ID, `%(${ID})%`]);
};
const login = async (pass: string) => {
  jar.v = undefined;
  const fd = new FormData();
  fd.set("id", ID); fd.set("pass", pass); fd.set("narrow", "0");
  await loginAction(fd).catch((e) => { if (!(e instanceof Moved)) throw e; });
};
const oldCookie = async (iat: number) => {
  jar.v = await new SignJWT({ no }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(iat).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.SESSION_SECRET));
};
beforeAll(async () => { up = await dbUp(); });
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  jar.slow = null; jar.blocked = false; jar.left = 0;
  await wipe();
  no = (await insertMember({ neo_id: ID, neo_name: "시험", neo_team: "", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: "" }, "first-pass-1")).no;
});
afterAll(async () => { if (up) await wipe(); await pool().end(); });

describe("로그인 끊기", () => {
  it("끊기를 여러 번 해도 판이 늘 달라져, 같은 초에 받은 로그인도 끊긴다. 새로 로그인하면 통한다", async () => {
    await login("first-pass-1");
    expect((await currentUser())?.neo_id).toBe(ID);
    const was = await sessionCut(ID);
    await cutSessions(ID);
    expect(await sessionCut(ID)).toBeGreaterThan(was);
    expect(await currentUser()).toBeNull();
    await login("first-pass-1");
    expect((await currentUser())?.neo_id).toBe(ID);
  });
  it("비밀번호를 확인한 뒤 쿠키를 받기 전에 비밀번호가 바뀌거나 로그인이 막히면, 그 로그인은 통하지 않는다", async () => {
    jar.slow = () => setPassword(ID, "second-pass-2");
    await login("first-pass-1");
    expect(jar.v).toBeTruthy();
    expect(await currentUser()).toBeNull();
    jar.slow = async () => { await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_no = ?", [no]); await cutSessions(ID); };
    await login("second-pass-2");
    await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_no = ?", [no]);
    expect(await currentUser()).toBeNull();
  });
  it("이 규칙이 생기기 전에 받은 로그인은 끊은 시각 뒤에 받은 것만 통한다", async () => {
    const cut = await sessionCut(ID);
    await oldCookie(cut);
    expect(await currentUser()).toBeNull();
    await oldCookie(cut + 1);
    expect((await currentUser())?.neo_id).toBe(ID);
  });
});

describe("관리팀 계정 복구 명령", () => {
  it("저장 관문을 지난다: 막혀 있으면 아무것도 바꾸지 않고, 지났으면 성공하든 실패하든 끝났다고 적는다", async () => {
    jar.blocked = true;
    await expect(recoverInGate(ID, "recover-pass-1")).rejects.toThrow(/바뀐 것은 없습니다/);
    expect((await getMemberById(ID))?.neo_subteam).toBe("기획1팀");
    jar.blocked = false;
    await expect(recoverInGate(ID, "short")).rejects.toThrow(/8자/);
    expect(jar.left).toBe(1);
    await recoverInGate(ID, "recover-pass-1");
    expect(jar.left).toBe(2);
    expect((await one<{ s: string }>("SELECT neo_subteam s FROM fone_member WHERE neo_id = ?", [ID]))?.s).toBe("관리팀");
    // 명령은 관문을 지나는 이 함수로만 복구하고, 배포 전 표 바꾸기를 운영에 넣지 않는다
    const src = fs.readFileSync("scripts/recover-admin.ts", "utf8");
    expect(src.slice(src.indexOf("async function main"))).toMatch(/await recoverInGate\(/);
    expect(src).not.toContain("applyAppTables");
  });
  it("비밀번호 앞뒤 빈칸을 그대로 받는다", () => {
    const reads = fs.readFileSync("deploy/recover-admin.sh", "utf8").split("\n").filter((l) => /read .*-s/.test(l));
    expect(reads).toHaveLength(2);
    const r = spawnSync("bash", ["-c", `${reads.map((l) => l.replace(/;\s*echo\s*$/, "")).join("\n")}\nprintf '[%s][%s]' "$P1" "$P2"`], { input: " pass word \n pass word \n", encoding: "utf8" });
    expect(r.stdout).toBe("[ pass word ][ pass word ]");
  });
});
