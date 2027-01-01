/**
 * 클라이언트·보유 법인카드·비용 분류(전체 검토 2026-12-28): 삭제도 화면 지문을 견주기, 안내에 지금 이름 쓰기, 옛 자료의 빈칸·겹친 번호,
 * 비슷한 이름 확인 표시. 서버 동작을 그대로 부르고 만든 자료는 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/clients" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireMgmt: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import { newOnceToken } from "@/lib/onceToken";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { dbUp } from "./dbUp";
import type { Member } from "@/lib/roles";
import { STALE_DELETE, verOf } from "@/lib/ver";
import {
  CARD_MASTER_VER, CATE1_VER, CATE2_VER, cardUseCount, cate2CountOf, cate2NameTaken, CLIENT_VER, clientByName, clientProjectCount, getCard, getCate1, getCate2, getClient,
  holdClient, insertCard, insertCate1, insertCate2, listCate2, listClients, renameCate1, setCateOff, stoppedCardNote, updateCard, updateCate2, updateClient,
} from "@/lib/repo/masters";
import { removeClient } from "@/app/(app)/clients/actions";
import { removeCard, saveCard, toggleCard } from "@/app/(app)/cards/master/actions";
import { addCate1, addCate2, moveCate2Action, removeCate1, removeCate2, toggleCate } from "@/app/(app)/settings/categories/actions";
import { similarLeft, similarMark } from "@/lib/partnerRules";
import { nameHits } from "@/components/SimilarNameInput";
import { likeStart } from "./likeStart";

const T = "__mk";
const admin: Member = { neo_no: 0, neo_id: "__mk_admin", neo_name: "기준시험", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
type C = import("mysql2/promise").PoolConnection;

async function send(act: (fd: FormData) => Promise<unknown>, v: Record<string, string>): Promise<{ msg: string; error: string }> {
  const fd = new FormData();
  fd.set("_once", newOnceToken());
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  try { await act(fd); } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const p = new URL(e.url, "http://x").searchParams;
    return { msg: p.get("msg") ?? "", error: p.get("error") ?? "" };
  }
  throw new Error("이동하지 않음");
}
/** 원본 행을 잠근 채 열어 둔 트랜잭션 */
function holdOpen(fn: (c: C) => Promise<unknown>) {
  let release!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const started = new Promise<void>((r) => (ready = r));
  const done = tx(async (c) => { await fn(c); ready(); await gate; });
  return { started, release, done };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const clean = async () => {
  await exec("DELETE FROM CARD_USED WHERE used_reason = ?", [T]);
  await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [T]);
  await exec("DELETE FROM app_card_off WHERE card_id IN (SELECT num FROM fone_card WHERE card_name LIKE ?)", [likeStart(T)]);
  await exec("DELETE FROM fone_card WHERE card_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_client WHERE partner_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM app_cate_off WHERE (level = 2 AND cate_id IN (SELECT NUM FROM REPORT_CATEGORY2 WHERE SUBCATE_TIT LIKE ?)) OR (level = 1 AND cate_id IN (SELECT cate_num FROM REPORT_CATEGORY1 WHERE cate_title LIKE ?))", [likeStart(T), likeStart(T)]);
  await exec("DELETE FROM REPORT_CATEGORY2 WHERE SUBCATE_TIT LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_title LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [admin.neo_id]);
};
let up = false;
beforeAll(async () => {
  who.me = admin;
  up = await dbUp();
  if (up) await clean();
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});
const client = async (name: string, code: string) => (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, code])).insertId;

