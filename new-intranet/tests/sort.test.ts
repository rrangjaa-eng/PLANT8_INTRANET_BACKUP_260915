/**
 * 목록 머리글 정렬. 규칙(누를 때마다 오름차순 → 내림차순 → 원래 순서)과,
 * 로컬 DB가 있으면 모든 목록의 모든 정렬 칸이 실제로 돌아가고 차례가 맞는지 본다. DB에 닿지 않으면 건너뛴다.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { exec, one, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { looseHas, nextSort, orderSql, parseSort, sortList, sortParams, type Sort } from "@/lib/sort";
import { listProjects, PROJECT_SORT } from "@/lib/repo/projects";
import { listPayments, PAYMENT_SORT } from "@/lib/repo/payments";
import { CARD_SORT, listCardUses } from "@/lib/repo/cards";
import { CARD_MASTER_SORT, CLIENT_SORT, listCards, listClients, listPartners, PARTNER_SORT } from "@/lib/repo/masters";
import { listMembers, MEMBER_SORT } from "@/lib/repo/members";
import { getLines, LINE_SORT, listLines } from "@/lib/repo/lines";
import { AUDIT_SORT, listAudit } from "@/lib/audit";
import { syncPartnerAccounts } from "@/lib/repo/accounts";
import { won } from "@/lib/money";
import { parseYmd } from "@/lib/dates";
import { profitRate } from "@/lib/rules";

const admin: Member = { neo_no: 0, neo_id: "__t_admin", neo_name: "테스트관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };

describe("정렬 규칙", () => {
  it("머리글을 누를 때마다 오름차순 → 내림차순 → 원래 순서", () => {
    const a = nextSort(undefined, "name");
    expect(a).toEqual({ key: "name", dir: "asc" });
    const b = nextSort(a, "name");
    expect(b).toEqual({ key: "name", dir: "desc" });
    expect(nextSort(b, "name")).toBeUndefined();
  });
  it("다른 머리글을 누르면 그 칸의 오름차순부터", () => {
    expect(nextSort({ key: "name", dir: "desc" }, "money")).toEqual({ key: "money", dir: "asc" });
  });
  it("주소의 값은 그 표에 있는 칸 이름일 때만 받는다", () => {
    const cols = { name: "x", money: "y" };
    expect(parseSort({ sort: "name", dir: "desc" }, cols)).toEqual({ key: "name", dir: "desc" });
    expect(parseSort({ sort: "name" }, cols)).toEqual({ key: "name", dir: "asc" });
    expect(parseSort({ sort: "name", dir: "DROP" }, cols)).toEqual({ key: "name", dir: "asc" });
    expect(parseSort({ sort: "num; DROP TABLE x" }, cols)).toBeUndefined();
    expect(parseSort({ sort: "constructor" }, cols)).toBeUndefined();
    expect(parseSort({ sort: "__proto__" }, cols)).toBeUndefined();
    expect(parseSort({}, cols)).toBeUndefined();
  });
  it("정렬이 없으면 원래 순서, 있으면 빈 값은 뒤로·같은 값은 원래 순서로", () => {
    const cols = { name: "t.name", two: "t.a ;; t.b" };
    expect(orderSql(undefined, cols, "t.num DESC")).toBe("t.num DESC");
    expect(orderSql({ key: "nope", dir: "asc" }, cols, "t.num DESC")).toBe("t.num DESC");
    expect(orderSql({ key: "name", dir: "desc" }, cols, "t.num DESC")).toBe("(t.name) IS NULL, (t.name) DESC, t.num DESC");
    expect(orderSql({ key: "two", dir: "asc" }, cols, "t.num DESC")).toBe("(t.a) IS NULL, (t.a) ASC, (t.b) IS NULL, (t.b) ASC, t.num DESC");
  });
  it("화면이 계산한 목록(이월 후보·회계 원장 대조표)도 같은 규칙: 빈 값은 늘 뒤, 같은 값은 원래 순서", () => {
    const l = [{ k: 1, m: 5 }, { k: 2, m: null }, { k: 3, m: 20 }, { k: 4, m: 5 }, { k: 5, m: -3 }];
    const cols = { m: (x: (typeof l)[number]) => x.m, t: (x: (typeof l)[number]) => (x.k === 3 ? "" : ["다", "나", "", "가", "라"][x.k - 1]) };
    const ks = (s: Sort | undefined) => sortList(l, s, cols).map((x) => x.k);
    expect(ks(undefined)).toEqual([1, 2, 3, 4, 5]);
    expect(ks({ key: "m", dir: "asc" })).toEqual([5, 1, 4, 3, 2]);
    expect(ks({ key: "m", dir: "desc" })).toEqual([3, 1, 4, 5, 2]);
    expect(ks({ key: "t", dir: "asc" })).toEqual([4, 2, 1, 5, 3]);
    expect(ks({ key: "t", dir: "desc" })).toEqual([5, 1, 2, 4, 3]);
    expect(ks({ key: "없는칸", dir: "asc" })).toEqual([1, 2, 3, 4, 5]);
    expect(l.map((x) => x.k)).toEqual([1, 2, 3, 4, 5]); // 받은 목록은 건드리지 않는다
  });
  it("화면에서 거르는 이름 찾기도 띄어쓰기·대소문자를 무시한다", () => {
    expect(looseHas("[26073] Google Cloud CORP", "googlecloud")).toBe(true);
    expect(looseHas("LGCNS 행사", "lg cns")).toBe(true);
    expect(looseHas("가나 행사", "%")).toBe(false);
    expect(looseHas(null, "가")).toBe(false);
    expect(looseHas("가나", " ")).toBe(true);
  });
  it("주소에는 정렬이 있을 때만 싣는다", () => {
    expect(sortParams(undefined)).toEqual({});
    expect(sortParams({ key: "name", dir: "asc" })).toEqual({ sort: "name", dir: "asc" });
  });
});

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
});

const dirs = ["asc", "desc"] as const;
/** 빈 값은 맨 뒤, 나머지는 방향대로 */
function expectOrdered<T>(vals: (T | null)[], dir: "asc" | "desc", cmp: (a: T, b: T) => number) {
  const firstBlank = vals.findIndex((v) => v === null);
  const filled = firstBlank < 0 ? vals : vals.slice(0, firstBlank);
  if (firstBlank >= 0) expect(vals.slice(firstBlank).every((v) => v === null)).toBe(true);
  for (let i = 1; i < filled.length; i++) {
    const c = cmp(filled[i - 1] as T, filled[i] as T);
    expect(dir === "asc" ? c <= 0 : c >= 0).toBe(true);
  }
}
const numCmp = (a: number, b: number) => a - b;
const strCmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** 화면과 같은 규칙으로 읽은 날짜(기간은 시작일). 날짜로 읽을 수 없는 값은 빈 값으로 본다 */
const ymd = (v: string | null) => {
  const p = parseYmd(String(v ?? "").trim().replace(/[-/]/g, ".").slice(0, 10));
  return p ? p.y * 10000 + p.m * 100 + p.d : null;
};

