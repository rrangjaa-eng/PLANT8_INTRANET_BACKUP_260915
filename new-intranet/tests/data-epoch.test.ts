/**
 * 자료 판(src/lib/dataEpoch.ts): 전환·되살리기로 자료가 통째로 바뀌기 전에 연 화면의 저장은 받지 않는다(같은 번호가 다른 자료다).
 * 시험용 DB 에 필요한 표만 만들어 돌린다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import fs from "node:fs";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
const req = vi.hoisted(() => ({ h: {} as Record<string, string>, me: null as { neo_no: number; neo_id: string; neo_name: string } | null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/payments/1000005", ...req.h }) }));
vi.mock("@/lib/session", () => ({ currentUser: async () => req.me }));
import { connectionOptions, exec, one, pool } from "@/lib/db";
import { reply, run } from "@/lib/action";
import { cancelCutover, cutoverSeen, finishCutover, getCutover } from "@/lib/cutover";
import { dataEpoch, OLD_DATA } from "@/lib/dataEpoch";
import { EPOCH_HEADER, WHO_HEADER, withEpoch } from "@/lib/dataEpochHeader";
import { cutAllSessions, cutSessions } from "@/lib/repo/members";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const DB = "__t_epoch";
process.env.DB_NAME = DB;
let admin: mysql.Connection | undefined;
let up = false;

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await admin.query(`CREATE DATABASE \`${DB}\` DEFAULT CHARACTER SET utf8mb4`);
  for (const t of ["app_cutover", "app_save_running", "app_saver", "app_session_cut"]) await admin.query(`CREATE TABLE \`${DB}\`.${t} LIKE \`${SRC}\`.${t}`);
});
afterAll(async () => {
  if (!up) return;
  await pool().end();
  await admin!.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await admin!.end();
});
beforeEach(async () => {
  if (!up) return;
  await exec("DELETE FROM app_cutover");
  await exec("DELETE FROM app_session_cut");
  await exec("INSERT INTO app_cutover (id, status) VALUES (1, 'canceled')");
  req.h = {};
  req.me = null;
});

/** 진행 중이던 전환이 끝난 모습(끝내기는 진행 중일 때만 된다) */
const finish = async (ok: boolean, msg: string) => { await exec("UPDATE app_cutover SET status = 'running'"); await finishCutover(ok, msg); };
/** 그 판에서 연 화면이 저장 함수를 부른다 */
const from = (epoch: string | null) => (req.h = { "next-action": "x", ...(epoch === null ? {} : { [EPOCH_HEADER]: epoch }) });
const save = async () => {
  let ran = false;
  const r = await reply([], async () => { ran = true; return { ok: true, msg: "저장" }; });
  return { ran, msg: r.msg };
};
const OK = { ran: true, msg: "저장" }, NO = { ran: false, msg: OLD_DATA };

describe("자료 판", () => {
  it("전환이 끝나면 그 전에 연 화면의 저장을 받지 않고, 새로 연 화면은 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await dataEpoch();
    from(before);
    expect(await save()).toEqual(OK);
    await finish(true, "끝");
    expect(await save()).toEqual(NO);
    // 거절한 저장도 진행 중 표시를 남기지 않는다
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running"))!.n)).toBe(0);
    from(await dataEpoch());
    expect(await save()).toEqual(OK);
  });
  it("DB 를 되살린 뒤에도 같다. 직원 한 명의 로그인을 끊은 것은 자료가 바뀐 것이 아니다", async (ctx) => {
    if (!up) return ctx.skip();
    from(await dataEpoch());
    await cutSessions("someone");
    expect(await save()).toEqual(OK);
    await cutAllSessions();
    expect(await save()).toEqual(NO);
  });
  it("예약 취소와, 자료를 바꾸지 못한 전환은 열어 둔 화면을 막지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    from(await dataEpoch());
    await exec("UPDATE app_cutover SET status = 'requested'");
    expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
    expect(await save()).toEqual(OK);
    await finish(false, "못 함");
    expect(await save()).toEqual(OK);
  });
  it("판을 보내지 않는 화면(옛 버전)은 자료가 바뀐 적이 없을 때만 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    from(null);
    expect(await save()).toEqual(OK);
    await finish(true, "끝");
    expect(await save()).toEqual(NO);
    // 화면이 켜지기 전에 브라우저가 스스로 보낸 폼은 막 연 화면이다
    req.h = {};
    expect(await save()).toEqual(OK);
  });
  it("폼 저장은 있던 화면(같은 번호의 다른 자료)이 아니라 목록으로 보낸다", async (ctx) => {
    if (!up) return ctx.skip();
    from(await dataEpoch());
    await finish(true, "끝");
    let ran = false;
    const e = await run(new FormData(), async () => { ran = true; }).catch((x) => x as { digest?: string });
    expect(ran).toBe(false);
    expect(decodeURIComponent((e as { digest: string }).digest)).toMatch(/;\/projects\?error=/);
  });
});

