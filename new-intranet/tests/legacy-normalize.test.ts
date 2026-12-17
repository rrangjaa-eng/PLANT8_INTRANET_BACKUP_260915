/**
 * 전환 때 옛 값 정리(src/lib/legacyNormalize.ts): 섞인 모양(승인 칸은 CHAR(1)이라 소문자·빈 글자·NULL)이 한 모양이 되고, 읽는 규칙(yes·kindOf)의 답은 그대로이며,
 * 두 번째로 돌리면 바뀌는 것이 없는지. 로컬 DB의 한 트랜잭션 안에서 하고 되돌린다. DB에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { one, pool } from "@/lib/db";
import { yes } from "@/lib/flags";
import { normalizeLegacyValues } from "@/lib/legacyNormalize";
import { kindOf } from "@/lib/repo/cards";

describe("전환 때 옛 값 정리 (로컬 DB)", () => {
  let up = false;
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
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

      expect(await normalizeLegacyValues(c)).toEqual({ yn: 0, payStatus: 0, cardKind: 0 });
    } finally {
      await c.rollback();
      c.release();
    }
  });
});
