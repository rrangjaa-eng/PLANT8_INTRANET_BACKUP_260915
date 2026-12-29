/**
 * 기준 자료 지우기와 저장이 겹칠 때.
 * 예전엔 「쓰는 곳 세기」와 지우기가 따로라, 센 뒤 지우기 전에 누가 그 분류로 줄을 저장하면 없는 분류를 가리키는 줄이 남았고,
 * 관리팀 둘이 서로를 동시에 지우면 관리팀 계정이 하나도 안 남을 수 있었다.
 * 이제 지우기는 행을 잠근 뒤 같은 연결로 다시 세고(masters.deleteUnused), 저장은 같은 행을 FOR SHARE 로 잡는다.
 * 두 순서(저장이 먼저 / 지우기가 먼저)를 실제 연결 두 개로 겹쳐 본다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { exec, one, pool, rows, tx } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { adminTeamSql, activeSql } from "@/lib/roleSql";
import { ADMIN_SUBTEAM } from "@/lib/roles";
import { verOf } from "@/lib/ver";
import { CARD_MASTER_VER, CATE2_VER, CLIENT_VER, deleteCard, deleteCate2, deleteClient, getCard, getCate2, getClient, holdCard, holdClient, holdPartner, insertCard, insertCate1, insertCate2, resolveCategory, setCardOff, setCateOff, setPartnerOff, usageOfCate } from "@/lib/repo/masters";
import { deleteMember, getMemberByNo, insertMember, LAST_ADMIN, MEMBER_VER } from "@/lib/repo/members";
import { likeStart } from "./likeStart";

const T = "__t_race";
let up = false;
let c1 = 0, c2 = 0, card = 0, client = 0;

/** 열린 채로 둔 트랜잭션: release() 를 부를 때까지 커밋하지 않는다 */
function holdOpen<T>(fn: (c: import("mysql2/promise").PoolConnection) => Promise<T>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let ready!: (v: T) => void;
  const started = new Promise<T>((r) => (ready = r));
  const done = tx(async (c) => {
    ready(await fn(c));
    await gate;
  });
  return { started, release, done };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 이 시험의 이름·아이디로 만든 것을 지운다. 시작할 때도 부른다: 아이디가 늘 같아, 앞서 돈 시험이 멈추며 남긴 「끊은 줄」이 있으면
 * 직원 등록이 「예전에 다른 직원이 쓰던 아이디」로 거절돼 지우기를 겹쳐 보기도 전에 실패했다(전체 시험에서 한 번 그랬음)
 */
async function clean() {
  await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [T]);
  for (const [level, t, id, name] of [[2, "REPORT_CATEGORY2", "NUM", "SUBCATE_TIT"], [1, "REPORT_CATEGORY1", "cate_num", "cate_title"]] as const) {
    await exec(`DELETE FROM app_cate_off WHERE level = ${level} AND cate_id IN (SELECT ${id} FROM ${t} WHERE ${name} LIKE ?)`, [likeStart(T)]);
    await exec(`DELETE FROM ${t} WHERE ${name} LIKE ?`, [likeStart(T)]);
  }
  await exec("DELETE FROM app_card_off WHERE card_id IN (SELECT num FROM fone_card WHERE card_name LIKE ?)", [likeStart(T)]);
  await exec("DELETE FROM app_partner_info WHERE partner_num IN (SELECT num FROM fone_partners WHERE company LIKE ?)", [likeStart(T)]);
  await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_card WHERE card_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_client WHERE partner_name LIKE ?", [likeStart(T)]);
  for (const i of ["a", "b"]) for (const t of ["fone_member", "app_session_cut", "app_member_auth"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [`${T}${i}`]);
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  c1 = (await insertCate1(`${T}대`)).insertId;
  c2 = (await insertCate2({ cate_num: c1, cate_title: `${T}대` } as never, `${T}소`, 1)).insertId;
  card = (await insertCard(`${T}카드`, `${T}-0001`)).insertId;
  client = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}고객`, `${T}C`])).insertId;
});

afterAll(async () => { if (up) await clean(); await pool().end(); });

const lineWith = (cate: number, c: import("mysql2/promise").PoolConnection) =>
  exec("INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate2_num, quo_remark, app_date) VALUES (0, ?, ?, ?, '2026-12-17 00:00:00')", [c1, cate, T], c);
const inUse = (n: number) => async (db: Parameters<typeof usageOfCate>[2]) => {
  const used = await usageOfCate(2, n, db);
  return used ? `사용 중이어서 ${used}` : "";
};

describe("분류 지우기와 줄 저장이 겹칠 때", () => {
  it("저장이 먼저 분류를 잡으면, 지우기는 저장이 끝나길 기다렸다가 새 줄을 세고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const save = holdOpen(async (c) => {
      await resolveCategory(c1, c2, "", "", c);
      await lineWith(c2, c);
    });
    await save.started;
    const del = deleteCate2(c2, verOf(await getCate2(c2), CATE2_VER), inUse(c2)).then(() => "지움", (e: Error) => e.message);
    await wait(300);
    save.release();
    await save.done;
    expect(await del).toMatch(/사용 중이어서 1/);
    expect(await one("SELECT NUM FROM REPORT_CATEGORY2 WHERE NUM = ?", [c2])).toBeDefined();
    await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [T]);
  });

  it("지우기가 먼저 분류를 잡으면, 저장은 기다렸다가 「그사이 없어졌습니다」로 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const extra = (await insertCate2({ cate_num: c1, cate_title: `${T}대` } as never, `${T}소2`, 2)).insertId;
    const del = deleteCate2(extra, verOf(await getCate2(extra), CATE2_VER), async () => (await gate, ""));
    await wait(200);
    const save = tx(async (c) => {
      await resolveCategory(c1, extra, "", "", c);
      await lineWith(extra, c);
    }).then(() => "저장됨", (e: Error) => e.message);
    await wait(300);
    release();
    expect(await del).toBe(true);
    expect(await save).toMatch(/그사이 삭제되었습니다/);
    expect(await one("SELECT num FROM QUOTATION_LINE WHERE cate2_num = ?", [extra])).toBeUndefined();
  });

  it("고치는 줄에 이미 적힌(분류표에 없는) 옛 분류는 그대로 저장할 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(tx((c) => resolveCategory(c1, 987654, "", "", c, { cate1: c1, cate2: 987654 }))).resolves.toBeDefined();
    await expect(tx((c) => resolveCategory(c1, 987654, "", "", c))).rejects.toThrow(/그사이 삭제되었습니다/);
  });
});

describe("카드·클라이언트 지우기와 저장이 겹칠 때", () => {
  it("카드: 지우기가 먼저면 사용 저장이 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const del = deleteCard(card, verOf(await getCard(card), CARD_MASTER_VER), async () => (await gate, ""));
    await wait(200);
    const save = tx((c) => holdCard(`${T}-0001`, c)).then(() => "저장됨", (e: Error) => e.message);
    await wait(300);
    release();
    expect(await del).toBe(true);
    expect(await save).toMatch(/그사이 삭제되었습니다/);
  });

  it("클라이언트: 저장이 먼저 잡으면 지우기는 기다렸다가 다시 센다", async (ctx) => {
    if (!up) return ctx.skip();
    let counted = -1;
    const save = holdOpen((c) => holdClient(`${T}C`, c));
    expect(await save.started).toBe(`${T}고객`);
    const del = deleteClient(client, verOf(await getClient(client), CLIENT_VER), async (db) => {
      counted = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_client WHERE num = ?", [client], db))?.n);
      return "쓰는 곳 있음";
    }).then(() => "지움", (e: Error) => e.message);
    await wait(300);
    expect(counted).toBe(-1); // 저장이 끝나기 전에는 세지 않는다(잠금을 기다림)
    save.release();
    await save.done;
    expect(await del).toBe("쓰는 곳 있음");
  });
});

describe("지우기의 세기와 기록", () => {
  it("잠근 뒤 읽은 지금 모습으로 세고 적으며, 기록이 실패하면 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}지금이름`, `${T}Z`])).insertId;
    const seen: (string | null)[] = [];
    const ver = verOf(await getClient(id), CLIENT_VER);
    const why = async (_c: unknown, now: { partner_name: string | null }) => (seen.push(now.partner_name), "");
    await expect(deleteClient(id, ver, why, async () => { throw new Error("기록 실패"); })).rejects.toThrow("기록 실패");
    expect(await one("SELECT num FROM fone_client WHERE num = ?", [id])).toBeTruthy();
    expect(await deleteClient(id, ver, why, async (_c, before) => seen.push(before.partner_name))).toBe(true);
    expect(seen).toEqual([`${T}지금이름`, `${T}지금이름`, `${T}지금이름`]);
    expect(await deleteClient(id, ver, why)).toBe(false);
  });
});