describe("다른 직원이 연 화면", () => {
  const seen = (who?: string) => (req.h = { "next-action": "x", [EPOCH_HEADER]: ".0", ...(who === undefined ? {} : { [WHO_HEADER]: who }) });
  it("다른 탭에서 다른 직원으로 로그인했으면 앞 직원이 열어 둔 화면의 저장을 받지 않고 새로 읽게 한다. 같은 직원·번호를 모르는 화면은 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    req.me = { neo_no: 11, neo_id: "b", neo_name: "나직원" };
    for (const who of ["11", undefined]) { seen(who); expect(await save()).toEqual(OK); }
    seen("10");
    let ran = false;
    const fn = async () => { ran = true; return { ok: true, msg: "" }; };
    expect(await reply([], fn)).toMatchObject({ ok: false, stale: true, msg: expect.stringMatching(/^다른 직원이 열어 둔 화면이라 저장하지 않았습니다.*나직원/) });
    for (const opts of [{}, { duringCutover: true }]) {
      const e = await run(new FormData(), fn, "/payments", opts).catch((x) => x as { digest?: string });
      expect(decodeURIComponent((e as { digest: string }).digest)).toMatch(/;\/projects\?error=다른 직원이 열어 둔/);
    }
    expect(ran).toBe(false);
    // 로그인은 직원을 바꾸는 일이라 받는다
    expect(await run(new FormData(), async () => "들어감", "/login", { duringCutover: true, duringRestore: true })).toBe("들어감");
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running"))!.n)).toBe(0);
  });
});

describe("화면이 판을 붙이는 곳", () => {
  it("이 사이트로 가는 요청에만 붙이고, 있던 머리글과 보낼 내용은 그대로 둔다", async () => {
    const seen: [string, RequestInit | undefined][] = [];
    const f = withEpoch((async (u: string, i?: RequestInit) => { seen.push([String(u), i]); return new Response(); }) as typeof fetch, "7.0", "http://h.test");
    await f("/payments/1", { method: "POST", headers: { "Next-Action": "a" }, body: "b" });
    await f("https://other.test/x");
    const h = new Headers(seen[0][1]!.headers);
    expect([h.get(EPOCH_HEADER), h.get("next-action"), seen[0][1]!.method, seen[0][1]!.body]).toEqual(["7.0", "a", "POST", "b"]);
    expect(seen[1][1]).toBeUndefined();
    expect(h.has(WHO_HEADER)).toBe(false);
    let who = "10";
    const g = withEpoch((async (u: string, i?: RequestInit) => { seen.push([String(u), i]); return new Response(); }) as typeof fetch, "7.0", "http://h.test", () => who);
    await g("/a");
    who = "11";
    await g("/a");
    expect(seen.slice(2).map(([, i]) => new Headers(i!.headers).get(WHO_HEADER))).toEqual(["10", "11"]);
  });
  it("저장 함수가 있는 모든 화면의 틀이 판과 직원을 준다", () => {
    expect(fs.readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain("<DataEpoch value={epoch} who={String(me.neo_no)} />");
    // 틀 밖의 저장 함수는 로그인·로그아웃뿐이다(자료 번호를 보내지 않는다)
    const out = fs.readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith("actions.ts") && !p.startsWith("(app)/"));
    expect(out).toEqual(["login/actions.ts"]);
  });
});
