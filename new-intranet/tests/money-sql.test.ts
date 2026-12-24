/**
 * 저장된 금액 읽기: 화면·저장(money.storedAmount)과 목록 합계·정렬(money.sqlMoney)이 같은 글자를 같은 숫자로 읽는지 로컬 DB로 본다.
 * 옛 자료의 글자 금액 칸에는 탭·줄바꿈·전각 빈칸이 섞여 들어올 수 있다. 한쪽만 떼면 같은 페이먼트가 화면과 목록 합계에서 다른 금액이 된다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { one, pool } from "@/lib/db";
import { sqlMoney, storedAmount } from "@/lib/money";

const SAMPLES = [
  "1,650,000",
  " 1,650,000 ",
  "1\t000",
  "1\n000",
  "1\u00a0000", // 줄바꿈 없는 빈칸
  "1\u3000000", // 전각 빈칸
  "1\ufeff000",
  "1 000원",
  "22,629,017(카결 28,999,000)",
  "-5,000",
  "₩1,000",
  "없음",
  "",
];

describe("저장된 금액: storedAmount 와 sqlMoney 가 같은 답 (로컬 DB)", () => {
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { await pool().end(); });

  it("옛 자료에 섞일 수 있는 빈칸·쉼표·메모 모양마다 같은 숫자", async (ctx) => {
    if (!up) return ctx.skip();
    const got: Record<string, number | null> = {};
    const want: Record<string, number | null> = {};
    for (const v of SAMPLES) {
      const r = await one<{ n: number | string | null }>(`SELECT ${sqlMoney("?")} n`, [v]);
      got[JSON.stringify(v)] = r?.n == null ? null : Number(r.n);
      want[JSON.stringify(v)] = storedAmount(v);
    }
    expect(got).toEqual(want);
  });
});
