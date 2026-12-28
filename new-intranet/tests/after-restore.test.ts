/** DB 를 되살린 뒤 하는 일(scripts/afterRestore.ts): 돌아온 로그인·전환 예약·가져오기 기준이 그대로 이어지지 않는다 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { getCutover, type Cutover } from "@/lib/cutover";
import { liveDb, syncDbs } from "@/lib/afterCutover";
import { cutSessions, getSessionMember } from "@/lib/repo/members";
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

  it("가져오기의 견줄 기준과 전환에 쓴 자료를 지워 다음 회차가 다시 만들게 한다", async (ctx) => {
    if (!up || had.length) return ctx.skip();
    for (const n of [base, stage]) await exec(`CREATE DATABASE \`${n}\``);
    await afterRestore(() => undefined);
    expect(await made()).toEqual([]);
  });
});
