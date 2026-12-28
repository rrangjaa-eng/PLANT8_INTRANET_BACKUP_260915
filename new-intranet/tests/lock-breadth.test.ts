/**
 * 잠금이 필요한 만큼만 잡히는가, 잠가 읽은 값이 지금 값인가.
 *   - 페이먼트 결재·삭제: 잠그기 전에 평범하게 읽은 뒤에도, 잠근 행과 함께 읽는 줄 목록은 그사이 커밋된 지금 값이다(PAYMENT_LOCK_TX)
 *   - 저장이 고른 카드·클라이언트를 잡는 동안 다른 카드·클라이언트 수정은 기다리지 않는다(masters.holdByNum)
 *   - 같은 카드·분류를 쓰는 줄 저장과 이름 바꾸기가 정확히 엇갈려 교착이 나도 둘 다 저장된다(tx 가 되돌려진 쪽을 다시 한다)
 *   - 이름 바꾸기(분류·카드)는 그 이름과 상관없는 줄·프로젝트를 다른 저장이 잡고 있어도 기다리지 않는다(RENAME_TX)
 * 실제 연결 두 개로 겹쳐 본다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import type { PoolConnection } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, tx } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { verOf } from "@/lib/ver";
import type { Member } from "@/lib/roles";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { getPayment, lockPaymentWithLines, PAYMENT_LOCK_TX } from "@/lib/repo/payments";
import { CARD_MASTER_VER, CATE1_VER, CLIENT_VER, getCard, getCate1, getClient, holdCard, holdClient, insertCard, insertCate1, renameCate1, resolveCategory, updateCard, updateClient } from "@/lib/repo/masters";
import { likeStart } from "./likeStart";

const T = "__t_breadth";
const admin = { neo_id: `${T}_a`, neo_name: "관리", neo_team: "경영관리", neo_subteam: "경영관리", neo_manager: "팀장아님" } as Member;
let up = false;
let PRO = 0, pay = 0, l1 = 0, l2 = 0, cardA = 0, cardB = 0, clientB = 0, cate = 0;

/** 열린 채로 둔 트랜잭션: release() 를 부를 때까지 커밋하지 않는다 */
function holdOpen(fn: (c: PoolConnection) => Promise<unknown>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let ready!: () => void;
  const started = new Promise<void>((r) => (ready = r));
  const done = tx(async (c) => {
    await fn(c);
    ready();
    await gate;
  });
  return { started, release, done };
}
/** ms 안에 끝나면 그 값, 아니면 "기다림" */
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<"기다림">((r) => setTimeout(() => r("기다림"), ms))]);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  // 결재·저장은 잠근 뒤 직원 표의 지금 역할로 다시 본다(projects.actingMember): 누르는 사람이 직원 표에 있어야 한다
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [admin.neo_id, admin.neo_name, admin.neo_team, admin.neo_subteam, admin.neo_manager]);
  // 번호는 자동 발급: 고정 번호를 쓰면 이미 있는 프로젝트를 덮어쓰고 정리할 때 지울 수 있다
  PRO = (await exec("INSERT INTO fone_project (project_name) VALUES (?)", [T])).insertId;
  const line = async () =>
    (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, quo_company, cate1_name, app_date) VALUES (?, ?, '업체', '다른 분류', '2026-12-17 00:00:00')", [PRO, T])).insertId;
  l1 = await line();
  l2 = await line();
  pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, remark) VALUES (?, ?)", [PRO, T])).insertId;
  await setPaymentLines(pay, [l1], pool());
  cardA = (await insertCard(`${T}A`, `${T}-A`)).insertId;
  cardB = (await insertCard(`${T}B`, `${T}-B`)).insertId;
  await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}고객A`, `${T}CA`]);
  clientB = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}고객B`, `${T}CB`])).insertId;
  cate = (await insertCate1(`${T}분류`)).insertId;
});

afterAll(async () => {
  if (!up) return;
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
  await exec("DELETE FROM app_payment_line WHERE pay_num = ?", [pay]);
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
  await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?, ?)", [l1, l2]);
  await exec("DELETE FROM fone_project WHERE pro_num = ?", [PRO]);
  await exec("DELETE FROM fone_card WHERE card_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_client WHERE partner_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [cate]);
  await pool().end();
});

describe("페이먼트를 잠가 읽은 줄 목록", () => {
  /** 트랜잭션 안에서 먼저 평범하게 읽고, 다른 연결이 줄을 바꿔 커밋한 뒤 잠가 읽는다 */
  async function lockAfterChange(opt: { readCommitted?: boolean }) {
    await setPaymentLines(pay, [l1], pool());
    return tx(async (c) => {
      await getPayment(pay, c); // 결재 화면처럼 잠그기 전에 읽는다
      await tx((o) => setPaymentLines(pay, [l2], o));
      return (await lockPaymentWithLines(pay, admin, c))?.line_nums;
    }, undefined, opt);
  }
  it("결재·삭제가 쓰는 격리 수준(PAYMENT_LOCK_TX)에서는 그사이 바뀐 지금 줄을 잠그고 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await lockAfterChange(PAYMENT_LOCK_TX)).toEqual([l2]);
  });
  it("(까닭) REPEATABLE READ 였다면 옛 줄 목록을 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await lockAfterChange({})).toEqual([l1]);
  });
});