describe("목록 정렬 (로컬 DB)", () => {
  it("모든 목록의 모든 정렬 칸이 오류 없이 돌고, 줄 수와 줄 구성이 원래 목록과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    await syncPartnerAccounts();
    const ids = (l: { num?: number; pro_num?: number; neo_no?: number; id?: number }[]) => l.map((x) => x.num ?? x.pro_num ?? x.neo_no ?? x.id).sort();
    const pro = (await one<{ n: number }>("SELECT pro_num n FROM QUOTATION_LINE GROUP BY pro_num ORDER BY COUNT(*) DESC LIMIT 1"))?.n ?? 0;
    const cases: [string, Record<string, string>, (s?: Sort) => Promise<object[]>][] = [
      ["프로젝트", PROJECT_SORT, async (s) => (await listProjects({}, admin, 0, 100000, s)).list],
      ["지급요청", PAYMENT_SORT, async (s) => (await listPayments({}, admin, 0, 100000, s)).list],
      ["법인카드", CARD_SORT, async (s) => (await listCardUses({}, admin, 0, 100000, s)).list],
      ["업체", PARTNER_SORT, (s) => listPartners({}, 0, 100000, s)],
      ["클라이언트", CLIENT_SORT, (s) => listClients("", s)],
      ["직원", MEMBER_SORT, (s) => listMembers(s)],
      ["보유카드", CARD_MASTER_SORT, (s) => listCards(s)],
      ["견적 줄", LINE_SORT, (s) => listLines(pro, {}, s)],
      ["변경 기록", AUDIT_SORT, async (s) => (await listAudit({}, 0, 100000, s, ["project", "line"])).list],
    ];
    for (const [name, cols, run] of cases) {
      const base = ids(await run());
      for (const key of Object.keys(cols))
        for (const dir of dirs) {
          const got = ids(await run({ key, dir }));
          expect(got, `${name} ${key} ${dir}`).toEqual(base);
        }
    }
  });

  // 보이는 업체·비고 글자는 줄을 읽을 때 한 번 만든다. 기대값은 공통 함수 없이 줄 표·카드 사용 내역을 따로 읽어 손으로 만든다
  it("견적 줄: 보이는 업체·비고 글자(법인카드 줄은 「법인카드 끝번호」·사용 내용)를 읽을 때 만들고, 업체 정렬·찾기도 그 글자를 따른다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = (await one<{ n: number }>(
      `SELECT pro_num n FROM QUOTATION_LINE GROUP BY pro_num
        HAVING SUM(card_num IS NOT NULL) > 0 AND SUM(card_num IS NULL AND TRIM(COALESCE(quo_company, '')) <> '') > 0 ORDER BY COUNT(*) DESC LIMIT 1`))?.n;
    if (!pro) return ctx.skip();
    const raw = await rows<{ num: number; quo_company: string | null; quo_remark: string | null; card_num: number | null; pay_status: string | null; used: string | null }>(
      `SELECT l.num, l.quo_company, l.quo_remark, l.card_num, l.pay_status, c.used_remark used
         FROM QUOTATION_LINE l LEFT JOIN CARD_USED c ON c.num = l.card_num WHERE l.pro_num = ?`, [pro]);
    const want = new Map(raw.map((r) => {
      const card = r.card_num != null || (r.pay_status ?? "").trim() === "법카사용";
      const co = (r.quo_company ?? "").trim();
      const company = !card ? co : !co ? "법인카드" : co.startsWith("법인카드") ? co : `법인카드 ${co}`;
      const remark = card && (r.used ?? "").trim() ? (r.used ?? "").trim() : (r.quo_remark ?? "").trim();
      return [r.num, { company, remark }];
    }));
    const got = await listLines(pro);
    expect(got.length).toBe(raw.length);
    for (const l of got) expect({ company: l.company_text, remark: l.remark_text }, `줄 ${l.num}`).toEqual(want.get(l.num));
    const card = got.find((l) => l.card_num != null)!;
    expect(card.company_text.startsWith("법인카드")).toBe(true);
    for (const l of await getLines(pro, got.map((x) => x.num))) expect(l.company_text).toBe(want.get(l.num)!.company);
    // 업체 정렬: 보이는 글자의 차례(DB 비교 규칙으로 앞뒤를 견준다). 저장값(카드 번호 숫자)으로 정렬하면 카드 줄이 맨 앞에 몰려 어긋난다
    const cmpDb = async (a: string, b: string) =>
      Number((await one<{ c: number }>("SELECT STRCMP(CONVERT(? USING utf8mb3) COLLATE utf8mb3_general_ci, CONVERT(? USING utf8mb3) COLLATE utf8mb3_general_ci) c", [a, b]))!.c);
    for (const dir of dirs) {
      const vals = (await listLines(pro, {}, { key: "company", dir })).map((l) => l.company_text || null);
      const firstBlank = vals.findIndex((v) => v === null);
      if (firstBlank >= 0) expect(vals.slice(firstBlank).every((v) => v === null)).toBe(true);
      const filled = (firstBlank < 0 ? vals : vals.slice(0, firstBlank)) as string[];
      for (let i = 1; i < filled.length; i++) {
        const c = await cmpDb(filled[i - 1], filled[i]);
        expect(dir === "asc" ? c <= 0 : c >= 0, `${dir} ${filled[i - 1]} / ${filled[i]}`).toBe(true);
      }
    }
    // 업체명 찾기: 화면에 보이는 「법인카드」로 찾으면 카드 줄이 나온다
    const found = await listLines(pro, { company: "법인카드" });
    expect(found.map((l) => l.num).sort()).toEqual(got.filter((l) => l.company_text.replace(/\s/g, "").includes("법인카드")).map((l) => l.num).sort());
  });

  it("프로젝트: 번호·행사일·금액·수익률·승인 칸의 차례가 화면 값과 맞다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const dir of dirs) {
      const by = async (key: string) => (await listProjects({}, admin, 0, 100000, { key, dir })).list;
      const code = (n: string | null) => {
        const m = (n ?? "").match(/^\s*\[(\d{3,})\]\s*/);
        return m ? Number(m[1]) : null;
      };
      expectOrdered((await by("code")).map((p) => code(p.project_name)), dir, numCmp);
      expectOrdered((await by("date")).map((p) => ymd(p.project_date)), dir, numCmp);
      expectOrdered((await by("expect")).map((p) => Number(p.expect_total)), dir, numCmp);
      expectOrdered((await by("execute")).map((p) => Number(p.execute_total)), dir, numCmp);
      expectOrdered((await by("rate")).map((p) => (Number(p.execute_total) ? profitRate(Number(p.expect_total), Number(p.execute_total)) : null)), dir, (a, b) => (Math.abs(a - b) < 1e-9 ? 0 : a - b));
    }
  });

  // 계산서 합계·관리팀 승인 칸은 옛 자료 모양이 여러 벌이라, 기대값을 공통 함수(invoiceTotalOf·yes)로 만들지 않고 손으로 정한 표로 본다.
  // 예전에는 저장된 합계 칸(invoice_price)과 대문자 'Y' 로 기대값을 만들어, 줄 금액 기준으로 맞게 정렬해도 틀리다고 보거나 그 반대가 될 수 있었다.
  it("프로젝트: 계산서 합계는 줄 금액, 승인 칸은 옛 모양(소문자)도 Y 로 정렬된다 (독립 표)", async (ctx) => {
    if (!up) return ctx.skip();
    const NAME = "__t_k605_정렬";
    // [계산서 금액 줄, 발행일 줄, 저장된 합계, 관리팀 승인, 기대 합계, 기대 승인]
    const table: [string | null, string | null, number, string | null, number, 0 | 1][] = [
      ['["300"]', '["2026-01-02"]', 0, "N", 300, 0], // 저장 합계가 0이어도 줄 금액 300
      ['["100(카결 900)"]', '["2026-01-03"]', 999, "y", 100, 1], // 괄호 앞 숫자만, 옛 소문자 승인(칸이 한 글자라 빈칸은 못 붙음)
      [null, null, 200, "Y", 200, 1], // 줄 없이 합계만 남은 옛 자료
      ['[""]', '[""]', 0, "", 0, 0], // 예전 인트라넷의 빈 계산서 모양, 빈 승인 칸
    ];
    const made: number[] = [];
    try {
      for (const [m, d, price, adminFlag] of table)
        made.push(Number((await exec("INSERT INTO fone_project (project_name, invoice_money, invoice_date, invoice_price, confirm_admin) VALUES (?,?,?,?,?)", [NAME, m, d, price, adminFlag])).insertId));
      const expect_ = new Map(made.map((id, i) => [id, { invoice: table[i][4], admin: table[i][5] }]));
      for (const dir of dirs) {
        const by = async (key: string) => (await listProjects({ search: NAME, gyear: "all" }, admin, 0, 100, { key, dir })).list.map((p) => expect_.get(Number(p.pro_num))!);
        const inv = await by("invoice");
        expect(inv).toHaveLength(table.length);
        expectOrdered(inv.map((x) => x.invoice), dir, numCmp);
        expectOrdered((await by("admin")).map((x) => x.admin), dir, numCmp);
      }
    } finally {
      if (made.length) await exec(`DELETE FROM fone_project WHERE pro_num IN (${made.join(",")})`);
    }
  });

  it("지급요청: 글자로 저장된 금액도 숫자로, 지급희망일은 날짜로 정렬된다 (빈 값은 뒤)", async (ctx) => {
    if (!up) return ctx.skip();
    for (const dir of dirs) {
      const by = async (key: string) => (await listPayments({}, admin, 0, 100000, { key, dir })).list;
      const money = (v: string | null) => {
        const s = won(v).replace(/,/g, "");
        return s === "" ? null : Number(s);
      };
      expectOrdered((await by("money")).map((p) => money(p.pay_money)), dir, numCmp);
      expectOrdered((await by("paydate")).map((p) => ymd(p.pay_date)), dir, numCmp);
      expectOrdered((await by("num")).map((p) => p.num), dir, numCmp);
      const blank = (v: string | null) => ((v ?? "").trim() === "" ? null : (v ?? "").trim());
      const names = (await by("company")).map((p) => blank(p.com_name));
      const firstBlank = names.indexOf(null);
      if (firstBlank >= 0) expect(names.slice(firstBlank).every((v) => v === null)).toBe(true);
    }
  });

  it("법인카드: 사용일·금액 차례, 정렬이 없으면 원래 순서(등록일 최신순)", async (ctx) => {
    if (!up) return ctx.skip();
    for (const dir of dirs) {
      const by = async (key: string) => (await listCardUses({}, admin, 0, 100000, { key, dir })).list;
      expectOrdered((await by("used")).map((c) => ymd(c.used_date)), dir, numCmp);
      expectOrdered((await by("money")).map((c) => (c.used_money === null ? null : Number(c.used_money))), dir, numCmp);
    }
    const plain = (await listCardUses({}, admin, 0, 100000)).list;
    const bogus = (await listCardUses({}, admin, 0, 100000, { key: "nope", dir: "asc" })).list;
    expect(bogus.map((c) => c.num)).toEqual(plain.map((c) => c.num));
    expectOrdered(plain.map((c) => c.app_date), "desc", strCmp);
  });

  it("쪽을 나눠도 전체 자료 기준으로 이어진다", async (ctx) => {
    if (!up) return ctx.skip();
    const sort: Sort = { key: "expect", dir: "desc" };
    const all = (await listProjects({}, admin, 0, 100000, sort)).list.map((p) => p.pro_num);
    const p1 = (await listProjects({}, admin, 0, 20, sort)).list.map((p) => p.pro_num);
    const p2 = (await listProjects({}, admin, 20, 20, sort)).list.map((p) => p.pro_num);
    expect([...p1, ...p2]).toEqual(all.slice(0, 40));
  });
});
