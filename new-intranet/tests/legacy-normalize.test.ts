/**
 * 전환 때 옛 값 정리(src/lib/legacyNormalize.ts): 섞인 모양(승인 칸은 CHAR(1)이라 소문자·빈 글자·NULL)이 한 모양이 되고, 읽는 규칙(yes·kindOf)의 답은 그대로이며,
 * 두 번째로 돌리면 바뀌는 것이 없는지. 로컬 DB의 한 트랜잭션 안에서 하고 되돌린다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { one, pool } from "@/lib/db";
import { yes } from "@/lib/flags";
import { readInvoices } from "@/lib/invoices";
import { normalizeLegacyValues } from "@/lib/legacyNormalize";
import { poOf } from "@/lib/po";
import { kindOf } from "@/lib/repo/cards";
import { canSeeProject, isCommon, roleOf, teamOfSubteam, type Member } from "@/lib/roles";
import { lineStatusOf, parseQuoNums } from "@/lib/rules";
import { eventEndIso, parseYmd, projectDateLines } from "@/lib/dates";

describe("전환 때 옛 값 정리 (로컬 DB)", () => {
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { await pool().end(); });

  it("승인 칸은 Y/N, 상태는 대문자, 카드 구분은 지금 이름 — 읽는 답은 같고 두 번째엔 0건", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const q = async <T,>(sql: string, p: unknown[] = []) => ((await c.query(sql, p))[0] as T[]);
      const pro = (await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 1"))[0];
      const pay = (await q<{ num: number }>("SELECT num FROM QUOTATION_PAYMENT ORDER BY num LIMIT 1"))[0];
      const card = (await q<{ num: number }>("SELECT num FROM CARD_USED ORDER BY num LIMIT 1"))[0];
      if (!pro || !pay || !card) return ctx.skip();

      const before = { m: "y", k: "Y", a: "", ce: null, rm: "y", ra: null, rc: " ", st: "r", g: " 야근식대(일반관리비) " };
      await c.query("UPDATE fone_project SET confirm_manager=?, confirm_kuckjang=?, confirm_admin=?, confirm_ceo=? WHERE pro_num=?", [before.m, before.k, before.a, before.ce, pro.pro_num]);
      await c.query("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER=?, REQ_ADMIN=?, REQ_CEO=?, PAY_STATUS=? WHERE num=?", [before.rm, before.ra, before.rc, before.st, pay.num]);
      await c.query("UPDATE CARD_USED SET gubun=? WHERE num=?", [before.g, card.num]);

      const r = await normalizeLegacyValues(c);
      expect(r.yn).toBeGreaterThanOrEqual(6);
      expect(r.payStatus).toBeGreaterThanOrEqual(1);
      expect(r.cardKind).toBeGreaterThanOrEqual(1);

      const p = (await q<Record<string, string>>("SELECT confirm_manager m, confirm_kuckjang k, confirm_admin a, confirm_ceo ce FROM fone_project WHERE pro_num=?", [pro.pro_num]))[0];
      expect(p).toEqual({ m: "Y", k: "Y", a: "N", ce: "N" });
      expect([p.m, p.k, p.a, p.ce].map(yes)).toEqual([before.m, before.k, before.a, before.ce].map(yes));
      const y = (await q<Record<string, string>>("SELECT REQ_MANAGER rm, REQ_ADMIN ra, REQ_CEO rc, PAY_STATUS st FROM QUOTATION_PAYMENT WHERE num=?", [pay.num]))[0];
      expect(y).toEqual({ rm: "Y", ra: "N", rc: "N", st: "R" });
      const g = (await q<{ gubun: string }>("SELECT gubun FROM CARD_USED WHERE num=?", [card.num]))[0].gubun;
      expect(g).toBe("일반관리비");
      expect(kindOf(g)).toBe(kindOf(before.g));

      expect(await normalizeLegacyValues(c)).toMatchObject({ yn: 0, payStatus: 0, cardKind: 0 });
    } finally {
      await c.rollback();
      c.release();
    }
  });

  it("줄 없이 합계만 있는 계산서는 그 합계 한 줄로 적고(합계·화면 답은 그대로), 두 번째엔 0건", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const q = async <T,>(sql: string, p: unknown[] = []) => ((await c.query(sql, p))[0] as T[]);
      const pros = await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 2");
      if (pros.length < 2) return ctx.skip();
      const [a, b] = pros.map((p) => p.pro_num);
      await c.query("UPDATE fone_project SET invoice_money=?, invoice_date=?, invoice_price=? WHERE pro_num=?", ["[]", '["2026-03-02"]', 1703790, a]);
      await c.query("UPDATE fone_project SET invoice_money=NULL, invoice_date=NULL, invoice_price=0 WHERE pro_num=?", [b]);
      const of = async (n: number) => (await q<{ invoice_money: string | null; invoice_date: string | null; invoice_price: number }>(
        "SELECT invoice_money, invoice_date, invoice_price FROM fone_project WHERE pro_num=?", [n]))[0];
      const before = readInvoices(await of(a));
      expect(before.fromTotal).toBe(true);

      const r = await normalizeLegacyValues(c);
      expect(r.invoice).toBeGreaterThanOrEqual(1);
      const after = await of(a);
      expect(after).toMatchObject({ invoice_money: '["1,703,790"]', invoice_date: '["2026-03-02"]', invoice_price: 1703790 });
      expect(readInvoices(after)).toMatchObject({ items: before.items, fromTotal: false });
      expect(await of(b)).toEqual({ invoice_money: null, invoice_date: null, invoice_price: 0 });
      expect((await normalizeLegacyValues(c)).invoice).toBe(0);
    } finally {
      await c.rollback();
      c.release();
    }
  });

  it("줄 상태·공통·PO·팀·국·결재 역할·아이디·줄 번호도 한 모양이 되고, 읽는 답(roleOf·canSeeProject·lineStatusOf·isCommon·yes·parseQuoNums)은 그대로, 두 번째엔 0건", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const q = async <T,>(sql: string, p: unknown[] = []) => ((await c.query(sql, p))[0] as T[]);
      const pro = (await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 1"))[0];
      const pay = (await q<{ num: number }>("SELECT num FROM QUOTATION_PAYMENT ORDER BY num LIMIT 1"))[0];
      const lines = await q<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE card_num IS NULL ORDER BY num LIMIT 2");
      const mem = (await q<{ neo_no: number }>("SELECT neo_no FROM fone_member ORDER BY neo_no LIMIT 1"))[0];
      if (!pro || !pay || lines.length < 2 || !mem) return ctx.skip();
      const TEAMS = ["대표", "관리팀", "기획1팀", "Brand"];

      await c.query("UPDATE fone_project SET common_project=?, po_gbn=?, subteam=?, team=?, writeid=? WHERE pro_num=?", [" Common\t", "y ", "\tbrand", "경영관리", " kim", pro.pro_num]);
      await c.query("UPDATE QUOTATION_LINE SET pay_status=? WHERE num=?", ["페이먼트", lines[0].num]);
      await c.query("UPDATE QUOTATION_LINE SET pay_status=NULL WHERE num=?", [lines[1].num]);
      await c.query("UPDATE QUOTATION_PAYMENT SET quo_num=?, pay_wirteid=? WHERE num=?", [" 12, 13 ,", "kim\t", pay.num]);
      await c.query("UPDATE fone_member SET neo_subteam=?, neo_manager=?, neo_team=? WHERE neo_no=?", ["경영관리 ", " ADMIN", "기획실", mem.neo_no]);
      const proOf = async () => (await q<{ subteam: string; team: string; common_project: string; po_gbn: string; writeid: string }>(
        "SELECT subteam, team, common_project, po_gbn, writeid FROM fone_project WHERE pro_num=?", [pro.pro_num]))[0];
      const memOf = async () => (await q<Member>("SELECT * FROM fone_member WHERE neo_no=?", [mem.neo_no]))[0];
      const lineOf = async () => (await q<{ pay_status: string | null; quo_execute: number | null }>(`SELECT pay_status, quo_execute FROM QUOTATION_LINE WHERE num IN (?, ?) ORDER BY num`, [lines[0].num, lines[1].num]));
      const payOf = async () => (await q<{ quo_num: string; pay_wirteid: string }>("SELECT quo_num, pay_wirteid FROM QUOTATION_PAYMENT WHERE num=?", [pay.num]))[0];
      const staff = { neo_subteam: "Brand", neo_manager: "" } as Member;
      const answers = async () => {
        const p = await proOf(), m = await memOf();
        return {
          common: isCommon(p.common_project), po: yes(p.po_gbn), see: canSeeProject(staff, p), dept: teamOfSubteam(p.subteam),
          role: roleOf(m), lines: (await lineOf()).map((l) => lineStatusOf(l)), quo: parseQuoNums((await payOf()).quo_num),
        };
      };
      const before = await answers();

      const r = await normalizeLegacyValues(c, TEAMS);
      expect(r.lineStatus).toBeGreaterThanOrEqual(2);
      for (const k of ["common", "team", "leader", "dept", "id", "quoNum"] as const) expect(r[k], k).toBeGreaterThanOrEqual(1);
      expect(await answers()).toEqual(before);
      expect(await proOf()).toEqual({ subteam: "Brand", team: "기획실", common_project: "common", po_gbn: "Y", writeid: "kim" });
      expect((await lineOf()).map((l) => l.pay_status)).toEqual(["페이먼트등록", "페이먼트등록"]);
      expect(await payOf()).toEqual({ quo_num: "12,13", pay_wirteid: "kim" });
      const m = await memOf();
      expect([m.neo_subteam, m.neo_manager, m.neo_team]).toEqual(["관리팀", "admin", "경영관리"]);

      // 두 번째엔 바뀌는 것이 없다 (실제 옛 자료 전체에서도)
      expect(Object.values(await normalizeLegacyValues(c, TEAMS)).every((n) => n === 0)).toBe(true);
    } finally {
      await c.rollback();
      c.release();
    }
  }, 60_000);
  it("PO 번호가 있는데 「없음」인 옛 값은 화면(poOf)과 같게 「있음」이 되고 번호의 앞뒤 빈칸이 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const q = async <T,>(sql: string, p: unknown[] = []) => ((await c.query(sql, p))[0] as T[]);
      const ids = (await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 5")).map((p) => p.pro_num);
      if (ids.length < 5) return ctx.skip();
      const raw: [string | null, string | null][] = [["N", "KA-1"], [null, " KA-2\u3000"], ["y", ""], ["N", " \t"], [null, null]];
      for (const [i, [g, n]] of raw.entries()) await c.query("UPDATE fone_project SET po_gbn=?, po_number=? WHERE pro_num=?", [g, n, ids[i]]);
      await normalizeLegacyValues(c);
      const got = await q<{ po_gbn: string; po_number: string | null }>("SELECT po_gbn, po_number FROM fone_project WHERE pro_num IN (?) ORDER BY pro_num", [ids]);
      expect(got.map((r) => ({ ...r, po_number: r.po_number ?? "" }))).toEqual(raw.map(([g, n]) => poOf(g ?? "", n ?? "")));
      expect((await normalizeLegacyValues(c)).yn).toBe(0);
    } finally {
      await c.rollback();
      c.release();
    }
  }, 60_000);
  it("계산서 빈 줄은 「없음」 한 모양, 법카 날짜·행사일은 저장 모양으로 — 읽는 답(readInvoices·parseYmd·행사일)은 그대로, 두 번째엔 0건", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const q = async <T,>(sql: string, p: unknown[] = []) => ((await c.query(sql, p))[0] as T[]);
      const pros = await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 4");
      const card = (await q<{ num: number }>("SELECT num FROM CARD_USED ORDER BY num LIMIT 1"))[0];
      if (pros.length < 4 || !card) return ctx.skip();
      const [a, b, d, e] = pros.map((p) => p.pro_num);
      // a: 빈 줄 모양, b: 줄 없이 합계만, d: 읽을 수 없는 글자(두고 알림), e: 발행일만 있고 금액 줄은 빈 모양(합계 500,000)
      await c.query("UPDATE fone_project SET invoice_money=?, invoice_date=?, invoice_price=0, project_date=? WHERE pro_num=?", ['[""]', '["",""]', "2026-5-1 ~ 2026-5-3", a]);
      await c.query("UPDATE fone_project SET invoice_money=?, invoice_date=?, invoice_price=?, project_date=? WHERE pro_num=?", [" ", '[""]', 1100000, " 2026/05/09 ", b]);
      await c.query("UPDATE fone_project SET invoice_money=?, invoice_date=NULL, project_date=? WHERE pro_num=?", ["[깨짐", "미정", d]);
      await c.query("UPDATE fone_project SET invoice_money=?, invoice_date=?, invoice_price=? WHERE pro_num=?", ['[""]', '["2026.01.02"]', 500000, e]);
      await c.query("UPDATE CARD_USED SET used_date=?, event_date=? WHERE num=?", ["2026-5-1", "2026/12/03", card.num]);
      type Row = { pro_num: number; invoice_money: string | null; invoice_date: string | null; invoice_price: number; project_date: string | null };
      const proOf = async () => q<Row>("SELECT pro_num, invoice_money, invoice_date, invoice_price, project_date FROM fone_project WHERE pro_num IN (?) ORDER BY pro_num", [[a, b, d, e]]);
      const cardOf = async () => (await q<{ used_date: string; event_date: string }>("SELECT used_date, event_date FROM CARD_USED WHERE num=?", [card.num]))[0];
      const answers = async () => ({
        inv: (await proOf()).map((p) => { const r = readInvoices(p); return { items: r.items, broken: r.broken }; }),
        when: (await proOf()).map((p) => [projectDateLines(p.project_date), eventEndIso(p.project_date)]),
        card: Object.values(await cardOf()).map((v) => parseYmd(v)),
      });
      const before = await answers();

      const r = await normalizeLegacyValues(c);
      expect(r.invoiceEmpty).toBeGreaterThanOrEqual(2);
      expect(r.cardDate).toBeGreaterThanOrEqual(2);
      expect(r.projectDate).toBeGreaterThanOrEqual(2);
      expect(await answers()).toEqual(before);
      const rows = await proOf();
      // a: 빈 모양 → 「없음」(NULL). b·e: 줄 없이 합계만 → 빈 모양 정리 뒤 「그 합계 한 줄」(발행일은 있던 그대로). d: 못 읽는 글자는 둔다
      expect(rows.map((p) => [p.invoice_money, p.invoice_date])).toEqual([[null, null], ['["1,100,000"]', '[""]'], ["[깨짐", null], ['["500,000"]', '["2026.01.02"]']]);
      expect(rows.map((p) => p.project_date).slice(0, 3)).toEqual(["2026.05.01-2026.05.03", "2026.05.09", "미정"]);
      expect(await cardOf()).toEqual({ used_date: "2026.05.01", event_date: "2026.12.03" });

      expect(Object.values(await normalizeLegacyValues(c)).every((n) => n === 0)).toBe(true);
    } finally {
      await c.rollback();
      c.release();
    }
  }, 60_000);
});