describe("저장이 고른 카드·클라이언트만 잡는다", () => {
  it("카드 A로 사용을 저장하는 동안 카드 B 수정은 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const save = holdOpen((c) => holdCard(`${T}-A`, c));
    await save.started;
    const r = await within(updateCard(cardB, verOf(await getCard(cardB), CARD_MASTER_VER), `${T}B`, `${T}-B2`), 3000);
    save.release();
    await save.done;
    expect(r).toMatchObject({ moved: 0, locked: 0 });
  });
  it("앞뒤 빈칸이 붙은 옛 카드번호도 찾아 잡는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_card SET card_num = ? WHERE num = ?", [` ${T}-A `, cardA]);
    await expect(tx((c) => holdCard(`${T}-A`, c))).resolves.toBeUndefined();
    await exec("UPDATE fone_card SET card_num = ? WHERE num = ?", [`${T}-A`, cardA]);
  });
  it("클라이언트 A로 프로젝트를 저장하는 동안 클라이언트 B 코드 수정은 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const save = holdOpen((c) => holdClient(`${T}CA`, c));
    await save.started;
    const seen = verOf(await getClient(clientB), CLIENT_VER);
    const r = await within(updateClient(clientB, seen, { name: `${T}CB`, code: `${T}CB2` }), 3000);
    save.release();
    await save.done;
    expect(r).toMatchObject({ moved: 0 });
  });
});

describe("이름 바꾸기는 상관없는 줄·프로젝트를 기다리지 않는다", () => {
  it("다른 저장이 줄과 프로젝트를 잠근 동안 다른 분류 이름 바꾸기가 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    const save = holdOpen(async (c) => {
      await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [PRO], c);
      await one("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [l1], c);
    });
    await save.started;
    const r = await within(renameCate1(cate, verOf(await getCate1(cate), CATE1_VER), `${T}분류2`), 3000);
    save.release();
    await save.done;
    expect(r).toMatchObject({ moved: 0 });
  });
});

describe("같은 원본을 쓰는 줄 저장과 이름 바꾸기가 엇갈려도 둘 다 저장된다 (1차 검토 14)", () => {
  /** 줄을 먼저 잠근 저장이, 이름 바꾸기가 원본을 잠그고 그 줄을 기다리는 동안 원본을 잡으러 간다(교착이 나는 차례 그대로) */
  async function cross(line: number, rename: () => Promise<{ moved: number }>, hold: (c: PoolConnection) => Promise<unknown>, note: string) {
    let tries = 0;
    let locked!: () => void;
    const started = new Promise<void>((r) => (locked = r));
    const save = tx(async (c) => {
      tries++;
      await one("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [line], c);
      locked();
      if (tries === 1) await new Promise((r) => setTimeout(r, 400));
      await hold(c);
      await exec("UPDATE QUOTATION_LINE SET quo_price = quo_price + 1, cate2_name = ? WHERE num = ?", [note, line], c);
    });
    await started;
    const [, r] = await Promise.all([save, rename()]);
    return r;
  }
  const lineOf = (n: number) => one<{ cate2_name: string; quo_company: string; cate1_name: string }>("SELECT cate2_name, quo_company, cate1_name FROM QUOTATION_LINE WHERE num = ?", [n]);

  it("카드번호 바꾸기 ↔ 그 카드 줄 저장", async (ctx) => {
    if (!up) return ctx.skip();
    const n = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, quo_company, pay_status, quo_price) VALUES (?, ?, ?, '법카사용', 0)", [PRO, T, `${T}-A`])).insertId;
    const seen = verOf(await getCard(cardA), CARD_MASTER_VER);
    // 저장 쪽은 다시 할 때 바뀐 번호를 볼 수 있으므로 둘 중 있는 번호를 잡는다
    const r = await cross(n, () => updateCard(cardA, seen, `${T}A`, `${T}-A9`), (c) => one("SELECT num FROM fone_card WHERE num = ? FOR SHARE", [cardA], c), "카드 줄 저장됨");
    expect(r.moved).toBe(1);
    expect(await lineOf(n)).toMatchObject({ cate2_name: "카드 줄 저장됨", quo_company: `${T}-A9` });
  });
  it("대분류 이름 바꾸기 ↔ 그 분류 줄 저장", async (ctx) => {
    if (!up) return ctx.skip();
    const before = (await getCate1(cate))!;
    const n = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, cate1_num, cate1_name, quo_price) VALUES (?, ?, ?, ?, 0)", [PRO, T, cate, before.cate_title])).insertId;
    const r = await cross(n, () => renameCate1(cate, verOf(before, CATE1_VER), `${T}분류9`), (c) => resolveCategory(cate, 0, "", "", c), "분류 줄 저장됨");
    expect(r.moved).toBe(1);
    expect(await lineOf(n)).toMatchObject({ cate2_name: "분류 줄 저장됨", cate1_name: `${T}분류9` });
  });
});
