/**
 * 검색 조건 (검색·필터 전수조사에서 고친 것).
 * 규칙은 그대로 시험하고, 로컬 DB가 있으면 실제 목록 건수로도 확인한다. DB에 닿지 않으면 건너뛴다.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { one } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { sp } from "@/lib/form";
import { cmpYmd, parseYmd } from "@/lib/dates";
import { likeOf, looseOf, orderRange } from "@/lib/sort";
import { listProjects } from "@/lib/repo/projects";
import { cardWriterOptions, listCardUses } from "@/lib/repo/cards";
import { countPartners, listPartners } from "@/lib/repo/masters";
import { findForLedger, LEDGER_FIND_MAX } from "@/lib/repo/ledger";
import { yearSql } from "@/lib/repo/extraTables";

const admin: Member = { neo_no: 0, neo_id: "__t_admin", neo_name: "테스트관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };

describe("검색어 다듬기", () => {
  it("주소로 온 검색어는 앞뒤 빈칸을 뗀다", () => {
    expect(sp({ search: " Reserve  ", team: ["기획1팀 ", "x"], none: undefined })).toEqual({ search: "Reserve", team: "기획1팀", none: "" });
  });
  it("검색어 안의 % · _ · \\ 는 글자 그대로 찾는다", () => {
    expect(likeOf("AWS")).toBe("%AWS%");
    expect(likeOf(" AWS ")).toBe("%AWS%");
    expect(likeOf("50%")).toBe("%50\\%%");
    expect(likeOf("a_b")).toBe("%a\\_b%");
    expect(likeOf("a\\b")).toBe("%a\\\\b%");
  });
  it("띄어쓰기를 무시하고 찾을 때의 값: 빈칸을 모두 뗀다", () => {
    expect(looseOf(" LG  CNS ")).toBe("%LGCNS%");
    expect(looseOf("a_b %")).toBe("%a\\_b\\%%");
  });
  it("시작일·종료일을 거꾸로 넣으면 바꿔서 찾는다", () => {
    const a = parseYmd("2026-01-01");
    const b = parseYmd("2026-03-31");
    expect(orderRange(b, a, cmpYmd)).toEqual([a, b]);
    expect(orderRange(a, b, cmpYmd)).toEqual([a, b]);
    expect(orderRange(a, null, cmpYmd)).toEqual([a, null]);
    expect(orderRange(null, b, cmpYmd)).toEqual([null, b]);
  });
});

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
});
const n = async (sql: string, params: unknown[] = []) => Number((await one<{ n: number }>(sql, params))?.n ?? 0);

describe("실제 목록에서", () => {
  it("프로젝트: _ 나 % 만 적으면 그 글자가 든 행사명·장소·업체명만 나온다 (전부 나오지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    for (const ch of ["_", "%"]) {
      const want = await n("SELECT COUNT(*) n FROM fone_project p WHERE INSTR(project_name, ?) > 0 OR INSTR(project_place, ?) > 0 OR EXISTS (SELECT 1 FROM QUOTATION_LINE l WHERE l.pro_num = p.pro_num AND INSTR(l.quo_company, ?) > 0)", [ch, ch, ch]);
      expect((await listProjects({ gyear: "all", search: ch }, admin, 0, 1)).total).toBe(want);
    }
  });
  it("프로젝트: 클라이언트는 등록 당시 이름이 달라도 같은 클라이언트면 모두 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await one<{ partner_id: string; partner_name: string; n: number }>(
      `SELECT c.partner_id, c.partner_name, COUNT(*) n FROM fone_client c JOIN fone_project p ON p.client = c.partner_id
       WHERE TRIM(c.partner_name) <> '' GROUP BY c.partner_id, c.partner_name ORDER BY n DESC LIMIT 1`,
    );
    expect(c, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!c) return;
    const got = (await listProjects({ gyear: "all", client: c.partner_name }, admin, 0, 1)).total;
    expect(got).toBeGreaterThanOrEqual(Number(c.n));
  });
  it("프로젝트·법인카드: 기간을 거꾸로 넣어도 바로 넣은 것과 건수가 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = "2025-12-01";
    const b = "2026-02-28";
    const p1 = (await listProjects({ gyear: "all", start_date: a, end_date: b }, admin, 0, 1)).total;
    const p2 = (await listProjects({ gyear: "all", start_date: b, end_date: a }, admin, 0, 1)).total;
    expect(p2).toBe(p1);
    for (const date_type of ["used_date", "app_date"]) {
      const c1 = (await listCardUses({ date_type, start_date: a, end_date: b }, admin, 0, 1)).total;
      const c2 = (await listCardUses({ date_type, start_date: b, end_date: a }, admin, 0, 1)).total;
      expect(c2).toBe(c1);
    }
  });
  it("법인카드: 행사명은 프로젝트의 지금 이름으로도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ name: string; pro_num: number }>(
      `SELECT B.project_name name, B.pro_num FROM CARD_USED A JOIN fone_project B ON B.pro_num = A.event_num
       WHERE TRIM(B.project_name) <> '' AND TRIM(COALESCE(A.event_tit,'')) <> TRIM(B.project_name) LIMIT 1`,
    );
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const all = await n("SELECT COUNT(*) n FROM CARD_USED WHERE event_num = ?", [r.pro_num]);
    const { list, total } = await listCardUses({ search: r.name, event_num: String(r.pro_num) }, admin, 0, 1);
    expect(total).toBe(all);
    expect(list[0]?.project_name).toBe(r.name);
  });
  it("법인카드: 등록자로 거르면 그 사람이 등록한 내역만, 빠짐없이 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const names = await cardWriterOptions(admin);
    expect(names.length).toBeGreaterThan(1);
    const all = (await listCardUses({}, admin, 0, 1)).total;
    let sum = 0;
    for (const w of names) {
      const { list, total } = await listCardUses({ writer: w }, admin, 0, 5);
      expect(total, w).toBeGreaterThan(0);
      expect(list.every((c) => (c.writer ?? "").trim() === w), w).toBe(true);
      sum += total;
    }
    const blank = await n("SELECT COUNT(*) n FROM CARD_USED WHERE TRIM(COALESCE(writer, '')) = ''", []);
    expect(sum + blank).toBe(all);
  });
  it("프로젝트: 행사일이 없으면 프로젝트 번호 앞 두 자리의 해 목록에 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ pro_num: number; yy: string }>(
      `SELECT p.pro_num, SUBSTRING(TRIM(p.project_name), 2, 2) yy FROM fone_project p
       WHERE (p.project_edate IS NULL OR YEAR(p.project_edate) = 0) AND TRIM(p.project_name) REGEXP '^\\\\[[0-9]{5,}\\\\]'
         AND NOT EXISTS (SELECT 1 FROM app_project_carry c WHERE c.pro_num = p.pro_num AND c.to_year IS NOT NULL) LIMIT 1`,
    );
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const name = (await one<{ n: string }>("SELECT project_name n FROM fone_project WHERE pro_num = ?", [r.pro_num]))!.n;
    const inYear = await listProjects({ gyear: `20${r.yy}`, search: name }, admin, 0, 100);
    expect(inYear.list.some((p) => p.pro_num === r.pro_num)).toBe(true);
    const other = await listProjects({ gyear: `20${Number(r.yy) - 1}`, search: name }, admin, 0, 100);
    expect(other.list.some((p) => p.pro_num === r.pro_num)).toBe(false);
  });
  it("프로젝트: PO번호는 일부만 적어도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ po: string }>("SELECT TRIM(po_number) po FROM fone_project WHERE CHAR_LENGTH(TRIM(po_number)) >= 4 LIMIT 1");
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const whole = (await listProjects({ gyear: "all", po_number: r.po }, admin, 0, 1)).total;
    const part = (await listProjects({ gyear: "all", po_number: r.po.slice(1) }, admin, 0, 1)).total;
    expect(whole).toBeGreaterThan(0);
    expect(part).toBeGreaterThanOrEqual(whole);
  });
  it("프로젝트: 띄어쓰기가 달라도 같은 결과가 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ name: string }>("SELECT project_name name FROM fone_project WHERE TRIM(project_name) LIKE '%_ _%' ORDER BY pro_num DESC LIMIT 1");
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const word = r.name.replace(/^\s*\[\d+\]\s*/, "").trim().slice(0, 12);
    const a = (await listProjects({ gyear: "all", search: word }, admin, 0, 1)).total;
    const b = (await listProjects({ gyear: "all", search: word.replace(/\s+/g, "") }, admin, 0, 1)).total;
    const c = (await listProjects({ gyear: "all", search: word.split("").join(" ") }, admin, 0, 1)).total;
    expect(a).toBeGreaterThan(0);
    expect(b).toBe(a);
    expect(c).toBe(a);
  });
  it("법인카드: 업체·사용 내용과 사용자로 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ reason: string; user: string }>(
      "SELECT TRIM(used_reason) reason, TRIM(used_name) user FROM CARD_USED WHERE CHAR_LENGTH(TRIM(used_reason)) >= 2 AND TRIM(used_name) <> '' ORDER BY num DESC LIMIT 1",
    );
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const all = (await listCardUses({}, admin, 0, 1)).total;
    const byText = (await listCardUses({ text: r.reason }, admin, 0, 1)).total;
    const byUser = await n("SELECT COUNT(*) n FROM CARD_USED WHERE TRIM(used_name) = ?", [r.user]);
    expect(byText).toBeGreaterThan(0);
    expect(byText).toBeLessThanOrEqual(all);
    expect((await listCardUses({ user: r.user }, admin, 0, 1)).total).toBe(byUser);
    expect((await listCardUses({ text: r.reason, user: r.user }, admin, 0, 1)).total).toBeGreaterThan(0);
  });
  it("업체: 담당자 이름으로도 찾고, 목록과 건수가 맞는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ c: string }>("SELECT TRIM(contact_name) c FROM fone_partners WHERE CHAR_LENGTH(TRIM(contact_name)) >= 2 ORDER BY num DESC LIMIT 1");
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const list = await listPartners({ q: r.c }, 0, 5000);
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((p) => (p.contact_name ?? "").includes(r.c))).toBe(true);
    expect(await countPartners({ q: r.c })).toBe(list.length);
    expect(await countPartners({})).toBe(await n("SELECT COUNT(*) n FROM fone_partners"));
  });
  it("업체: 검색어 끝의 빈칸이 결과를 바꾸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await one<{ company: string }>("SELECT company FROM fone_partners WHERE CHAR_LENGTH(TRIM(company)) >= 2 LIMIT 1");
    expect(r, "시험에 쓸 자료를 찾지 못했습니다").toBeTruthy();
    if (!r) return;
    const word = r.company.trim().slice(0, 2);
    const a = await listPartners({ q: word }, 0, 1000);
    const b = await listPartners({ q: `${word} ` }, 0, 1000);
    expect(b.length).toBe(a.length);
    expect(a.length).toBeGreaterThan(0);
  });
  it("회계 원장: 넣을 프로젝트 찾기는 더 있는지 알 수 있게 한 건 더 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    // 1999년 프로젝트는 대조표에 이미 나오므로 찾기에는 나머지만 나온다
    const all = await n(`SELECT COUNT(*) n FROM fone_project p WHERE COALESCE(${yearSql("p.")}, 0) <> 1999`);
    const found = await findForLedger(1999, "");
    expect(found.length).toBe(Math.min(all, LEDGER_FIND_MAX + 1));
  });
});
