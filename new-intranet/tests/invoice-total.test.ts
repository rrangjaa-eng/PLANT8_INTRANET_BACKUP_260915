/**
 * 계산서 합계는 늘 줄 금액의 합 (2026-12-17 재점검 R-04). 화면·계산(invoiceTotalOf)과 SQL(invoiceTotalSql)이 같은 숫자를 내는지 본다.
 * 로컬 DB(옛 덤프를 올린 MySQL 8)에 닿지 않으면 DB 시험은 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one, pool, rows } from "@/lib/db";
import { invoiceTotalOf, invoiceTotalSql, type InvoiceSource } from "@/lib/invoices";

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
];

describe("계산서 합계 (invoiceTotalOf)", () => {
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
  it("DB에 있는 모든 프로젝트에서 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const all = await rows<InvoiceSource & { pro_num: number; t: number }>(`SELECT p.pro_num, p.invoice_money, p.invoice_date, p.invoice_price, ${invoiceTotalSql("p.")} AS t FROM fone_project p`);
    expect(all.filter((r) => Number(r.t) !== invoiceTotalOf(r)).map((r) => r.pro_num)).toEqual([]);
  });
});
