/**
 * 승인 칸 읽기 규칙(src/lib/flags.ts): 화면 판단(yes)과 목록 SQL(yesSql·notYesSql)이 옛 표에 섞인 모든 모양에서 같은 답인지.
 * 로컬 DB(옛 덤프를 올린 MySQL)에 닿지 않으면 DB 시험은 건너뛴다.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { one, pool, rows } from "@/lib/db";
import { notYesSql, yes, yesSql } from "@/lib/flags";

const SHAPES = ["Y", " Y ", "y", "N", "", " ", null, "R", "Y|Y|", "Y\t", "\u3000y\n"];

describe("승인 칸: Y 인가 아닌가만 본다", () => {
  it("N·NULL·빈 글자·공백은 모두 '아님'", () => {
    expect(SHAPES.map(yes)).toEqual([true, true, true, false, false, false, false, false, false, true, true]);
  });
});

describe("승인 칸: SQL 과 화면이 같은 답 (로컬 DB)", () => {
  let up = false;
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
  afterAll(async () => { await pool().end(); });

  it("섞인 모양마다 yesSql·notYesSql = yes·!yes", async (ctx) => {
    if (!up) return ctx.skip();
    for (const v of SHAPES) {
      const r = await one<{ y: number; n: number }>(`SELECT ${yesSql("x.v")} y, ${notYesSql("x.v")} n FROM (SELECT ? AS v) x`, [v]);
      expect(Number(r?.y) === 1, String(v)).toBe(yes(v));
      expect(Number(r?.n) === 1, String(v)).toBe(!yes(v));
    }
  });

  it("실제 옛 자료의 승인 칸 전부에서 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [t, cols] of [["fone_project", ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"]], ["QUOTATION_PAYMENT", ["PAY_STATUS", "REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"]]] as const)
      for (const c of cols) {
        const list = await rows<{ v: string | null; y: number }>(`SELECT DISTINCT ${c} v, ${yesSql(c)} y FROM ${t}`);
        for (const r of list) expect(Number(r.y) === 1, `${t}.${c}=${r.v}`).toBe(yes(r.v));
      }
  });
});
