/**
 * DB 를 되살리는 동안 서버 동작과 서버 켜기(5차 검토 60). 표시 DB 를 실제로 만들어 놓고 본다.
 *  - 전환 중에도 되는 일(전환 예약·취소·확인함)도 되살리는 동안은 받지 않는다: 저장해도 되살린 자료에 덮여 사라진다.
 *  - 로그아웃은 이 기기만 된다. DB 에는 적지 않는다(되살리기가 끝나면 모두의 로그인이 끊긴다).
 *  - 로그인은 된다(보기만 하려면 필요). 다만 DB 에는 아무것도 적지 않고, 5번 틀리면 서버 기억으로 막는다.
 *  - 새로 켜진 서버는 되살리는 동안 표를 건드리지 않는다.
 * 전환 예약·취소가 화면이 본 그 예약에만 닿는지(5차 검토 47)도 여기서 함께 본다.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const at = vi.hoisted(() => ({ started: [] as number[], me: null as unknown, noCookie: false, ended: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => {
    throw new Moved(u);
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Moved) throw e;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({
  requireUser: async () => at.me,
  requireAdminTeam: async () => at.me,
  currentUser: async () => at.me,
  startSession: async (no: number) => {
    if (at.noCookie) throw new Error("로그인을 내주지 못함");
    at.started.push(no);
  },
  endSession: async () => void at.ended++,
  endedBy: async () => "",
}));

import { exec, one, pool, rows } from "@/lib/db";
import { dbUp } from "./dbUp";
import { ackOldInput, cancelCutover, cutoverSeen, getCutover, noteSyncState, requestCutover } from "@/lib/cutover";
import { HOLD_SUFFIX, RESTORE_HOLD_MSG } from "@/lib/restoreHold";
import { insertMember, LOGIN_LOCK_AT } from "@/lib/repo/members";
import { loginAction, logoutAction } from "@/app/login/actions";
import { ackOldInputAction, cancelCutoverAction, requestCutoverAction } from "@/app/(app)/settings/sync/actions";
import { applySchemaOnStart } from "@/instrumentation-node";
import { schemaFiles } from "@/lib/schema";
import { SECRETS_OK } from "@/lib/settings";
import { reqCut, TEST_REF } from "./cutover-req";

const ID = "__t_hold", PASS = "right-pass-1", BY = { neo_id: "__t", neo_name: "시험" };
let up = false, db = "";
let cut: Record<string, unknown> | undefined, sync: Record<string, unknown> | undefined;
const mark = (suffix: string, on: boolean) => exec(on ? `CREATE DATABASE \`${db}${suffix}\`` : `DROP DATABASE IF EXISTS \`${db}${suffix}\``);
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const moved = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(Moved);
  return decodeURIComponent((e as Moved).url.replaceAll("+", " "));
};
async function clean() {
  for (const t of ["app_member_auth", "app_session_cut", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [ID]);
  // 로그인 기록이 남으면 「쓴 아이디」라 다음 시험 때 같은 아이디로 등록되지 않는다
  await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ID]);
}
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  db = (await one<{ d: string }>("SELECT DATABASE() d"))!.d;
  cut = await one("SELECT * FROM app_cutover WHERE id = 1");
  sync = await one("SELECT * FROM app_sync_state WHERE id = 1");
  await clean();
  await insertMember({ neo_id: ID, neo_name: "되살리기시험", neo_team: "", neo_subteam: "__t팀", neo_manager: "", neo_auth: 1, neo_mail: "" }, PASS);
  at.me = await one("SELECT * FROM fone_member WHERE neo_id = ?", [ID]);
});
beforeEach(async () => {
  if (!up) return;
  await exec("DELETE FROM app_cutover");
  await mark(HOLD_SUFFIX, false);
  at.started = [];
  at.noCookie = false;
  at.ended = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(async () => {
  if (up) {
    await mark(HOLD_SUFFIX, false);
    await clean();
    await exec("DELETE FROM app_cutover");
    if (cut) await exec("INSERT INTO app_cutover SET ?", [cut]);
    await exec("DELETE FROM app_sync_state");
    if (sync) await exec("INSERT INTO app_sync_state SET ?", [sync]);
  }
  await pool().end();
});

describe("전환 예약·취소는 화면이 본 그 예약에만 (로컬 DB)", () => {
  it("취소하고 새로 잡은 예약은 옛 화면이 취소하지 못한다(같은 초에 다시 잡아도)", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await reqCut(BY)).toBeNull();
    const old = cutoverSeen(await getCutover());
    expect(await cancelCutover(old)).toBeNull();
    expect(await reqCut(BY)).toBeNull();
    const now = cutoverSeen(await getCutover());
    expect(now).not.toBe(old);
    expect(await moved(cancelCutoverAction(fd({ seen: old })))).toContain("상태가 바뀌었습니다");
    for (const bad of [old, "", "requested"]) expect(await cancelCutover(bad)).not.toBeNull();
    expect(cutoverSeen(await getCutover())).toBe(now);
    expect(await cancelCutover(now)).toBeNull();
    expect((await getCutover())?.status).toBe("canceled");
  });
  it("그사이 예약했다 취소했으면 옛 화면의 예약을 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await noteSyncState(TEST_REF, null);
    const old = cutoverSeen(await getCutover());
    expect(await reqCut(BY)).toBeNull();
    expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
    expect(await requestCutover(BY, TEST_REF, old)).toContain("상태가 바뀌었습니다");
    expect((await getCutover())?.status).toBe("canceled");
  });
  it("예약·취소의 변경 기록을 못 적으면 예약·취소도 되돌아간다", async (ctx) => {
    if (!up) return ctx.skip();
    await noteSyncState(TEST_REF, null);
    const fail = async () => { throw new Error("기록 실패"); };
    const at = cutoverSeen(await getCutover());
    await expect(requestCutover(BY, TEST_REF, at, undefined, fail)).rejects.toThrow("기록 실패");
    expect(cutoverSeen(await getCutover())).toBe(at);
    expect(await reqCut(BY)).toBeNull();
    const seen = cutoverSeen(await getCutover());
    await expect(cancelCutover(seen, fail)).rejects.toThrow("기록 실패");
    expect((await getCutover())?.status).toBe("requested");
    expect(await cancelCutover(seen)).toBeNull();
  });
});

describe("로그인 (로컬 DB)", () => {
  it("비밀번호를 확인한 뒤 로그인을 내주지 못했을 때 「저장했습니다」라고 하지 않는다: 로그인 기록은 직원이 저장한 것이 아니다", async (ctx) => {
    if (!up) return ctx.skip();
    at.noCookie = true;
    const url = await moved(loginAction(fd({ id: ID, pass: PASS })));
    expect(url).toContain("error=");
    expect(url).not.toMatch(/저장했습니다|일부만/);
  });
});

describe("되살리는 동안 서버 동작 (로컬 DB)", () => {
  /** 되살리는 동안 바뀌면 안 되는 것 전부 */
  const state = async () => JSON.stringify([
    await rows("SELECT * FROM app_cutover"), await rows("SELECT * FROM app_sync_state"),
    await rows("SELECT * FROM app_member_auth WHERE neo_id = ?", [ID]), await rows("SELECT * FROM app_session_cut WHERE neo_id = ?", [ID]),
    await one("SELECT COUNT(*) n, MAX(id) m FROM app_audit_log"),
  ]);
  it("전환 중에도 되는 저장까지 모두 거절하고 아무것도 바꾸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await reqCut(BY)).toBeNull();
    const seen = cutoverSeen(await getCutover());
    await mark(HOLD_SUFFIX, true);
    const before = await state();
    for (const p of [
      () => cancelCutoverAction(fd({ seen })),
      () => requestCutoverAction(fd({ confirm: "전환", dump_ref: TEST_REF, seen })),
      () => ackOldInputAction(fd({ ref: "a" })),
    ]) expect(await moved(p())).toContain(RESTORE_HOLD_MSG);
    // 로그아웃은 막지 않되(공용 PC) 다른 기기는 끊지 못했다고 알린다
    expect(await moved(logoutAction())).toBe("/login?expired=here");
    expect(at.ended).toBe(1);
    expect(await state()).toBe(before);
    // 풀리면 다시 된다(전환 예약 중에도 취소는 되는 원래 규칙)
    await mark(HOLD_SUFFIX, false);
    expect(await moved(cancelCutoverAction(fd({ seen })))).toContain("취소했습니다");
    expect(await ackOldInput("없는 자료", "시험")).toBe("changed");
  });
  it("로그인은 되지만 DB 에 아무것도 적지 않고, 5번 틀리면 되살리는 동안 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    await mark(HOLD_SUFFIX, true);
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const login = (pass: string) => moved(loginAction(fd({ id: ID, pass })));
    const before = await state();
    expect(await login(PASS)).toBe("/projects");
    expect(at.started).toHaveLength(1);
    for (let i = 0; i < LOGIN_LOCK_AT - 1; i++) expect(await login("wrong")).toContain("맞지 않습니다");
    expect(await login("wrong")).toContain("되살리는 중에");
    expect(await login(PASS)).toContain("되살리는 중에"); // 맞는 비밀번호도 막는다
    expect(at.started).toHaveLength(1);
    expect(await state()).toBe(before);
    // 끝나면 DB 의 셈만 본다
    await mark(HOLD_SUFFIX, false);
    expect(await login(PASS)).toBe("/projects");
    expect(await state()).not.toBe(before);
  });
});

