/**
 * 계산서 합계는 늘 줄 금액의 합 (2026-12-17 재점검 R-04). 화면·계산(invoiceTotalOf)과 SQL(invoiceTotalSql)이 같은 숫자를 내는지 본다.
 * 로컬 DB(옛 덤프를 올린 MySQL 8)에 닿지 않으면 DB 시험은 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one, pool, rows } from "@/lib/db";
import { invoiceTotalOf, invoiceTotalSql, readInvoices, type InvoiceSource } from "@/lib/invoices";

/** 저장 칸 세 개 모양별 예: [금액 칸, 발행일 칸, 합계 칸, 줄 기준 합계] */
const CASES: [string | null, string | null, number, number][] = [
  ['["22,629,017(카결 28,999,000)","1,000"]', '["2026.03.02",""]', 22_630_017, 22_630_017],
  ['["100","5"]', '["",""]', 104, 105], // 예전 인트라넷이 줄과 다른 합계를 적은 꼴: 줄이 원본
  ['["-50,000"," 1,000 "]', '["",""]', 0, -49_000],
  ['["메모만","7"]', '["",""]', 0, 7],
  ['[""]', '[""]', 1_100_000, 1_100_000], // 줄 없이 합계만 남은 옛 자료
  [null, null, 300, 300],
  ['["",""]', '["2026.01.02",""]', 400, 400], // 발행일만 있고 금액 줄이 없는 꼴
  ["{깨짐", null, 5, 5],
  [null, null, 0, 0],
  [JSON.stringify(["\t1,000", "\u3000 2,000"]), '["",""]', 0, 3_000], // 앞에 탭·전각 공백
  ['"1000"', null, 9, 9], // 배열이 아닌 JSON 은 읽을 수 없는 값
  ['{"a":1}', null, 8, 8],
  [JSON.stringify(["5(" + "메모".repeat(150) + ")"]), '[""]', 0, 5], // 긴 메모 (칸은 500자까지)
];

describe("계산서 합계 (invoiceTotalOf)", () => {
  it("발행일만 적힌 줄에 저장된 합계를 넣어도 발행일은 남는다", () => {
    const r = readInvoices({ invoice_money: '["",""]', invoice_date: '["2026.01.02",""]', invoice_price: 400 });
    expect(r.items).toEqual([{ money: "400", date: "2026.01.02" }]);
  });
  it("줄 금액의 맨 앞 숫자를 더하고, 줄 금액이 없으면 저장된 합계", () => {
    for (const [m, d, price, want] of CASES) expect(invoiceTotalOf({ invoice_money: m, invoice_date: d, invoice_price: price })).toBe(want);
  });
});

let up = false;
const made: number[] = [];
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
});
afterAll(async () => {
  if (up && made.length) await exec(`DELETE FROM fone_project WHERE pro_num IN (${made.map(() => "?").join(",")})`, made);
  await pool().end();
});

describe("SQL 합계가 화면 합계와 같다 (invoiceTotalSql, 로컬 DB)", () => {
  it("모양별 예", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [m, d, price] of CASES)
      made.push(Number((await exec("INSERT INTO fone_project (project_name, invoice_money, invoice_date, invoice_price) VALUES ('__t_계산서합계', ?, ?, ?)", [m, d, price])).insertId));
    const got = await rows<InvoiceSource & { pro_num: number; t: number }>(
      `SELECT p.pro_num, p.invoice_money, p.invoice_date, p.invoice_price, ${invoiceTotalSql("p.")} AS t FROM fone_project p WHERE p.pro_num IN (${made.map(() => "?").join(",")}) ORDER BY p.pro_num`,
      made,
    );
    expect(got.map((r) => Number(r.t))).toEqual(CASES.map((c) => c[3]));
  });
  it("목록 검색: 합이 음수(환불)인 것도 「발행」, 0 이면 「미발행」", async (ctx) => {
    if (!up) return ctx.skip();
    const ids = made.join(",");
    const pick = async (cond: string) => (await rows<{ pro_num: number }>(`SELECT p.pro_num FROM fone_project p WHERE p.pro_num IN (${ids}) AND ${cond} ORDER BY p.pro_num`)).map((r) => r.pro_num);
    const want = (f: (t: number) => boolean) => made.filter((_, i) => f(CASES[i][3]));
    expect(await pick(`${invoiceTotalSql("p.")} <> 0`)).toEqual(want((t) => t !== 0));
    expect(await pick(`${invoiceTotalSql("p.")} = 0`)).toEqual(want((t) => t === 0));
  });
  it("DB에 있는 모든 프로젝트에서 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const all = await rows<InvoiceSource & { pro_num: number; t: number }>(`SELECT p.pro_num, p.invoice_money, p.invoice_date, p.invoice_price, ${invoiceTotalSql("p.")} AS t FROM fone_project p`);
    expect(all.filter((r) => Number(r.t) !== invoiceTotalOf(r)).map((r) => r.pro_num)).toEqual([]);
  });
});
