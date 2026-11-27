/**
 * 보유 법인카드 「사용 중지」: 중지해도 사용 내역은 그대로, 다시 사용으로 되돌릴 수 있다.
 * 로컬 DB(옛 덤프를 올린 MySQL)에 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one, pool } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { cardByNumber, cardUseCount, deleteCard, getCard, insertCard, listCards, setCardOff } from "@/lib/repo/masters";

const NUM = "__t_stop_9999";
let up = false;
let id = 0;
let useId = 0;
beforeAll(async () => {
  try {
    await one("SELECT 1");
    await applySchema((sql) => pool().query(sql));
    up = true;
  } catch {
    up = false;
  }
});
afterAll(async () => {
  if (up) {
    if (useId) await exec("DELETE FROM CARD_USED WHERE num = ?", [useId]);
    await exec("DELETE FROM app_card_off WHERE card_id IN (SELECT num FROM fone_card WHERE card_num = ?)", [NUM]);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [NUM]);
  }
  await pool().end();
});

describe("보유 법인카드 사용 중지 (로컬 DB)", () => {
  it("중지·다시 사용이 상태만 바꾸고 사용 내역은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    id = (await insertCard("__테스트카드", NUM)).insertId;
    useId = (await exec("INSERT INTO CARD_USED (card_gbn, used_reason, used_money) VALUES (?, '__t', 1000)", [NUM])).insertId;
    expect(Number((await getCard(id))?.stopped)).toBe(0);

    expect(await setCardOff(id, true, "__t_admin")).toBe(true);
    expect(await setCardOff(id, true, "__t_admin")).toBe(false); // 이미 중지
    expect(Number((await getCard(id))?.stopped)).toBe(1);
    expect(Number((await cardByNumber(NUM))?.stopped)).toBe(1);
    expect(Number((await listCards()).find((k) => k.num === id)?.stopped)).toBe(1);
    // 사용 내역은 그대로
    expect(await cardUseCount(NUM)).toBe(1);
    expect((await one<{ card_gbn: string }>("SELECT card_gbn FROM CARD_USED WHERE num = ?", [useId]))?.card_gbn).toBe(NUM);

    expect(await setCardOff(id, false, "__t_admin")).toBe(true);
    expect(await setCardOff(id, false, "__t_admin")).toBe(false); // 이미 사용 중
    expect(Number((await getCard(id))?.stopped)).toBe(0);
    expect(await cardUseCount(NUM)).toBe(1);
  });

  it("상태 칸으로 정렬해도 줄 수가 같고, 카드를 지우면 중지 표시도 함께 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const base = (await listCards()).length;
    await setCardOff(id, true, "__t_admin");
    const asc = await listCards({ key: "stopped", dir: "asc" });
    const desc = await listCards({ key: "stopped", dir: "desc" });
    expect(asc.length).toBe(base);
    expect(Number(desc[0].stopped)).toBe(1);
    expect(Number(asc[asc.length - 1].stopped)).toBe(1);
    await deleteCard(id);
    expect(await getCard(id)).toBeUndefined();
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_card_off WHERE card_id = ?", [id]))?.n)).toBe(0);
  });
});
