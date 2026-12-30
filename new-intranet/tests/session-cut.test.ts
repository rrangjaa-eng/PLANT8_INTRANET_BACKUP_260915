/**
 * 로그인 끊기(members.cutSessions)와 로그인(login/actions)이 겹칠 때: 끊기 전에 비밀번호를 확인한 로그인은 같은 초에 받았어도, 쿠키를 나중에 받았어도 통하지 않는다.
 * 계정 복구 명령이 저장 관문을 지나는지도 여기서 본다. 로컬 DB 의 시험 직원만 쓰고 지운다.
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const jar = vi.hoisted(() => ({ v: undefined as string | undefined, who: "", slow: null as null | (() => Promise<void>), blocked: false, left: 0 }));
class Moved extends Error {}
const went = vi.hoisted(() => ({ to: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-p8-path": "/login", ...(jar.who ? { [WHO_HEADER]: jar.who } : {}) }),
  cookies: async () => ({ get: () => (jar.v ? { value: jar.v } : undefined), set: (_n: string, v: string) => void (jar.v = v), delete: () => void (jar.v = undefined) }),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { went.to = u; throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("@/lib/audit", async (orig) => ({ ...(await orig<typeof import("@/lib/audit")>()), pruneAudit: async () => undefined }));
vi.mock("@/lib/saveGate", async (orig) => ({ ...(await orig<typeof import("@/lib/saveGate")>()), enterSave: async () => (jar.blocked ? null : async () => void jar.left++) }));
vi.mock("bcryptjs", async (orig) => {
  const real = (await orig<{ default: typeof import("bcryptjs") }>()).default;
  // 비밀번호 확인이 끝난 바로 뒤에 다른 일이 끼어드는 것을 흉내 낸다
  return { default: { ...real, compare: async (a: string, b: string) => { const ok = await real.compare(a, b); const f = jar.slow; jar.slow = null; await f?.(); return ok; } } };
});
import { SignJWT } from "jose";
import { DB_LIMITS, exec, isUndone, one, pool, tx, txGone } from "@/lib/db";
import { listAudit } from "@/lib/audit";
import { dbUp } from "./dbUp";
import { likeText } from "./likeStart";
import { currentUser } from "@/lib/session";
import { loginAction, logoutAction } from "@/app/login/actions";
import { WHO_HEADER } from "@/lib/dataEpochHeader";
import { actionLabel, LOGOUT_ACTION } from "@/lib/auditLabels";
import { cutAllSessions, cutSessions, getMemberById, insertMember, sessionCut, setPassword } from "@/lib/repo/members";
import { recoverInGate } from "../scripts/recover-admin";

const ID = "__t_cut";
process.env.SESSION_SECRET = "s".repeat(40);
let up = false;
let no = 0;
const wipe = async () => {
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [ID]);
  await exec("DELETE FROM app_session_cut WHERE neo_id = '*'");
  await exec("DELETE FROM app_audit_log WHERE actor_id = ? OR title LIKE ?", [ID, `%${likeText(`(${ID})`)}%`]);
};
const login = async (pass: string) => {
  jar.v = undefined;
  const fd = new FormData();
  fd.set("id", ID); fd.set("pass", pass);
  await loginAction(fd).catch((e) => { if (!(e instanceof Moved)) throw e; });
};
const oldCookie = async (iat: number) => {
  jar.v = await new SignJWT({ no }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(iat).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.SESSION_SECRET));
};
beforeAll(async () => { up = await dbUp(); });
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  jar.who = ""; jar.slow = null; jar.blocked = false; jar.left = 0;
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
    jar.slow = async () => void (await setPassword(ID, "second-pass-2"));
    await login("first-pass-1");
    expect(jar.v).toBeUndefined(); // 옛 비밀번호로 견준 것이라 쿠키부터 내주지 않는다(members.loginOn)
    // 비밀번호는 그대로인데 로그인만 끊겼으면(다른 기기에서 로그아웃) 견주기 전에 읽은 판이라 통하지 않는다
    jar.slow = async () => void (await cutSessions(ID));
    await login("second-pass-2");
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

describe("로그아웃: 내 아이디로 로그인한 모든 기기에서 나간다(2026-12-30 요청)", () => {
  const logout = async () => {
    went.to = "";
    await logoutAction().catch((e) => { if (!(e instanceof Moved)) throw e; });
    return went.to;
  };
  const logs = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_audit_log WHERE actor_id = ? AND action = ?", [ID, LOGOUT_ACTION]))?.n);
  /** 다른 기기에서 로그인해 둔 쿠키 */
  const other = async () => { await login("first-pass-1"); return jar.v; };
  const works = async (v: string | undefined) => { jar.v = v; return !!(await currentUser()); };

  it("한 기기에서 누르면 다른 기기의 로그인도 통하지 않고 기록이 한 줄 남는다. 다시 로그인하면 여러 기기에서 쓸 수 있다", async () => {
    const phone = await other();
    await login("first-pass-1");
    expect(await logout()).toBe("/login");
    expect([jar.v, await works(phone), await logs()]).toEqual([undefined, false, 1]);
    // 끊긴 휴대폰에서 다시 누르면 새로 끊거나 적지 않는다: 그 뒤 새로 한 로그인이 있을 수 있어 확실하다고 하지 않는다
    const cut = await sessionCut(ID);
    jar.v = phone;
    expect([await logout(), await sessionCut(ID), await logs()]).toEqual(["/login?expired=here", cut, 1]);
    const a = await other(), b = await other();
    expect([await works(a), await works(b)]).toEqual([true, true]);
  });
  it("다른 기기를 끊지 못해도 이 기기에서는 나가고, 이 기기만 나갔다고 알린다", async () => {
    const phone = await other();
    // 다른 직원이 열어 둔 화면에서 눌렀다: 지금 로그인한 직원의 다른 기기는 건드리지 않는다
    await login("first-pass-1");
    jar.who = String(no + 1);
    expect([await logout(), jar.v, await works(phone), await logs()]).toEqual(["/login?expired=here", undefined, true, 0]);
    jar.who = "";
    // 이 기기의 유지 시간이 지났다: 나중에 로그인한 다른 기기는 남아 있다
    jar.v = await new SignJWT({ no, cut: await sessionCut(ID) }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(1000).setExpirationTime(1000 + 24 * 3600).sign(new TextEncoder().encode(process.env.SESSION_SECRET));
    expect([await logout(), jar.v, await works(phone)]).toEqual(["/login?expired=here", undefined, true]);
    // 끊는 저장이 실패했다
    await login("first-pass-1");
    await exec("RENAME TABLE app_session_cut TO app_session_cut_off");
    const to = await logout().finally(() => exec("RENAME TABLE app_session_cut_off TO app_session_cut"));
    expect([to, jar.v, await works(phone)]).toEqual(["/login?expired=here", undefined, true]);
  });
  it("DB 가 답하지 않으면 몇 초만 기다리고 이 기기에서 나간다. 그 뒤 새로 한 로그인을 늦은 끊기가 끊지 않는다", async () => {
    await cutSessions(ID); // 잠글 줄이 있게 한다
    const phone = await other();
    await login("first-pass-1");
    const cut = await sessionCut(ID);
    const c = await pool().getConnection();
    await c.beginTransaction();
    await c.query("SELECT * FROM app_session_cut WHERE neo_id = ? FOR UPDATE", [ID]);
    const at = Date.now();
    const to = await logout();
    const took = Date.now() - at;
    expect([to, jar.v, took < 6000]).toEqual(["/login?expired=here", undefined, true]);
    await c.rollback();
    c.release();
    const again = await other();
    await new Promise((r) => setTimeout(r, 700)); // 늦은 끊기가 잠금을 얻고 끝날 때까지
    expect([await works(again), await works(phone), await sessionCut(ID), await logs()]).toEqual([true, true, cut, 0]);
  }, 20000);
  it("비밀번호를 바꾸는 저장과 겹쳐도 같은 차례(직원 → 로그인 끊기)로 기다려 교착이 나지 않는다", async () => {
    await other();
    const c = await pool().getConnection();
    await c.beginTransaction();
    await c.query("SELECT neo_no FROM fone_member WHERE neo_no = ? FOR UPDATE", [no]);
    const out = logout();
    await new Promise((r) => setTimeout(r, 500));
    // 직원 줄을 기다리는 동안 로그인 끊기 줄을 쥐고 있지 않다(쥐고 있으면 여기서 교착이 난다)
    await setPassword(ID, "third-pass-3", c);
    await c.commit();
    c.release();
    expect([await out, await logs()]).toEqual(["/login", 1]);
  });
  it("끊기와 기록은 한 트랜잭션이고, 변경 기록의 「작업」 정렬은 화면 이름 차례다", async () => {
    const src = fs.readFileSync("src/app/login/actions.ts", "utf8");
    expect(src).toMatch(/await tx\(async \(c\) => \{\s*await holdMemberRow\(me\.neo_no, c\);[^\n]*\n\s*await cutSessions\(me\.neo_id, c\);\s*await audit\(me, \{[^\n]*\}, c\);[^;]*if \(wait\.over\) throw [^\n]*\n\s*\}\);/);
    for (const a of ["로그인", LOGOUT_ACTION, "반려", "승인"]) await exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title) VALUES ('2026-12-30 00:00:00', ?, 'login', ?, '정렬')", [ID, a]);
    const { list } = await listAudit({ actor: ID, q: "정렬" }, 0, 10, { key: "action", dir: "asc" });
    expect(list.map((r) => actionLabel(r.action))).toEqual(["로그아웃", "로그인", "반려", "승인"]);
  });
});

