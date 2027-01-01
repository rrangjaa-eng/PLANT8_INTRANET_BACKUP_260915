/**
 * 목록의 처음 화면과 검색 조건(보고서 5번부터 16번). 주소를 조건으로 읽는 곳은 listQuery.ts 하나이고,
 * 프로젝트·페이먼트의 처음 보일 해는 settingsRules.firstYear 하나다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dbUp } from "./dbUp";
import { exec } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { paymentQuery, projectQuery } from "@/lib/listQuery";
import { firstYear, firstYearText, readYear } from "@/lib/settingsRules";
import { kstYear } from "@/lib/dates";
import { countProjects, listProjects, projectTotals } from "@/lib/repo/projects";

const src = (p: string) => readFileSync(p, "utf8");
const who = (id: string, sub: string, over: Partial<Member> = {}): Member => ({ neo_no: 0, neo_id: id, neo_name: id, neo_team: "경영관리", neo_subteam: sub, neo_manager: "staff", neo_auth: 1, neo_mail: null, ...over });
const admin = who("__t_admin", "관리팀", { neo_manager: "admin" });
const staff = who("__nl_staff", "기획1팀", { neo_team: "기획실" });
const Y = kstYear();

let up = false;
beforeAll(async () => { up = await dbUp(); });

const wipe = async () => {
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num IN (SELECT pro_num FROM fone_project WHERE writeid = '__nl_staff')");
  await exec("DELETE FROM fone_project WHERE writeid = '__nl_staff'");
};
beforeEach(async () => { if (up) await wipe(); });
afterAll(async () => { if (up) await wipe(); });

/** 표에 한 줄 넣고 번호를 돌려준다 */
const insert = async (table: string, row: Record<string, unknown>) => Number(((await exec(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row))) as { insertId: number }).insertId);
const project = (year: number, ceo: string | null, over: Record<string, unknown> = {}) => insert("fone_project", {
  project_name: `[${String(year).slice(2)}999] __nl 행사`, writeid: staff.neo_id, team: "기획실", subteam: "기획1팀", client_kor: "__nl", client: "__nl",
  project_date: `${year}.03.01-${year}.03.02`, project_edate: `${year}-03-01`, confirm_ceo: ceo, project_appdate: `${year}-01-05 09:00:00`, ...over,
});

describe("5번: 처음 보일 해", () => {
  it("규칙은 한 곳이고, 프로젝트와 페이먼트가 같은 값으로 연다", () => {
    expect(firstYear(2027)).toBe("2027+");
    expect(firstYearText(2027)).toBe("2027 + 미완료 건");
    expect(readYear("2027+")).toEqual({ year: "2027", open: true });
    expect(readYear("2027")).toEqual({ year: "2027", open: false });
    for (const v of ["all", "", undefined, "20271", "2027++"]) expect(readYear(v), String(v)).toBeNull();
    expect(projectQuery(staff, {}).f.gyear).toBe(firstYear(Y));
    expect(paymentQuery({}).f.gyear).toBe(firstYear(Y));
    expect(projectQuery(staff, { writer: staff.neo_id }).f.gyear).toBe(firstYear(Y)); // 「내 등록」
  });
  it("행사일 기간·클라이언트 한 곳·결재 대기는 지금처럼 모든 해에서, 고른 해는 그 해만", () => {
    expect(projectQuery(admin, { start_date: "2026-01-01" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { client_id: "x" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { view: "turn" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { gyear: "2026" }).f.gyear).toBe("2026");
    expect(projectQuery(admin, { gyear: "" }).f.gyear).toBe("all");
  });
  it("지난 해 행사는 대표 승인이 안 끝났을 때만 함께 나오고, 목록·건수·합계가 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const now = await project(Y, "Y"), open = await project(Y - 1, "N"), blank = await project(Y - 2, null), done = await project(Y - 1, "Y");
    await insert("QUOTATION_LINE", { pro_num: open, quo_expect: 1000, quo_execute: 700 });
    await insert("QUOTATION_LINE", { pro_num: done, quo_expect: 50, quo_execute: 50 });
    for (const me of [admin, staff]) {
      const f = { ...projectQuery(me, {}).f, client: "__nl" };
      const { list, total } = await listProjects(f, me, 0, 100);
      expect(list.map((p) => p.pro_num).sort()).toEqual([now, open, blank].sort());
      expect(total).toBe(3);
      expect(await countProjects(f, me)).toBe(3);
      expect((await projectTotals(f, me, false)).expect).toBe(1000);
      expect((await listProjects({ ...f, gyear: String(Y) }, me, 0, 100)).list.map((p) => p.pro_num)).toEqual([now]);
    }
  });
});