describe("비슷한 이름 확인 표시", () => {
  it("번호가 같아도 그곳 이름이 바뀌었으면 다시 묻는다", () => {
    const ok = similarMark([{ num: 12, name: "가나기획" }, { num: 3, name: '큰"따옴표' }]);
    expect(similarLeft([{ num: 12, name: "가나기획" }, { num: 3, name: '큰"따옴표 ' }], ok)).toEqual([]);
    expect(similarLeft([{ num: 12, name: "가나기획실" }], ok)).toHaveLength(1);
    expect(similarLeft([{ num: 2, name: "가나기획" }], ok)).toHaveLength(1);
    expect(similarLeft([{ num: 12, name: "가나기획" }], "")).toHaveLength(1);
  });
  it("이름이 같은 등록도 하나씩 보이고, 저장이 막을 이름은 확인을 묻지 않는다", () => {
    const list = [{ num: 1, name: "가나기획" }, { num: 2, name: "가나기획" }, { num: 3, name: "LG CNS" }];
    expect(nameHits(list, "가나기획실", false).hits.map((h) => h.num)).toEqual([1, 2]);
    expect(nameHits(list, "lgcns", true)).toEqual({ taken: list[2], hits: [] });
    expect(nameHits(list, "LGCNS", false)).toEqual({ taken: undefined, hits: [list[2]] });
  });
  it("화면과 저장이 같은 이름으로 본다: 탭이 든 옛 이름", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await client(`${T}LG\tCNS`, `${T}lg`);
    expect((await clientByName(`${T}lgcns`))?.num).toBe(id);
    expect(await clientByName(`${T}lgcns`, id)).toBeUndefined();
  });
});

describe("삭제도 화면을 연 뒤 바뀌었으면 멈춘다", () => {
  it("클라이언트·카드·대분류·소분류", async (ctx) => {
    if (!up) return ctx.skip();
    const cl = await client(`${T}고객`, `${T}c1`), card = (await insertCard(`${T}카드`, `${T}-1`)).insertId;
    const c1 = (await insertCate1(`${T}대`)).insertId, c2 = (await insertCate2((await getCate1(c1))!, `${T}소`, 1)).insertId;
    const cases = [
      { act: removeClient, id: cl, ver: async () => verOf(await getClient(cl), CLIENT_VER), change: async (v: string) => updateClient(cl, v, { name: `${T}고객2`, code: `${T}c1` }) },
      { act: removeCard, id: card, ver: async () => verOf(await getCard(card), CARD_MASTER_VER), change: async (v: string) => updateCard(card, v, `${T}카드2`, `${T}-1`) },
      { act: removeCate2, id: c2, ver: async () => verOf(await getCate2(c2), CATE2_VER), change: async (v: string) => updateCate2(c2, c1, v, `${T}소2`, 1) },
      { act: removeCate1, id: c1, ver: async () => verOf(await getCate1(c1), CATE1_VER), change: async (v: string) => renameCate1(c1, v, `${T}대2`) },
    ];
    for (const x of cases) {
      const seen = await x.ver();
      await x.change(seen);
      expect((await send(x.act, { num: String(x.id), _ver: seen })).error).toBe(STALE_DELETE);
      expect((await send(x.act, { num: String(x.id) })).error).toBe(STALE_DELETE);
      expect((await send(x.act, { num: String(x.id), _ver: await x.ver() })).msg).toMatch(/삭제했습니다|지웠습니다/);
    }
  });
  it("이미 사용 중지한 분류가 쓰이고 있으면 「사용 중지를 눌러 달라」고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}쓰임`)).insertId;
    await exec("INSERT INTO QUOTATION_LINE (pro_num, cate1_num, quo_remark) VALUES (0, ?, ?)", [c1, T]);
    await setCateOff(1, c1, true, "t");
    const r = await send(removeCate1, { num: String(c1), _ver: verOf(await getCate1(c1), CATE1_VER) });
    expect(r.error).toContain("이미 사용 중지한 분류라");
  });
});

