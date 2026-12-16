import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 다른 DB 시험과 같이 로컬 접속 정보를 읽는다
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { one, pool, rows } from "@/lib/db";
import { canSeeProject, isAdminTeam, isCeo, leaderKeyForSubteam, type Member } from "@/lib/roles";
import { activeSql, adminTeamSql, ceoTeamSql, leaderKeySql, memberSeesProjectSql, seeProjectWhere } from "@/lib/roleSql";

type P = { pro_num: number; team: string | null; subteam: string | null; common_project: string | null };

// 목록(SQL)과 한 건 판단(roles.ts)이 같은 답을 내는지 실제 자료 전부로 맞춰 본다 (D-01)
describe("권한 규칙: roles.ts 와 roleSql.ts 가 같은 답", () => {
  let up = false;
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
  afterAll(async () => { await pool().end(); });

  it("프로젝트 열람: 직원마다 SQL로 거른 목록 = canSeeProject 로 거른 목록", async (ctx) => {
    if (!up) return ctx.skip();
    const members = await rows<Member>("SELECT * FROM fone_member");
    const projects = await rows<P>("SELECT pro_num, team, subteam, common_project FROM fone_project");
    expect(members.length).toBeGreaterThan(0);
    expect(projects.length).toBeGreaterThan(0);
    for (const me of members) {
      const see = seeProjectWhere("", me);
      const bySql = new Set(
        (await rows<{ pro_num: number }>(`SELECT pro_num FROM fone_project${see ? ` WHERE ${see.sql}` : ""}`, see?.params ?? [])).map((r) => r.pro_num),
      );
      const byTs = new Set(projects.filter((p) => canSeeProject(me, p)).map((p) => p.pro_num));
      expect([...bySql].sort(), me.neo_id).toEqual([...byTs].sort());
    }
  });

  it("직원↔프로젝트를 SQL끼리 비교해도 canSeeProject 와 같다 (등록자가 볼 수 없게 됨 판단)", async (ctx) => {
    if (!up) return ctx.skip();
    const pairs = await rows<Member & P & { ok: number }>(
      `SELECT w.*, p.pro_num, p.team, p.subteam, p.common_project, ${memberSeesProjectSql("w.", "p.")} AS ok
         FROM fone_member w JOIN fone_project p ON p.writeid = w.neo_id`,
    );
    expect(pairs.length).toBeGreaterThan(0);
    for (const r of pairs) expect(Number(r.ok) === 1, `${r.neo_id} ${r.pro_num}`).toBe(canSeeProject(r, r));
  });

  it("팀장 역할 값·관리팀·대표·로그인 가능 판단이 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const teams = ["기획1팀", " 기획2팀 ", "관리팀", "경영관리", "대표", "", "현재없음"];
    for (const name of teams) {
      const r = await one<{ k: string; a: number; c: number }>(
        `SELECT ${leaderKeySql("?")} k, ${adminTeamSql("?")} a, ${ceoTeamSql("?")} c`, [name, name, name, name, name, name],
      );
      const me = { neo_subteam: name } as Member;
      expect(r?.k, name).toBe(leaderKeyForSubteam(name));
      expect(Number(r?.a) === 1, name).toBe(isAdminTeam(me) && name.trim() !== "");
      expect(Number(r?.c) === 1, name).toBe(isCeo(me));
    }
    const auth = await rows<{ neo_auth: number | null; ok: number }>(`SELECT neo_auth, ${activeSql("")} ok FROM fone_member`);
    for (const r of auth) expect(Number(r.ok) === 1).toBe(r.neo_auth === null || Number(r.neo_auth) !== 0);
  });
});
