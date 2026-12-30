/** DB 를 되살린 뒤 하는 일(scripts/afterRestore.ts): 돌아온 로그인·전환 예약·가져오기 기준이 그대로 이어지지 않는다 */
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, nowKst, one, pool, rows } from "@/lib/db";
import { getCutover, type Cutover } from "@/lib/cutover";
import { copyDbs, liveDb, syncDbs } from "@/lib/afterCutover";
import { cutSessions, getSessionMember } from "@/lib/repo/members";
import { oldTablesWhole, pendingSchema } from "@/lib/schema";
import { afterRestore, RESTORED_BROKEN, RESTORED_CANCEL } from "../scripts/afterRestore";

describe("되살린 뒤 하던 일 끊기 (로컬 DB)", () => {
  let up = false, was: Cutover | null = null, base = "", stage = "", had: string[] = [];
  const put = (status: string, fromBroken = 0) =>
    exec("INSERT INTO app_cutover (id, status, from_broken) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE status = VALUES(status), from_broken = VALUES(from_broken), message = NULL", [status, fromBroken]);
  const made = async () => (await rows<{ n: string }>("SELECT SCHEMA_NAME n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?, ?)", [base, stage])).map((r) => r.n);
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    was = await getCutover();
    ({ base, stage } = syncDbs(await liveDb()));
    had = await made();
  });
  afterAll(async () => {
    if (up) {
      await exec("DELETE FROM app_session_cut WHERE neo_id = '*'");
      await exec("DELETE FROM app_cutover WHERE id = 1");
      if (was) await exec(`INSERT INTO app_cutover (${Object.keys(was).join(", ")}, id) VALUES (${Object.keys(was).map(() => "?").join(", ")}, 1)`.replace(", id)", ")").replace(", 1)", ")"), Object.values(was) as never);
    }
    await pool().end();
  });

  it("모든 직원의 로그인을 끊는다. 직원별로 더 늦게 끊은 것이 있으면 그것을 따른다", async (ctx) => {
    if (!up) return ctx.skip();
    const m = (await one<{ neo_no: number; neo_id: string }>("SELECT neo_no, neo_id FROM fone_member LIMIT 1"))!;
    const own = await one<{ cut_at: number }>("SELECT cut_at FROM app_session_cut WHERE neo_id = ?", [m.neo_id]);
    const t0 = Math.floor(Date.now() / 1000);
    await afterRestore(() => undefined);
    expect(Number((await getSessionMember(m.neo_no))!.cut_at)).toBeGreaterThanOrEqual(t0);
    await exec("UPDATE app_session_cut SET cut_at = 5 WHERE neo_id = '*'");
    await cutSessions(m.neo_id);
    expect(Number((await getSessionMember(m.neo_no))!.cut_at)).toBeGreaterThanOrEqual(t0);
    await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [m.neo_id]);
    expect(Number((await getSessionMember(m.neo_no))!.cut_at)).toBe(5);
    if (own) await exec("INSERT INTO app_session_cut (neo_id, cut_at) VALUES (?, ?)", [m.neo_id, own.cut_at]);
  });

  it("떨어진 증빙을 지울 날은 되살린 때부터 다시 세고, 이미 닫은 증빙은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = "2020-01-01 00:00:00";
    const file = async (key: string, unlinked: string | null, purged: string | null) =>
      (await exec("INSERT INTO app_file (obj_key, name, mime, bytes, crc32, kind, by_no, by_id, by_name, uploaded_at, unlinked_at, purged_at) VALUES (?, 'a.pdf', 'application/pdf', 1, 1, '기타', 1, '__t_restore', 't', ?, ?, ?)", [key, old, unlinked, purged])).insertId;
    const ids = [await file("__t/1", old, null), await file("__t/2", old, old), await file("__t/3", null, null)];
    try {
      const t0 = nowKst();
      await afterRestore(() => undefined);
      const [loose, closed, on] = await rows<{ u: string | null }>("SELECT unlinked_at u FROM app_file WHERE id IN (?,?,?) ORDER BY id", ids);
      expect(loose.u! >= t0).toBe(true);
      expect([closed.u, on.u]).toEqual([old, null]);
    } finally {
      await exec("DELETE FROM app_file WHERE by_id = '__t_restore'");
    }
  });

  it("돌아온 전환 예약은 취소로, 자료를 바꾸던 도중이면 멈춤으로 바꾼다. 끝난 전환은 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [from, half, to, msg] of [
      ["requested", 0, "canceled", RESTORED_CANCEL], ["requested", 1, "broken", RESTORED_BROKEN], ["running", 0, "broken", RESTORED_BROKEN], ["done", 0, "done", null], ["broken", 0, "broken", null],
    ] as const) {
      await put(from, half);
      await afterRestore(() => undefined);
      expect([from, half, (await getCutover())!.status, (await getCutover())!.message]).toEqual([from, half, to, msg]);
    }
  });

  it("전환이 자료를 바꾸던 도중으로 되살렸는데 새 표가 더 있어도: 새 표를 맞추고 전환을 「멈춤」으로 두며, 반쯤 들어온 옛 표로는 아무것도 만들지 않는다", async (ctx) => {
    if (!up || had.length) return ctx.skip();
    const FILE = "074_save_running.sql"; // 있어도 다시 돌 수 있는 파일(CREATE TABLE IF NOT EXISTS)
    const migrate = (...args: string[]) => spawnSync("npx", ["tsx", "scripts/migrate.ts", ...args], { env: process.env, encoding: "utf8" });
    const no = Number((await exec("INSERT INTO fone_member (neo_id, neo_name, neo_pass, neo_auth) VALUES ('__t_half', '시험', 'plain-pass', 1)")).insertId);
    try {
      for (const [st, half] of [["running", 0], ["requested", 1], ["broken", 0]] as const) {
        await exec("DELETE FROM app_migration WHERE file = ?", [FILE]);
        await put(st, half);
        // 두 번 돌려도(--release 되풀이) 같다
        for (let i = 0; i < 2; i++) {
          const r = migrate("--after-restore");
          expect([st, r.status], r.stdout + r.stderr).toEqual([st, 0]);
          expect(r.stdout).not.toContain("비밀번호 해시 생성");
          expect([st, (await getCutover())!.status, await oldTablesWhole(pool()), await pendingSchema(pool())]).toEqual([st, "broken", false, []]);
        }
        expect(await one("SELECT 1 FROM app_member_auth WHERE neo_id = '__t_half'")).toBeUndefined();
      }
      // 되살린 것이 아니면 도는 전환을 「멈춤」으로 바꾸지 않고, 갈아 끼우는 중인 옛 표도 건드리지 않는다
      await put("running");
      const plain = migrate();
      expect([plain.status, (await getCutover())!.status], plain.stderr).toEqual([0, "running"]);
      expect(await one("SELECT 1 FROM app_member_auth WHERE neo_id = '__t_half'")).toBeUndefined();
    } finally {
      await exec("DELETE FROM fone_member WHERE neo_no = ?", [no]);
      await exec("INSERT IGNORE INTO app_migration (file, applied_at) VALUES (?, NOW())", [FILE]);
    }
  }, 120_000);

  it("정리를 마친 뒤 그 전 시각으로 되살리면 예전 비밀번호 지문·적어 둔 업체 이름이 비고 정리를 마친 때가 되돌아온다. 전환이 끝나지 않은 자료면 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const sh = (fn: string) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout;
    const TABLES = ["app_cutover_pass", "app_partner_account_keep"];
    // 원래 든 것이 있으면 건드리지 않는다
    for (const t of TABLES) if (await one(`SELECT 1 FROM ${t} LIMIT 1`)) return ctx.skip();
    if (await one("SELECT 1 FROM app_partner_info WHERE com_name IS NOT NULL OR has_base = 1 LIMIT 1")) return ctx.skip();
    const st = await one<{ old_input_sig: string | null }>("SELECT old_input_sig FROM app_sync_state WHERE id = 1");
    const c = await pool().getConnection();
    const closed = async () => (await rows<Record<string, string>>(sh("closed_query"))).map((r) => Object.values(r)[0]);
    const T = "2027-02-01 10:00:00";
    const FIN = "2027-01-01 09:00:00";
    const put1 = async (status: string, fin = FIN) => {
      await put(status);
      await exec("UPDATE app_cutover SET closed_at = NULL, finished_at = ? WHERE id = 1", [fin]);
      await exec("INSERT IGNORE INTO app_cutover_pass (neo_id, pass_sha) VALUES ('__t_closed', REPEAT('a', 64))");
      await exec("INSERT IGNORE INTO app_partner_account_keep (partner_num, com_name, updated_at) VALUES (-77, '시험', '2026-12-29 00:00:00')");
      await exec("INSERT INTO app_partner_info (partner_num, com_name, has_base, updated_at) VALUES (-77, '시험', 1, '2026-12-29 00:00:00') ON DUPLICATE KEY UPDATE com_name = '시험', has_base = 1");
      await exec("UPDATE app_sync_state SET old_input_sig = 'sig' WHERE id = 1");
    };
    const left = async () => [
      ...(await Promise.all(TABLES.map(async (t) => (await rows(`SELECT 1 FROM ${t}`)).length))),
      (await one<{ com_name: string | null }>("SELECT com_name FROM app_partner_info WHERE partner_num = -77"))!.com_name,
      (await one<{ old_input_sig: string | null }>("SELECT old_input_sig FROM app_sync_state WHERE id = 1"))?.old_input_sig ?? null,
      await closed(),
    ];
    const run = async () => { for (const q of sh(`closed_sql '${FIN}' '${T}'`).split(";\n").map((x) => x.trim()).filter(Boolean)) await c.query(q); };
    try {
      await put1("done");
      expect(await closed()).toEqual([`done|${FIN}|`, "끝"]);
      for (let i = 0; i < 2; i++) {
        await run();
        expect(await left()).toEqual([0, 0, null, null, [`done|${FIN}|${T}`, "끝"]]);
      }
      // 끝나지 않은 전환은 다시 할 때 지문·적어 둔 업체 이름을 쓴다
      await put1("broken");
      await run();
      expect(await left()).toEqual([1, 1, "시험", st ? "sig" : null, [`broken|${FIN}|`, "끝"]]);
      // 다시 한 다른 전환은 아직 정리하지 않은 것이다
      await put1("done", "2027-03-05 09:00:00");
      await run();
      expect(await left()).toEqual([1, 1, "시험", st ? "sig" : null, ["done|2027-03-05 09:00:00|", "끝"]]);
    } finally {
      c.release();
      await exec("DELETE FROM app_cutover_pass WHERE neo_id = '__t_closed'");
      await exec("DELETE FROM app_partner_account_keep WHERE partner_num = -77");
      await exec("DELETE FROM app_partner_info WHERE partner_num = -77");
      if (st) await exec("UPDATE app_sync_state SET old_input_sig = ? WHERE id = 1", [st.old_input_sig]);
    }
  });

  it("가져오기의 견줄 기준과 전환에 쓴 자료를 지워 다음 회차가 다시 만들게 한다", async (ctx) => {
    if (!up || had.length) return ctx.skip();
    // 표를 옮기다 끊긴 임시 DB 도 지운다(예전 비밀번호·계좌가 들어 있을 수 있다). 전환 직후 사진과 예전 쪽 새 자료는 남긴다
    const live = await liveDb(), { snapshot, oldInput } = syncDbs(live), all = copyDbs(live);
    const there = async () => (await rows<{ n: string }>("SELECT SCHEMA_NAME n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?)", [all])).map((r) => r.n);
    if ((await there()).length) return ctx.skip();
    try {
      for (const n of all) await exec(`CREATE DATABASE \`${n}\``);
      await afterRestore(() => undefined);
      expect(await made()).toEqual([]);
      expect((await there()).sort()).toEqual([snapshot, oldInput].sort());
    } finally {
      for (const n of all) await exec(`DROP DATABASE IF EXISTS \`${n}\``);
    }
  });
});
