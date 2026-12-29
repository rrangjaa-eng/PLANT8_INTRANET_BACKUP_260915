import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

// 다른 DB 시험과 같이 로컬 접속 정보를 읽는다
import { one, pool, rows } from "@/lib/db";
import { canSeeCardUse } from "@/lib/rules";
import { kindOf, kindSql } from "@/lib/repo/cards";
import { canLogin, canSeeProject, isAdminTeam, isCeo, isCommon, leaderKeyForSubteam, roleOf, roleTeam, sameName, teamName, teamOfSubteam, type Member } from "@/lib/roles";
import { leaderIdForSubteam } from "@/lib/repo/members";
import { tightOf, tightSql } from "@/lib/sort";
import { activeSql, adminTeamSql, ceoTeamSql, commonSql, deptSql, isLeaderSql, leaderIdSql, leaderKeySql, memberSeesProjectSql, roleTeamSql, sameIdSql, seeCardWhere, seeProjectWhere, teamNameSql } from "@/lib/roleSql";

type P = { pro_num: number; team: string | null; subteam: string | null; common_project: string | null };

// 목록(SQL)과 한 건 판단(roles.ts)이 같은 답을 내는지 실제 자료 전부로 맞춰 본다
describe("권한 규칙: roles.ts 와 roleSql.ts 가 같은 답", () => {
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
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
      const r = await one<{ k: string; a: number; c: number; d: string }>(
        `SELECT ${leaderKeySql("x.t")} k, ${adminTeamSql("x.t")} a, ${ceoTeamSql("x.t")} c, ${deptSql("x.t")} d FROM (SELECT ? AS t) x`, [name],
      );
      const me = { neo_subteam: name } as Member;
      expect(r?.k, name).toBe(leaderKeyForSubteam(name));
      expect(Number(r?.a) === 1, name).toBe(isAdminTeam(me) && name.trim() !== "");
      expect(Number(r?.c) === 1, name).toBe(isCeo(me));
      expect(r?.d, name).toBe(teamOfSubteam(name));
    }
    const auth = await rows<{ neo_id: string | null; neo_auth: number | null; ok: number }>(
      `SELECT neo_id, neo_auth, ${activeSql("")} ok FROM fone_member
       UNION ALL SELECT x.neo_id, x.neo_auth, ${activeSql("x.")} FROM (SELECT 'a' neo_id, NULL neo_auth UNION SELECT 'a', 0 UNION SELECT 'a', 1 UNION SELECT NULL, 1 UNION SELECT ' ', 1) x`);
    for (const r of auth) expect(Number(r.ok) === 1, JSON.stringify(r)).toBe(canLogin(r) && !!r.neo_id?.trim());
  });

  it("팀장 판단·팀장 찾기: SQL(isLeaderSql·leaderIdSql) = roles.roleOf·members.leaderIdForSubteam", async (ctx) => {
    if (!up) return ctx.skip();
    const list = await rows<Member & { l: number }>(`SELECT w.*, ${isLeaderSql("w.")} l FROM fone_member w`);
    for (const m of list) expect(Number(m.l) === 1, m.neo_id).toBe(roleOf(m).leader);
    // 옛 자료에 섞여 있을 수 있는 모양(공백·옛 팀 이름·다른 팀 값)도 같은 답인지 본다
    const odd: [string, string][] = [[" 기획1팀", "기획1팀 "], ["기획1팀", "기획2팀"], ["경영관리", "admin"], ["관리팀", "관리팀"], ["", ""], ["대표", "ceo"]];
    for (const [sub, mgr] of odd) {
      const r = await one<{ l: number }>(`SELECT ${isLeaderSql("w.")} l FROM (SELECT ? AS neo_subteam, ? AS neo_manager) w`, [sub, mgr]);
      expect(Number(r?.l) === 1, `${sub}/${mgr}`).toBe(roleOf({ neo_subteam: sub, neo_manager: mgr }).leader);
    }
    const teams = [...new Set(list.map((m) => m.neo_subteam ?? "")), " 기획1팀 ", "경영관리", "", "없는팀"];
    for (const t of teams) {
      const r = await one<{ id: string | null }>(`SELECT ${leaderIdSql("x.t")} id FROM (SELECT ? AS t) x`, [t]);
      expect(r?.id ?? null, t).toBe(await leaderIdForSubteam(t));
    }
  });

  it("법인카드 열람: 직원마다 SQL(seeCardWhere)로 거른 목록 = canSeeCardUse 로 거른 목록", async (ctx) => {
    if (!up) return ctx.skip();
    const members = await rows<Member>("SELECT * FROM fone_member");
    const cards = await rows<{ num: number; writeID: string | null; neo_subteam: string | null; pro_num: number | null; subteam: string | null; common_project: string | null }>(
      "SELECT A.num, A.writeID, A.neo_subteam, B.pro_num, B.subteam, B.common_project FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num");
    expect(cards.length).toBeGreaterThan(0);
    for (const me of members) {
      const see = seeCardWhere("A.", "B.", me);
      const bySql = new Set((await rows<{ num: number }>(
        `SELECT A.num FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num${see ? ` WHERE ${see.sql}` : ""}`, see?.params ?? [])).map((r) => r.num));
      const byTs = new Set(cards.filter((c) => canSeeCardUse(me, c, c.pro_num != null ? c : null)).map((c) => c.num));
      expect([...bySql].sort(), me.neo_id).toEqual([...byTs].sort());
    }
  });

  it("띄어쓰기를 지우는 글자가 JS(tightOf)와 SQL(tightSql)에서 같다 (얇은 빈칸 등 모든 공백 글자)", async (ctx) => {
    if (!up) return ctx.skip();
    const odd: number[] = [];
    for (let c = 1; c < 0xffff; c++) if (/\s|\p{Z}|\p{Cf}|\p{Cc}/u.test(String.fromCharCode(c))) odd.push(c);
    for (const c of odd) {
      const v = `가${String.fromCharCode(c)}나`;
      const r = await one<{ t: string }>(`SELECT ${tightSql("x.t")} t FROM (SELECT ? AS t) x`, [v]);
      expect(r?.t, c.toString(16)).toBe(tightOf(v));
    }
  });
  it("앞뒤 빈칸으로 지우는 글자가 JS(teamName = trim)와 SQL(teamNameSql)에서 같다 (탭·줄바꿈·전각·NBSP 포함)", async (ctx) => {
    if (!up) return ctx.skip();
    // JS trim 이 지우는 글자 = /\s/ 에 맞는 글자 전부. 그 밖의 몇 글자(폭 없는 빈칸 등)는 둘 다 남겨야 한다
    const spaces: string[] = [];
    for (let c = 0; c <= 0xffff; c++) if (/\s/.test(String.fromCharCode(c))) spaces.push(String.fromCharCode(c));
    expect(spaces.length).toBeGreaterThan(20);
    for (const ch of [...spaces, "\u200b", "\u180e", "_", "."]) {
      const v = `${ch}기획 1팀${ch}`;
      const r = await one<{ t: string }>(`SELECT ${teamNameSql("x.t")} t FROM (SELECT ? AS t) x`, [v]);
      expect(r?.t, `U+${ch.charCodeAt(0).toString(16)}`).toBe(teamName(v));
    }
  });

  it("대소문자·빈칸·옛 이름이 섞인 팀·역할·공통 칸도 SQL 과 roles.ts 가 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const odd: [string, string][] = [
      ["관리팀", "ADMIN"], ["관리팀", " Admin\t"], ["대표", "CEO"], ["Brand", "brand"], ["\t기획1팀", "기획1팀\u3000"], ["경영관리", "admin"], ["brand ", "Brand"],
    ];
    for (const [sub, mgr] of odd) {
      const r = await one<{ l: number; k: string; t: string }>(
        `SELECT ${isLeaderSql("w.")} l, ${leaderKeySql("w.neo_subteam")} k, ${roleTeamSql("w.neo_subteam")} t FROM (SELECT ? AS neo_subteam, ? AS neo_manager) w`, [sub, mgr]);
      expect(Number(r?.l) === 1, `${sub}/${mgr}`).toBe(roleOf({ neo_subteam: sub, neo_manager: mgr }).leader);
      expect(sameName(r?.k, leaderKeyForSubteam(sub)), sub).toBe(true);
      expect(sameName(r?.t, roleTeam(sub)), sub).toBe(true);
    }
    for (const c of ["common", "Common", " COMMON\t", "공통", "", null]) {
      const r = await one<{ c: number }>(`SELECT ${commonSql("x.c")} c FROM (SELECT ? AS c) x`, [c]);
      expect(Number(r?.c) === 1, String(c)).toBe(isCommon(c));
    }
    for (const [a, b] of [["kim", " kim"], ["Kim", "kim\t"], ["kim", "kimm"], ["", " "]]) {
      const r = await one<{ s: number }>(`SELECT ${sameIdSql("x.a", "x.b")} s FROM (SELECT ? AS a, ? AS b) x`, [a, b]);
      expect(Number(r?.s) === 1, `${a}/${b}`).toBe(sameName(a, b));
    }
  });

  it("카드 구분: kindSql = kindOf (예전 이름·공백·행사 사용 모두)", async (ctx) => {
    if (!up) return ctx.skip();
    const seen = (await rows<{ g: string | null }>("SELECT DISTINCT gubun g FROM CARD_USED")).map((r) => r.g);
    for (const g of [...seen, "야근식대(일반관리비)", " 접대비 ", "일반관리비", "행사관련 사용내역", "", null]) {
      const r = await one<{ k: string }>(`SELECT ${kindSql("x.g")} k FROM (SELECT ? AS g) x`, [g]);
      expect(r?.k, String(g)).toBe(kindOf(g));
    }
  });
});