describe("답이 없는 DB 연결", () => {
  it("한도를 넘긴 연결은 버려, 다음 질의와 되돌리기가 그 뒤에 줄을 서지 않는다", async () => {
    const lim = DB_LIMITS as { queryMs: number }, was = lim.queryMs;
    lim.queryMs = 300;
    const at = Date.now();
    try {
      await expect(one("SELECT SLEEP(4) s")).rejects.toMatchObject({ code: "PROTOCOL_SEQUENCE_TIMEOUT" });
      expect((await one<{ n: number }>("SELECT 1 n"))?.n).toBe(1);
      const e = await tx((c) => one("SELECT SLEEP(4) s", [], c)).catch((x: { code: string }) => x) as { code: string };
      expect([e.code, isUndone(e), txGone(e)]).toEqual(["PROTOCOL_SEQUENCE_TIMEOUT", true, true]);
      expect(Date.now() - at).toBeLessThan(2500);
    } finally { lim.queryMs = was; }
  });
});

describe("모든 직원의 로그인 끊기(DB 를 되살릴 때)", () => {
  /** 복제본에서 돌리는 SQL(deploy/common.sh)을 그대로 돌린다 */
  const cutBySql = async () => {
    const sql = spawnSync("bash", ["-c", ". deploy/common.sh; cut_all_sql"], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout;
    for (const q of sql.split(/;\s*$/m).map((x) => x.trim()).filter(Boolean)) await exec(q);
  };
  const ways = { "되살릴 자료에 미리 적기": cutBySql, "되살린 뒤(afterRestore)": async () => void (await cutAllSessions()) };
  for (const [name, cutAll] of Object.entries(ways))
    it(`${name}: 끊기 전 로그인은 통하지 않고, 다시 로그인하면 화면이 열린다. 거듭 끊어도 같다`, async () => {
      for (const own of [false, true]) {
        if (own) await cutSessions(ID);
        for (let i = 0; i < 2; i++) {
          await login("first-pass-1");
          expect((await currentUser())?.neo_id).toBe(ID);
          await cutAll();
          expect(await currentUser()).toBeNull();
        }
        await login("first-pass-1");
        expect((await currentUser())?.neo_id).toBe(ID);
      }
    });
  it("되살릴 자료에 미리 적은 뒤 한 번 더 끊으면, 그사이 받은 로그인도 끊긴다", async () => {
    await cutBySql();
    await login("first-pass-1");
    await cutAllSessions();
    expect(await currentUser()).toBeNull();
  });
  it("모두 끊은 값이 웹의 시계보다 앞서 있어도 그 뒤의 비밀번호 변경·로그인 막기가 그 직원의 로그인을 끊는다", async () => {
    await exec("INSERT INTO app_session_cut (neo_id, cut_at) VALUES ('*', ?)", [Math.floor(Date.now() / 1000) + 60]);
    await login("first-pass-1");
    expect((await currentUser())?.neo_id).toBe(ID);
    await setPassword(ID, "second-pass-2");
    expect(await currentUser()).toBeNull();
    await login("second-pass-2");
    expect((await currentUser())?.neo_id).toBe(ID);
    await cutSessions(ID);
    expect(await currentUser()).toBeNull();
    await cutAllSessions();
    await login("second-pass-2");
    expect((await currentUser())?.neo_id).toBe(ID);
  });
  it("끊은 시각을 읽는 곳은 members.ts 의 cutSql 한 곳이다", () => {
    const files = ["src", "scripts"].flatMap((d) => (fs.readdirSync(d, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`));
    const reads = files.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/cut_at\b[^\n]*(FROM app_session_cut\b[^\n]*)/g)].map((m) => `${f}: ${m[1]}`)).sort();
    // 나머지 하나는 모두 끊기가 새 값을 정하려고 읽는 것(cutAllSessions)
    expect(reads).toEqual([expect.stringMatching(/members\.ts: FROM app_session_cut c WHERE/), expect.stringMatching(/members\.ts: FROM app_session_cut\) n/)]);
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
