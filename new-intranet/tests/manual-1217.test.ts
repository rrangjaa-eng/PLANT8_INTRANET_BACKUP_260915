/**
 * 설명서 12-17판을 쓰다 찾은 화면 안내·동작 어긋남이 다시 생기지 않게 막는다.
 * 1) 카드번호를 바꿀 때 승인이 끝난 프로젝트의 사용 내역은 예전 번호 그대로이고, 그 건수를 돌려준다(화면 안내·저장 문구가 이 건수를 알린다).
 * 2) 페이먼트의 지급 금액은 「공급가 ± 세액」에서 나오는 값이라 화면에서 따로 고치는 칸이 아니다(서버 payAmountProblem 과 같은 셈).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import fs from "node:fs";

import { exec, one, pool } from "@/lib/db";
import { CARD_MASTER_VER, cardUseCount, getCard, updateCard } from "@/lib/repo/masters";
import { verOf } from "@/lib/ver";

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
});
const made = { pros: [] as number[], cards: [] as number[] };
afterAll(async () => {
  if (up) {
    for (const p of made.pros) {
      await exec("DELETE FROM CARD_USED WHERE event_num = ?", [p]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [p]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [p]);
    }
    for (const c of made.cards) await exec("DELETE FROM fone_card WHERE num = ?", [c]);
  }
  await pool().end();
});

describe("카드번호 바꾸기 (로컬 DB)", () => {
  it("승인이 끝난 프로젝트의 사용 내역은 예전 번호로 두고 그 건수를 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = async (admin: string) => {
      const r = await exec("INSERT INTO fone_project (project_name, confirm_admin, confirm_ceo) VALUES ('__t_card', ?, 'N')", [admin]);
      made.pros.push(r.insertId);
      return r.insertId;
    };
    const open = await pro("N");
    const done = await pro("Y");
    const card = await exec("INSERT INTO fone_card (card_num, card_name) VALUES ('9901', '__t카드')");
    made.cards.push(card.insertId);
    for (const p of [open, done]) await exec("INSERT INTO CARD_USED (card_gbn, event_num, used_money) VALUES ('9901', ?, 1000)", [p]);

    expect(await updateCard(card.insertId, verOf(await getCard(card.insertId), CARD_MASTER_VER), "__t카드", "9902")).toMatchObject({ moved: 1, locked: 1 });
    const gbn = async (p: number) => (await one<{ g: string }>("SELECT card_gbn g FROM CARD_USED WHERE event_num = ?", [p]))?.g;
    expect(await gbn(open)).toBe("9902");
    expect(await gbn(done)).toBe("9901");
  });

  it("「법카사용」 상태로만 적힌 옛 견적 줄·빈칸 붙은 번호도 같은 규칙으로 바꾸고, 건수 세기도 같은 비교를 쓴다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await exec("INSERT INTO fone_project (project_name, confirm_admin, confirm_ceo) VALUES ('__t_card2', 'N', 'N')");
    made.pros.push(r.insertId);
    const card = await exec("INSERT INTO fone_card (card_num, card_name) VALUES ('9911', '__t카드2')");
    made.cards.push(card.insertId);
    await exec("INSERT INTO CARD_USED (card_gbn, event_num, used_money) VALUES ('\t9911', ?, 1000)", [r.insertId]);
    // card_num 칸이 비고 상태만 「법카사용」인 옛 줄 (예전엔 card_num IS NOT NULL 만 보아 예전 번호로 남았다)
    await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company, pay_status, card_num) VALUES (?, '9911 ', '법카사용', NULL)", [r.insertId]);
    expect(await cardUseCount("9911")).toBe(1);
    expect(await updateCard(card.insertId, verOf(await getCard(card.insertId), CARD_MASTER_VER), "__t카드2", "9912")).toMatchObject({ moved: 2, locked: 0 });
    expect((await one<{ c: string }>("SELECT quo_company c FROM QUOTATION_LINE WHERE pro_num = ?", [r.insertId]))?.c).toBe("9912");
    expect((await one<{ g: string }>("SELECT card_gbn g FROM CARD_USED WHERE event_num = ?", [r.insertId]))?.g).toBe("9912");
  });
});

describe("화면 안내가 서버 규칙과 같다", () => {
  it("지급 금액 칸은 읽기 전용(자동 계산)이고 「직접 고칠 수 있음」 안내가 없다", () => {
    const src = fs.readFileSync("src/components/TaxMoney.tsx", "utf8");
    expect(src).toMatch(/name="pay_money"[^>]*readOnly/);
    expect(src).not.toMatch(/직접 (고칠|수정할) 수 있음/);
    expect(fs.readFileSync("src/app/(app)/settings/page.tsx", "utf8")).not.toMatch(/(계산된|지급) 금액[은을] (손으로|직접) (고칠|수정할) 수/);
  });
  it("보유 법인카드 화면 안내가 승인 끝난 내역은 그대로라고 알린다", () => {
    expect(fs.readFileSync("src/app/(app)/cards/master/page.tsx", "utf8")).toContain("승인이 끝난 프로젝트의 내역은 예전 번호 그대로");
  });
});