describe("되살리는 도중 새로 켜진 서버 (로컬 DB)", () => {
  it("되살리는 동안에는 표를 맞추지 않고 건너뛰었다고 남긴다. 풀린 뒤에는 맞춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const log = vi.spyOn(console, "log").mockReturnValue(undefined);
    /** 이번에 켜며 남긴 글: 표 맞추기를 건너뛰었나, 끝까지 갔나(비밀 칸 확인은 맨 끝에 한다) */
    const start = async () => {
      log.mockClear();
      await applySchemaOnStart();
      const said = log.mock.calls.map((c) => String(c[0]));
      return { skipped: said.some((m) => m.includes("표 맞추기를 건너뜁니다")), end: said.includes(SECRETS_OK) };
    };
    await start();
    // 표 맞추기가 돌았는지: 지문을 비워 두면 표 맞추기가 다시 채운다
    const file = schemaFiles().find((f) => f.file !== "000_app_migration.sql")!.file;
    const sha = async () => (await one<{ sha: string | null }>("SELECT sha FROM app_migration WHERE file = ?", [file]))!.sha;
    await exec("UPDATE app_migration SET sha = NULL WHERE file = ?", [file]);
    await mark(HOLD_SUFFIX, true);
    expect(await start()).toEqual({ skipped: true, end: false });
    expect(await sha()).toBeNull();
    // 표는 되살리기 스크립트가 따로 맞춘다(deploy/common.sh migrate_db). 풀린 뒤 켜진 서버는 여느 때처럼 스스로 맞춘다
    await mark(HOLD_SUFFIX, false);
    expect(await start()).toEqual({ skipped: false, end: true });
    expect(await sha()).toBeTruthy();
  });
  it("표 맞추기가 실패하면 서버를 멈춘다(덜 맞춘 채 켜지지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const log = vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.stubEnv("SQL_DIR", path.join(os.tmpdir(), "__없는_sql_폴더"));
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); });
    await expect(applySchemaOnStart()).rejects.toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
    expect(log.mock.calls.flat()).not.toContain(SECRETS_OK);
  });
  it("더할 표가 있는 새 버전은 켜지지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sql-hold-"));
    fs.cpSync("sql", dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "999_t_hold.sql"), "SELECT 1;");
    vi.stubEnv("SQL_DIR", dir);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); });
    await mark(HOLD_SUFFIX, true);
    await expect(applySchemaOnStart()).rejects.toThrow("exit");
    expect(await one("SELECT 1 FROM app_migration WHERE file = '999_t_hold.sql'")).toBeUndefined();
    fs.rmSync(dir, { recursive: true });
  });
});
