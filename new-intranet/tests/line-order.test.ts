/**
 * 견적 항목의 순서·복사와 업체명 찾기 (DB 필요).
 *   바꾼 순서는 항목을 읽는 모든 함수(실행가·견적서·완료보고서 listLines, 페이먼트 getLines)와 프로젝트 복사에 똑같이 나온다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { copyLines, getLine, getLines, listLines } from "@/lib/repo/lines";
import { dropOrder, linePos, moveBeside, placeAfter } from "@/lib/repo/lineOrder";
import { copyProject, getProject, listProjects, projectTotals, withCompanyMatch } from "@/lib/repo/projects";
import { partnerNames, partnersByCompany, unknownPartners } from "@/lib/repo/masters";
import { payeesOf } from "@/lib/repo/accounts";
import { dbUp } from "./dbUp";
import { tidyAfterMerge } from "../scripts/syncMerge";
import { likeStart, likeText } from "./likeStart";

const T = "__순서시험";
const admin = { neo_id: "__t", neo_name: "시험", neo_subteam: "관리팀", neo_manager: "경영관리" } as never;
let up = false, pro = 0;
const made: number[] = [];
const names = async (p = pro) => (await listLines(p)).map((l) => l.cate2_name);
const id = async (name: string) => (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND cate2_name = ?", [pro, name]))!.num;
const add = async (name: string, more: Record<string, unknown> = {}) => {
  const v: Record<string, unknown> = { pro_num: pro, cate1_name: "분류", cate2_name: name, quo_price: 1000, quo_soo: 2, quo_day: 1, quo_expect: 2000, quo_execute: 500, quo_company: T, pay_status: "페이먼트등록", ...more };
  return (await exec(`INSERT INTO QUOTATION_LINE (${Object.keys(v).join(",")}) VALUES (${Object.keys(v).map(() => "?").join(",")})`, Object.values(v))).insertId;
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  pro = (await exec("INSERT INTO fone_project (project_name, project_place, project_date, project_edate) VALUES (?, '코엑스 시험홀', '2026.12.01', '2026.12.01')", [`[99998]${T}`])).insertId;
  made.push(pro);
  for (const n of ["가", "나", "다"]) await add(n);
  await exec("INSERT INTO fone_partners (company) VALUES (?), (?)", [`${T} 상사`, `${T}2`]);
});
afterAll(async () => {
  if (up) {
    for (const p of made) for (const t of ["QUOTATION_LINE", "app_line_order", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [p]);
    await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart(T)]);
  }
  await pool().end();
});

describe("항목 순서", () => {
  it("프로젝트 복사는 잠근 원본의 권한을 다시 본다: 볼 수 없게 된 사람은 복사하지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    const other = { neo_id: "__o", neo_name: "시험", neo_subteam: "__t다른팀", neo_manager: "" } as never;
    await expect(copyProject(pro, other, { start_date: "2031.03.02", end_date: "" })).rejects.toThrow(/권한이 없습니다/);
  });
  it("한 칸씩 옮긴 순서가 모든 읽기에 나온다. 끝에서는 움직이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await names()).toEqual(["가", "나", "다"]);
    const up1 = () => tx(async (c) => moveBeside(pro, await id("다"), -1, await id("나"), c));
    expect(await up1()).toEqual({ from: 3, to: 2 });
    // 저장됐는데 응답만 끊겨 같은 전송이 다시 와도 한 칸만 옮겨진다
    expect(await up1()).toEqual({ from: 2, to: 2 });
    expect(await names()).toEqual(["가", "다", "나"]);
    // 화면에서 본 옆 항목이 그사이 지워졌으면 옮기지 않는다
    expect(await tx(async (c) => moveBeside(pro, await id("가"), 1, 999_999_999, c))).toBeNull();
    const nums = await Promise.all(["나", "다", "가"].map(id));
    expect((await getLines(pro, nums)).map((l) => l.cate2_name)).toEqual(["가", "다", "나"]);
  });
  it("그사이 더 멀리 옮겨졌거나 옆 항목이 옮겨졌어도, 마지막에 놓은 자리(옆 항목의 바로 위·아래)로 간다", async (ctx) => {
    if (!up) return ctx.skip();
    const go = async (a: string, by: -1 | 1, b: string) => { const [x, y] = [await id(a), await id(b)]; return tx((c) => moveBeside(pro, x, by, y, c)); };
    expect(await names()).toEqual(["가", "다", "나"]);
    // 「가」가 이미 맨 아래로 갔는데 「다」 바로 아래에 놓는다: 「나」 아래에 있다고 그대로 두지 않는다
    await go("가", 1, "나");
    expect(await names()).toEqual(["다", "나", "가"]);
    expect(await go("가", 1, "다")).toEqual({ from: 3, to: 2 });
    expect(await names()).toEqual(["다", "가", "나"]);
    expect(await go("가", 1, "다")).toEqual({ from: 2, to: 2 });
    // 「다」가 이미 「나」보다 위인데 「나」 바로 위에 놓는다
    expect(await go("다", -1, "나")).toEqual({ from: 1, to: 2 });
    expect(await names()).toEqual(["가", "다", "나"]);
  });
  it("머리글로 정렬하면 정렬이 먼저다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await listLines(pro, {}, { key: "cate2", dir: "asc" })).map((l) => l.cate2_name)).toEqual(["가", "나", "다"]);
  });
  it("그 뒤 더한 항목은 맨 아래, 복사한 항목은 원본 바로 아래. 복사본은 페이먼트를 올리지 않은 상태", async (ctx) => {
    if (!up) return ctx.skip();
    await add("라", { pay_status: "대표승인" });
    expect(await names()).toEqual(["가", "다", "나", "라"]);
    const src = await id("라");
    await exec("UPDATE QUOTATION_LINE SET cate2_name = '라' WHERE num = ?", [src]);
    const r = await tx(async (c) => {
      const m = await copyLines({ pro, num: src }, pro, "__t", "2026-12-28 00:00:00", c);
      await placeAfter(pro, await id("가"), m.firstId, c);
      return m;
    });
    expect(r.count).toBe(1);
    expect(await names()).toEqual(["가", "라", "다", "나", "라"]);
    expect(await getLine(r.firstId)).toMatchObject({ pay_status: "페이먼트등록", writeID: "__t", quo_benefit: 1500 });
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [r.firstId]);
  });
  it("법인카드 항목은 복사하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = await add("카드", { card_num: 1, pay_status: "법카사용" });
    expect((await tx((c) => copyLines({ pro, num: card }, pro, "__t", "2026-12-28 00:00:00", c))).count).toBe(0);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [card]);
  });
  it("사유 없는 조정 항목은 복사하지 않고 그 수를 알린다. 사유가 있으면 복사한다", async (ctx) => {
    if (!up) return ctx.skip();
    const bad = [await add("사유없음", { pay_status: "조정" }), await add("마이너스", { quo_execute: -100, quo_remark: " \u3000" })];
    const good = await add("사유있음", { quo_execute: -100, quo_remark: "환불" });
    const copy = (num: number) => tx((c) => copyLines({ pro, num }, pro, "__t", "2026-12-28 00:00:00", c));
    for (const n of bad) expect(await copy(n)).toMatchObject({ count: 0, noReason: [n] });
    const r = await copy(good);
    expect(r).toMatchObject({ count: 1, noReason: [] });
    await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?)", [[good, r.firstId]]);
    const all = await tx((c) => copyLines({ pro }, pro, "__copy", "2026-12-28 00:00:00", c));
    expect(all).toMatchObject({ count: 4, noReason: bad });
    await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?) OR (pro_num = ? AND writeID = '__copy')", [bad, pro]);
  });
  it("수량·일수가 빈 항목은 1로 적고, 견적가·매출이익도 그 값으로 다시 계산한다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [soo, day, expect_] of [[null, 3, 3000], [2, null, 2000], [null, null, 1000]] as const) {
      const src = await add("빈수량", { quo_soo: soo, quo_day: day, quo_expect: 7, quo_benefit: 7 });
      const r = await tx((c) => copyLines({ pro, num: src }, pro, "__t", "2026-12-28 00:00:00", c));
      expect(await getLine(r.firstId)).toMatchObject({ quo_soo: soo ?? 1, quo_day: day ?? 1, quo_expect: expect_, quo_benefit: expect_ - 500 });
      await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?)", [[src, r.firstId]]);
    }
  });
  it("프로젝트를 복사하면 바꾼 순서대로, 새 행사일의 해로 번호가 붙고 PO는 아직 정하지 않은 것이 된다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET po_gbn = 'Y', po_number = 'KA-1' WHERE pro_num = ?", [pro]);
    const seq = await rows<{ prefix: string; last_no: number }>("SELECT prefix, last_no FROM app_project_code_seq WHERE prefix = '31'");
    const r = await copyProject(pro, admin, { start_date: "2031.03.02", end_date: "2031.03.03" });
    made.push(r.id);
    expect(await names(r.id)).toEqual(["가", "다", "나", "라"]);
    expect(r.code.slice(0, 2)).toBe("31");
    expect(await getProject(r.id)).toMatchObject({ po_gbn: "Y", po_number: "" });
    if (!seq.length) await exec("DELETE FROM app_project_code_seq WHERE prefix = '31'");
    else await exec("UPDATE app_project_code_seq SET last_no = ? WHERE prefix = '31'", [seq[0].last_no]);
  });
});

describe("없어진 항목의 순서", () => {
  it("가져온 뒤 정리가 지워진 항목의 순서만 치우고, 있는 항목의 순서는 둔다 (본뜬 시험용 DB)", async (ctx) => {
    if (!up) return ctx.skip();
    const D = "__t_line_order";
    const c = await pool().getConnection();
    try {
      await c.query(`DROP DATABASE IF EXISTS ${D}`);
      await c.query(`CREATE DATABASE ${D}`);
      for (const t of ["fone_project", "QUOTATION_PAYMENT", "QUOTATION_LINE", "app_line_order"]) await c.query(`CREATE TABLE ${D}.${t} LIKE ${t}`);
      await c.query(`INSERT INTO ${D}.QUOTATION_LINE (num, pro_num) VALUES (1, 5)`);
      await c.query(`INSERT INTO ${D}.app_line_order (num, pro_num, pos) VALUES (1, 5, 1), (2, 5, 2)`);
      expect(await tidyAfterMerge(c, D, () => undefined, null)).toBe(1);
      expect((await c.query(`SELECT num FROM ${D}.app_line_order`))[0]).toEqual([{ num: 1 }]);
    } finally {
      await c.query(`DROP DATABASE IF EXISTS ${D}`);
      c.release();
    }
  });
});

describe("프로젝트·업체 찾기", () => {
  it("찾기의 업체명 훑기는 한 번만: 구해 둔 번호를 넘기면 목록·합계가 다시 훑지 않고 그 번호를 쓴다", async (ctx) => {
    if (!up) return ctx.skip();
    const f = await withCompanyMatch({ gyear: "all", search: T + "없는글자" });
    expect(f.companyPros).toEqual([]);
    expect(await withCompanyMatch(f)).toBe(f);
    const given = { ...f, companyPros: [pro] };
    expect((await listProjects(given, admin, 0, 50)).list.map((p) => p.pro_num)).toEqual([pro]);
    expect((await projectTotals(given, admin, false)).expect).toBeGreaterThan(0);
  });
  it("행사명 칸으로 장소와 항목의 업체명도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const find = async (search: string) => (await listProjects({ gyear: "all", search }, admin, 0, 50)).list.map((p) => p.pro_num);
    expect(await find("코엑스시험홀")).toContain(pro);
    expect(await find(`${T}`)).toContain(pro);
    await exec("UPDATE QUOTATION_LINE SET quo_company = '별난이름기획' WHERE num = ?", [await id("나")]);
    expect(await find("별난 이름")).toContain(pro);
    expect(await find("별난 이름 없음")).not.toContain(pro);
  });
  it("업체 이름은 적은 글자가 든 것만, 빈 글자면 아무것도 주지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await partnerNames("")).toEqual([]);
    expect(await partnerNames(`${T}상`)).toEqual([`${T} 상사`]);
    expect(await partnerNames(T, 1)).toEqual([`${T}2`]);
  });
  it("업체등록에 없는 이름만 골라 준다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await unknownPartners([`${T}2`, "", `${T}없음`, `${T}없음 `])).toEqual([`${T}없음`]);
    expect(await unknownPartners([])).toEqual([]);
  });
  it("앞뒤에 전각 빈칸·탭이 붙은 등록 업체도 같은 업체다: 미등록 안내·같은 이름 막기·입금 계좌 찾기가 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO fone_partners (company) VALUES (?)", [`\u3000${T}빈칸\t`]);
    try {
      expect(await unknownPartners([`${T}빈칸`])).toEqual([]);
      expect(await partnersByCompany(`${T}빈칸`)).toHaveLength(1);
      expect((await payeesOf(`${T}빈칸`)).problem).not.toMatch(/없는 업체/);
      expect(await partnerNames(`${T}빈칸`)).toEqual([`${T}빈칸`]);
    } finally {
      await exec("DELETE FROM fone_partners WHERE company LIKE ?", [`%${likeText(`${T}빈칸`)}%`]);
    }
  });
});