describe("사용 중지와 저장이 겹칠 때", () => {
  type C = import("mysql2/promise").PoolConnection;
  /** off: 사용 중지(alsoDo 를 넘겨 열린 채로 둔다), hold: 저장이 그것을 새로 고름, keep: 이미 적혀 있던 것을 그대로 둠 */
  const both = async (off: (on: boolean, also?: (c: C) => Promise<unknown>) => Promise<boolean>, hold: (c: C) => Promise<unknown>, keep: (c: C) => Promise<unknown>) => {
    // 저장이 먼저면 사용 중지가 기다린다
    const save = holdOpen(hold);
    await save.started;
    let stopped = false;
    const wait1 = off(true).then((r) => ((stopped = true), r));
    await wait(300);
    expect(stopped).toBe(false);
    save.release();
    await save.done;
    expect(await wait1).toBe(true);
    expect(await off(false)).toBe(true);
    // 사용 중지가 먼저면 저장이 기다렸다가 멈춘다
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const stop = off(true, () => gate);
    await wait(200);
    const late = tx(hold).then(() => "저장됨", (e: Error) => e.message);
    await wait(300);
    release();
    expect(await stop).toBe(true);
    expect(await late).toMatch(/사용 중지/);
    await expect(tx(keep)).resolves.not.toThrow();
    expect(await off(false)).toBe(true);
  };
  it("업체 (같은 이름의 다른 등록이 사용 중이면 고를 수 있다)", async (ctx) => {
    if (!up) return ctx.skip();
    const co = `${T}업체`;
    const n = (await exec("INSERT INTO fone_partners (company) VALUES (?)", [co])).insertId;
    await both((on, also) => setPartnerOff(n, on, "t", also).then((r) => r.done), (c) => holdPartner(co, c), (c) => holdPartner(co, c, ` ${co}`));
    await exec("INSERT INTO fone_partners (company) VALUES (?)", [co]);
    await setPartnerOff(n, true, "t");
    await expect(tx((c) => holdPartner(co, c))).resolves.toBeUndefined();
    await expect(tx((c) => holdPartner(`${T}등록에 없는 이름`, c))).resolves.toBeUndefined();
  });
  it("보유 법인카드", async (ctx) => {
    if (!up) return ctx.skip();
    const no = `${T}-0002`;
    const n = (await insertCard(`${T}카드2`, no)).insertId;
    await both((on, also) => setCardOff(n, on, "t", also), (c) => holdCard(no, c), (c) => holdCard(no, c, no));
  });
  it("대분류·소분류", async (ctx) => {
    if (!up) return ctx.skip();
    const hold = (c: C) => resolveCategory(c1, c2, "", "", c);
    const keep = (c: C) => resolveCategory(c1, c2, "", "", c, { cate1: c1, cate2: c2 });
    await both((on, also) => setCateOff(1, c1, on, "t", also), hold, keep);
    await both((on, also) => setCateOff(2, c2, on, "t", also), hold, keep);
  });
});