describe("사용 중지·다시 사용 안내", () => {
  it("기다리는 동안 이름이 바뀌면 새 이름으로 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = (await insertCard(`${T}옛카드`, `${T}-2`)).insertId;
    const h = holdOpen((c) => exec("UPDATE fone_card SET card_name = ? WHERE num = ?", [`${T}새카드`, card], c));
    await h.started;
    const r = send(toggleCard, { num: String(card), stop: "1" });
    await wait(300);
    h.release();
    await h.done;
    expect((await r).msg).toContain(`「${T}새카드」`);
    expect((await send(toggleCard, { num: String(card), stop: "1" })).msg).toContain(`「${T}새카드」는 이미 사용 중지`);
  });
  it("대분류가 사용 중지면 소분류를 다시 써도 아직 고를 수 없다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}윗분류`)).insertId, c2 = (await insertCate2((await getCate1(c1))!, `${T}아랫분류`, 1)).insertId;
    await setCateOff(2, c2, true, "t");
    await setCateOff(1, c1, true, "t");
    const r = await send(toggleCate, { level: "2", num: String(c2), stop: "0" });
    expect(r.msg).toContain("아직 선택할 수 없습니다");
    expect(r.msg).toContain(`${T}윗분류`);
    expect(r.msg).not.toContain("다시 사용할 수 있게 했습니다");
    await setCateOff(2, c2, true, "t");
    await setCateOff(1, c1, false, "t");
    expect((await send(toggleCate, { level: "2", num: String(c2), stop: "0" })).msg).toContain("다시 사용할 수 있게 했습니다");
  });
});

describe("다시 온 등록·순서 칸", () => {
  it("같은 추가가 동시에 두 번 와도 한 번만 저장하고 겹친다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [act, v] of [[saveCard, { card_name: `${T}동시`, card_num: "0001" }], [addCate1, { title: `${T}동시` }]] as const) {
      const fields = { ...v, _once: newOnceToken() };
      const out = await Promise.all([send(act, fields), send(act, fields)]);
      expect(out.map((o) => o.error)).toEqual(["", ""]);
    }
    expect(await rows("SELECT num FROM fone_card WHERE card_name = ?", [`${T}동시`])).toHaveLength(1);
    expect(await rows("SELECT cate_num FROM REPORT_CATEGORY1 WHERE cate_title = ?", [`${T}동시`])).toHaveLength(1);
  });
  it("새 소분류는 맨 끝에 놓이고, 순서 값이 겹친 옛 자료도 ▲▼ 로 한 칸씩 옮겨진다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}순서`)).insertId, c = (await getCate1(c1))!;
    const names = async () => (await listCate2()).filter((x) => Number(x.CATE_NUM) === c1).map((x) => x.SUBCATE_TIT.slice(T.length));
    const num = Object.fromEntries(await Promise.all(["가", "나", "다"].map(async (n) => [n, (await insertCate2(c, `${T}${n}`, 3)).insertId]))) as Record<string, number>;
    await exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_ALIGN = 3 WHERE CATE_NUM = ?", [String(c1)]);
    const first = await names();
    expect(new Set(first)).toEqual(new Set(["가", "나", "다"]));
    expect((await send(addCate2, { c1: String(c1), title: `${T}라` })).msg).toContain("추가했습니다");
    expect(await names()).toEqual([...first, "라"]);
    // 가운데 것을 위로. 같은 단추가 두 번 와도 한 칸만 옮긴다
    const [a, b, d] = first, up2 = { num: String(num[b]), up: String(num[a]) };
    expect((await send(moveCate2Action, up2)).msg).toContain("1번째로 옮겼습니다");
    expect((await send(moveCate2Action, up2)).msg).toBe("바뀐 내용이 없습니다.");
    expect(await names()).toEqual([b, a, d, "라"]);
    expect((await send(moveCate2Action, { num: String(num[b]), down: String(num[d]) })).msg).toContain("3번째로 옮겼습니다");
    expect(await names()).toEqual([a, d, b, "라"]);
    // 이웃이 그사이 지워졌으면 옮기지 않고 알린다
    await exec("DELETE FROM REPORT_CATEGORY2 WHERE NUM = ?", [num[d]]);
    expect((await send(moveCate2Action, { num: String(num[b]), up: String(num[d]) })).error).toContain("그사이 소분류가 삭제되어");
    expect(await names()).toEqual([a, b, "라"]);
  });
});

