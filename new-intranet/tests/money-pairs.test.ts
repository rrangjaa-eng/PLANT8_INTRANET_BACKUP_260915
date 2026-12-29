/**
 * 돈·해 계산의 JS 판과 SQL 판이 같은 답을 내는지 (2026-12-17 공통 코드 빈틈).
 * 앞쪽은 DB 없이 미리보기·서버 계산이 같은지, 뒤쪽은 로컬 DB(옛 덤프를 올린 MySQL 8)의 모든 자료와 끝값으로 두 판을 견준다.
 * DB에 닿지 않으면 DB 시험은 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { cardLineSql, countInput, lineAmounts, lineExpectSql, lineSumSql, lineTotals, previewAmounts } from "@/lib/rules";
import { baseYearOf } from "@/lib/carryRules";
import { baseYearSql } from "@/lib/repo/extraTables";
import { yearOfDate, yearOfDateSql } from "@/lib/dates";
import { copyProject } from "@/lib/repo/projects";
import { copyLines } from "@/lib/repo/lines";
import { setCateOff, setPartnerOff } from "@/lib/repo/masters";
import { intOf } from "@/lib/form";

describe("줄 금액: 미리보기와 서버가 같은 계산", () => {
  // 서버(lineActions.amounts)는 countInput 으로 빈칸을 1로 읽은 뒤 intOf 로 검사하고 lineAmounts 로 계산한다
  const server = (price: string, qty: string, days: string) =>
    lineAmounts({ price: intOf(price, "단가"), qty: intOf(countInput(qty) as string, "수량"), days: intOf(countInput(days) as string, "일수") });
  it("빈칸·0·1·여러 자리", () => {
    for (const qty of ["", " ", "0", "1", "3", "1,000"])
      for (const days of ["", "0", "1", "2"]) {
        const p = previewAmounts({ price: "1,000,000", qty, days });
        const s = server("1,000,000", qty, days);
        expect([qty, days, p.expect]).toEqual([qty, days, s.expect]);
      }
    // 보고서 예: 단가 1,000,000원에 수량 칸을 지우면 미리보기도 저장도 1,000,000원
    expect(previewAmounts({ price: "1,000,000", qty: "", days: "1" }).expect).toBe(1_000_000);
  });
  it("잘못된 글자는 서버가 받지 않는다(미리보기는 0으로 보인다)", () => {
    expect(() => server("1,000", "abc", "1")).toThrow();
    expect(previewAmounts({ price: "1,000", qty: "abc", days: "1" }).expect).toBe(0);
  });
});

let up = false;
const made: number[] = [];
beforeAll(async () => {
  up = await dbUp();
});
afterAll(async () => {
  if (up && made.length) {
    const ids = made.map(() => "?").join(",");
    await exec(`DELETE FROM QUOTATION_LINE WHERE pro_num IN (${ids})`, made);
    await exec(`DELETE FROM fone_project WHERE pro_num IN (${ids})`, made);
  }
  await pool().end();
});

describe("JS·SQL 짝 (로컬 DB)", () => {
  it("견적·실행 합계: lineTotals = lineSumSql (DB의 모든 프로젝트)", async (ctx) => {
    if (!up) return ctx.skip();
    const sums = await rows<{ pro_num: number; e: string; x: string }>(
      `SELECT pro_num, ${lineSumSql("quo_expect")} e, ${lineSumSql("quo_execute")} x FROM QUOTATION_LINE GROUP BY pro_num`);
    const lines = await rows<{ pro_num: number; quo_expect: unknown; quo_execute: unknown }>("SELECT pro_num, quo_expect, quo_execute FROM QUOTATION_LINE");
    const by = new Map<number, typeof lines>();
    for (const l of lines) by.set(l.pro_num, [...(by.get(l.pro_num) ?? []), l]);
    const bad = sums.filter((s) => {
      const t = lineTotals(by.get(s.pro_num) ?? []);
      return t.expect !== Number(s.e) || t.execute !== Number(s.x);
    });
    expect(bad.map((b) => b.pro_num)).toEqual([]);
    expect(sums.length).toBeGreaterThan(0);
  });

  it("줄 견적가: lineExpectSql = lineAmounts (카드 줄이 아닌 모든 줄)", async (ctx) => {
    if (!up) return ctx.skip();
    const all = await rows<{ num: number; quo_price: unknown; quo_soo: unknown; quo_day: unknown; e: string }>(
      `SELECT num, quo_price, quo_soo, quo_day, ${lineExpectSql()} e FROM QUOTATION_LINE WHERE NOT ${cardLineSql()}`);
    expect(all.filter((r) => lineAmounts({ price: r.quo_price, qty: r.quo_soo, days: r.quo_day }).expect !== Number(r.e)).map((r) => r.num)).toEqual([]);
    // 빈(NULL) 수량·일수는 1 (countInput 과 같게)
    const n = await one<{ e: string }>(`SELECT ${lineExpectSql("x.")} e FROM (SELECT 1000 quo_price, NULL quo_soo, NULL quo_day) x`);
    expect(Number(n?.e)).toBe(lineAmounts({ price: 1000, qty: null, days: null }).expect);
  });

  it("프로젝트 복사: 새 줄 견적가 = 단가×수량×일수 (옛 줄의 어긋난 견적가를 옮기지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const src = Number((await exec("INSERT INTO fone_project (project_name, project_date, project_edate, subteam) VALUES ('__t_복사원본', '2026.12.01', '2026-12-01', '기획1팀')")).insertId);
    made.push(src);
    await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_benefit) VALUES (?, 100000, 2, 1, 150000, 50000, 100000)", [src]);
    const r = await copyProject(src, { neo_id: "__tester", neo_name: "시험", neo_subteam: "관리팀", neo_manager: "" } as never, { start_date: "2026.12.01", end_date: "" });
    made.push(r.id);
    const line = await one<{ quo_expect: string; quo_benefit: string }>("SELECT quo_expect, quo_benefit FROM QUOTATION_LINE WHERE pro_num = ?", [r.id]);
    expect([Number(line?.quo_expect), Number(line?.quo_benefit)]).toEqual([200000, 150000]);
  });

  it("프로젝트 복사: 사용 중지한 업체는 비우고 사용 중지한 분류는 알린다. 원본은 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const src = Number((await exec("INSERT INTO fone_project (project_name, project_date, project_edate, subteam) VALUES ('__t_복사원본2', '2026.12.01', '2026-12-01', '기획1팀')")).insertId);
    made.push(src);
    const co = async (name: string) => Number((await exec("INSERT INTO fone_partners (company) VALUES (?)", [name])).insertId);
    const [off, on] = [await co("__t중지업체"), await co("__t사용업체")];
    const c1 = Number((await exec("INSERT INTO REPORT_CATEGORY1 (cate_title) VALUES ('__t중지분류')")).insertId);
    try {
      await setPartnerOff(off, true, "t");
      await setCateOff(1, c1, true, "t");
      for (const [company, cate] of [["__t중지업체 ", 0], ["__t사용업체", 0], ["__t없는업체", c1]] as const)
        await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_price, quo_soo, quo_day, quo_execute, quo_company, cate1_num, cate1_name) VALUES (?, 1000, 1, 1, 500, ?, ?, ?)", [src, company, cate, cate ? "__t중지분류" : "가"]);
      const r = await copyProject(src, { neo_id: "__tester", neo_name: "시험", neo_subteam: "관리팀", neo_manager: "" } as never, { start_date: "2026.12.01", end_date: "" });
      made.push(r.id);
      expect([r.lines, r.stoppedPartners, r.stoppedCates]).toEqual([3, ["__t중지업체"], ["__t중지분류"]]);
      const cos = async (n: number) => (await rows<{ c: string }>("SELECT quo_company c FROM QUOTATION_LINE WHERE pro_num = ? ORDER BY num", [n])).map((x) => x.c);
      expect(await cos(r.id)).toEqual(["", "__t사용업체", "__t없는업체"]);
      expect((await cos(src))[0].trim()).toBe("__t중지업체");
      // 항목 하나만 복사할 때도 같다
      const [first] = await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? ORDER BY num", [src]);
      const single = await tx((c) => copyLines({ pro: src, num: first.num }, src, "__tester", "2026-12-01 00:00:00", c));
      expect([single.count, single.stoppedPartners, single.stoppedCates]).toEqual([1, ["__t중지업체"], []]);
      expect((await cos(src)).map((x) => x.trim())).toEqual(["__t중지업체", "__t사용업체", "__t없는업체", ""]);
    } finally {
      await exec("DELETE FROM app_partner_info WHERE partner_num IN (?, ?)", [off, on]);
      await exec("DELETE FROM fone_partners WHERE num IN (?, ?)", [off, on]);
      await exec("DELETE FROM app_cate_off WHERE level = 1 AND cate_id = ?", [c1]);
      await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [c1]);
    }
  });

  it("날짜의 해: yearOfDateSql = yearOfDate (끝값·모양별)", async (ctx) => {
    if (!up) return ctx.skip();
    const cases = ["2026-12-01", "2026.1.5", " 2026/01/05", "\t2026.01.05", "1985-03-01", "1989.12.31", "1990.01.01", "1999-07-01", "2100-12-31", "2101-01-01",
      "0000-00-00 00:00:00", "2026-12-01 10:00:00", "12월 말", "", "2026", "20261201"];
    for (const v of cases) {
      const r = await one<{ y: number | null }>(`SELECT ${yearOfDateSql("x.c")} y FROM (SELECT CAST(? AS CHAR) c) x`, [v]);
      expect([v, r?.y === null || r?.y === undefined ? null : Number(r.y)]).toEqual([v, yearOfDate(v)]);
    }
  });

  it("카드 사용일·계산서 발행일의 해: DB의 모든 값에서 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = await rows<{ v: string | null; y: number | null }>(`SELECT used_date v, ${yearOfDateSql("used_date")} y FROM CARD_USED`);
    expect(card.filter((r) => (r.y === null ? null : Number(r.y)) !== yearOfDate(r.v)).map((r) => r.v)).toEqual([]);
  });

  it("프로젝트의 해: baseYearSql = baseYearOf (DB의 모든 프로젝트와 끝값 1985·1999·2100·탭)", async (ctx) => {
    if (!up) return ctx.skip();
    const edge: [string, string | null][] = [
      ["[26057] 행사일이 잘못 적힘", "1985-03-01"],
      ["[26058] 1999년 행사", "1999-07-01"],
      ["[26059] 2100년 행사", "2100-12-31"],
      ["\t[27001] 탭 뒤 번호", null],
      ["  [27002] 빈칸 뒤 번호", null],
      ["[131] 세 자리 번호", null],
      ["번호 없음", null],
      ["[25001]번호 뒤 빈칸 없음", "0000-00-00"],
    ];
    for (const [name, edate] of edge) {
      const id = Number((await exec("INSERT INTO fone_project (project_name, project_edate) VALUES (?, ?)", [name, edate === "0000-00-00" ? null : edate])).insertId);
      made.push(id);
    }
    const all = await rows<{ pro_num: number; project_name: string | null; project_edate: string | null; y: number | null }>(
      `SELECT p.pro_num, p.project_name, p.project_edate, ${baseYearSql("p.")} y FROM fone_project p`);
    const bad = all.filter((r) => (r.y === null ? null : Number(r.y)) !== baseYearOf(r.project_edate, r.project_name));
    expect(bad.map((r) => [r.pro_num, r.project_name, r.project_edate, r.y])).toEqual([]);
    // 끝값 기대: 1985는 범위 밖이라 번호의 해(2026), 1999·2100은 그 해, 탭 뒤 번호도 번호로 읽는다
    const of = (n: string) => all.find((r) => r.project_name === n);
    expect(edge.map(([n]) => (of(n)?.y === null ? null : Number(of(n)?.y)))).toEqual([2026, 1999, 2100, 2027, 2027, null, null, 2025]);
  });
});