describe("관리팀 둘이 서로를 동시에 지울 때", () => {
  it("하나만 지워지고 관리팀 계정이 하나는 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const mk = async (id: string) =>
      (await insertMember({ neo_id: id, neo_name: id, neo_team: "", neo_subteam: ADMIN_SUBTEAM, neo_manager: "", neo_auth: 1, neo_mail: "" }, "race-pass-1234")).no;
    const a = await mk(`${T}a`), b = await mk(`${T}b`);
    const others = await rows<{ neo_no: number; neo_auth: number | null }>(
      `SELECT neo_no, neo_auth FROM fone_member WHERE ${adminTeamSql("neo_subteam")} AND ${activeSql("")} AND neo_no NOT IN (?, ?)`, [a, b]);
    try {
      for (const o of others) await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_no = ?", [o.neo_no]);
      const [va, vb] = [verOf(await getMemberByNo(a), MEMBER_VER), verOf(await getMemberByNo(b), MEMBER_VER)];
      const out = await Promise.allSettled([deleteMember(a, va), deleteMember(b, vb)]);
      expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const failed = out.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(failed.reason?.message)).toBe(LAST_ADMIN);
      expect(Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_member WHERE ${adminTeamSql("neo_subteam")} AND ${activeSql("")}`))?.n)).toBe(1);
    } finally {
      for (const o of others) await exec("UPDATE fone_member SET neo_auth = ? WHERE neo_no = ?", [o.neo_auth, o.neo_no]);
    }
  });
});