describe("옛 자료의 빈칸·겹친 번호", () => {
  it("코드·번호가 빈칸뿐이면 아무 프로젝트·사용 내역도 제 것으로 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO CARD_USED (card_gbn, used_reason, used_money) VALUES ('', ?, 1)", [T]);
    const id = await client(`${T}빈코드`, "\t");
    expect(await clientProjectCount("\t")).toBe(0);
    expect(await cardUseCount(" \t")).toBe(0);
    expect(Number((await listClients(`${T}빈코드`))[0].projects)).toBe(0);
    await exec("DELETE FROM fone_client WHERE num = ?", [id]);
  });
  it("같은 코드의 클라이언트가 둘이면 아무나 고르지 않고 멈추고, 적혀 있던 프로젝트는 그 이름 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await client(`${T}겹침1`, `${T}dup`);
    await client(`${T}겹침2`, `${T}dup\t`);
    await expect(tx((c) => holdClient(`${T}dup`, c))).rejects.toThrow("둘 이상이라");
    expect(await tx((c) => holdClient(`${T}dup`, c, { code: `${T}dup `, name: `${T}겹침2` }))).toBe(`${T}겹침2`);
  });
  it("같은 번호의 카드가 둘이면 번호를 바꿔도 사용 내역을 옮기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const ids: number[] = [];
    for (const n of [1, 2]) ids.push((await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [`${T}쌍${n}`, `${T}-9`])).insertId);
    await exec("INSERT INTO CARD_USED (card_gbn, used_reason, used_money) VALUES (?, ?, 1)", [`${T}-9`, T]);
    expect(await updateCard(ids[0], verOf(await getCard(ids[0]), CARD_MASTER_VER), `${T}쌍1`, `${T}-8`)).toMatchObject({ shared: true, moved: 0 });
    expect(await cardUseCount(`${T}-9`)).toBe(1);
    expect(await updateCard(ids[1], verOf(await getCard(ids[1]), CARD_MASTER_VER), `${T}쌍2`, `${T}-7`)).toMatchObject({ shared: false, moved: 1 });
  });
  it("등록이 없어진 카드번호도 적혀 있던 내역에서는 그대로 두고, 새로는 까닭을 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await stoppedCardNote(`${T}-없음`, `${T}-없음\t`)).toBe("");
    expect(await stoppedCardNote(`${T}-없음`)).toContain("등록되어 있지 않습니다");
    expect(await stoppedCardNote("")).toBe("사용한 카드를 선택해 주세요.");
  });
  it("대분류 번호가 「07」처럼 적힌 옛 소분류도 세고 이름을 함께 바꾼다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}영`)).insertId;
    await exec("INSERT INTO REPORT_CATEGORY2 (CATE_TIT, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN) VALUES ('옛', ?, ?, 1)", [` 0${c1}`, `${T}영소`]);
    expect(await cate2CountOf(c1)).toBe(1);
    expect(await cate2NameTaken(c1, `${T}영소`)).toBe(true);
    await renameCate1(c1, verOf(await getCate1(c1), CATE1_VER), `${T}영2`);
    expect((await one<{ t: string }>("SELECT CATE_TIT t FROM REPORT_CATEGORY2 WHERE SUBCATE_TIT = ?", [`${T}영소`]))?.t).toBe(`${T}영2`);
  });
});

describe("잠그는 차례", () => {
  it("카드번호 바꾸기는 견적 줄을 기다리는 동안 카드 사용을 잡고 있지 않는다(분류 이름 바꾸기와 서로 기다리지 않게)", async (ctx) => {
    if (!up) return ctx.skip();
    const card = (await insertCard(`${T}차례`, `${T}-5`)).insertId;
    const use = (await exec("INSERT INTO CARD_USED (card_gbn, used_reason, used_money) VALUES (?, ?, 1)", [`${T}-5`, T])).insertId;
    const line = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company, card_num, pay_status, quo_remark) VALUES (0, ?, ?, '법카사용', ?)", [`${T}-5`, use, T])).insertId;
    const h = holdOpen((c) => one("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [line], c));
    await h.started;
    const edit = updateCard(card, verOf(await getCard(card), CARD_MASTER_VER), `${T}차례`, `${T}-6`);
    await wait(400);
    const free = await tx((c) => one("SELECT num FROM CARD_USED WHERE num = ? FOR UPDATE SKIP LOCKED", [use], c));
    h.release();
    await h.done;
    expect(free).toBeTruthy();
    expect(await edit).toMatchObject({ moved: 2 });
  });
});
