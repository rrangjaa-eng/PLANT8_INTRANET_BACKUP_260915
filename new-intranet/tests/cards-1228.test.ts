/**
 * 2026-12-28 검토: 법인카드 사용과 견적 화면의 카드 항목에서 찾은 것. 서버 동작을 그대로 불러 본다.
 * 팀장 승인을 푸는 규칙은 tests/card-return.test.ts. DB 시험은 로컬 DB에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }), usePathname: () => "/cards", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import { markReturned } from "./returnedCard";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { newOnceToken } from "@/lib/onceToken";
import type { Member } from "@/lib/roles";
import { LINE_STATUS } from "@/lib/rules";
import { STALE_DELETE, STALE_SAVE, verOf } from "@/lib/ver";
import { CARD_VER, cardDeleteSeen, countReturned, deleteCardUse, getCardUse, insertCardUses, listCardUses, updateCardUse, type CardUseInput } from "@/lib/repo/cards";
import { getLine, LINE_DELETE_VER, LINE_VER, listLines, type LineRow } from "@/lib/repo/lines";
import { pickableCates } from "@/lib/repo/masters";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { cardDeleteAsk } from "@/lib/cardKinds";
import { isFreeCate2 } from "@/lib/cateRules";
import { lockLinesForEdit } from "@/lib/repo/lineLock";
import CardsPage from "@/app/(app)/cards/page";
import { kstYear } from "@/lib/dates";
import { removeCardUse, saveCardUse } from "@/app/(app)/cards/actions";
import { addQuoteLines, removeLine, saveLinesBulk } from "@/app/(app)/projects/lineActions";

const T = "__c1228";
const staff: Member = { neo_no: 0, neo_id: `${T}_a`, neo_name: "카드직원", neo_team: "기획실", neo_subteam: "__t팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const owner: Member = { ...staff, neo_id: `${T}_o`, neo_name: "행사등록자" };
const admin: Member = { ...staff, neo_id: `${T}_m`, neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" };
const item = { used_date: "2026.11.20", used_name: "카드직원", reason: "식대", money: 30000, remark: "" };
const ver = async (n: number) => verOf(await getCardUse(n), CARD_VER);
/** 삭제 단추가 보내는 지문: 내역과 딸린 견적 항목 */
const delVer = async (n: number) => (await cardDeleteSeen([(await getCardUse(n))!])).get(n)!;
const linesOf = (n: number) => rows<LineRow>("SELECT * FROM QUOTATION_LINE WHERE card_num = ? ORDER BY num", [n]);

let up = false, pro = 0, pro2 = 0, cate1 = 0, cate2 = 0, cateName = "";
let v: CardUseInput;
const clean = async () => {
  const mine = [T.length, T];
  const ps = (await rows<{ n: number }>("SELECT pro_num n FROM fone_project WHERE LEFT(writeid, ?) = ?", mine)).map((r) => r.n);
  for (const p of ps) {
    await exec("DELETE FROM app_payment_line WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)", [p]);
    for (const t of ["QUOTATION_PAYMENT", "QUOTATION_LINE", "app_approval_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [p]);
  }
  await exec("DELETE R FROM app_card_return R JOIN CARD_USED C ON C.num = R.card_use_num WHERE LEFT(C.writeID, ?) = ?", mine);
  await exec("DELETE FROM CARD_USED WHERE LEFT(writeID, ?) = ?", mine);
  await exec("DELETE FROM fone_card WHERE LEFT(card_num, ?) = ?", mine);
  await exec("DELETE FROM fone_member WHERE LEFT(neo_id, ?) = ?", mine);
  await exec("DELETE FROM app_audit_log WHERE LEFT(actor_id, ?) = ?", mine);
};
const project = async (name: string) => (await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, '__t팀', 'common', '2026.11.20')", [`${T}${name}`, owner.neo_id])).insertId;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  const { c1, c2 } = await pickableCates();
  const sub = c2.find((x) => !isFreeCate2(x.NUM) && c1.some((k) => k.cate_num === Number(x.CATE_NUM)))!;
  [cate1, cate2, cateName] = [Number(sub.CATE_NUM), sub.NUM, c1.find((k) => k.cate_num === Number(sub.CATE_NUM))!.cate_title];
});
beforeEach(async () => {
  if (!up) return;
  await clean();
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t카드', ?), ('__t중지할카드', ?)", [T, `${T}off`]);
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '기획실', '__t팀', '', 1)", [staff.neo_id, staff.neo_name]);
  [pro, pro2] = [await project("가"), await project("나")];
  v = { cate1, cate2, cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "__t팀", card_gbn: T, event_num: pro };
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

/** 서버 동작을 부르고 돌아온 화면의 안내 글을 읽는다 */
async function say(act: (fd: FormData) => Promise<unknown>, me: Member, f: Record<string, string | number | string[]>): Promise<string> {
  who.me = me;
  const fd = new FormData();
  for (const [k, x] of Object.entries(f)) for (const y of Array.isArray(x) ? x : [x]) fd.append(k, String(y));
  try {
    await act(fd);
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URLSearchParams(e.url.split("?")[1]);
    return q.get("error") ?? q.get("msg") ?? "";
  }
  return "";
}
const cardForm = (o: Record<string, string | number | string[]> = {}) => ({
  gubun: "", event_num: pro, neo_subteam: "__t팀", card_gbn: T, cate1, cate2, cate1_text: "", cate2_text: "",
  used_date: "2026-11-20", used_name: staff.neo_name, used_name_text: "", used_reason: "식대", used_money: "30,000", used_remark: "", ...o,
});
const logs = (kind: string) => rows<{ action: string; pro_num: number; detail: string }>("SELECT * FROM app_audit_log WHERE kind = ? AND LEFT(actor_id, ?) = ? ORDER BY id", [kind, T.length, T]);
const bind = async (proNum: number, line: number) => {
  const n = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, ?, 1, 'N', 'N', 'N')", [proNum, staff.neo_id])).insertId;
  await tx((c) => setPaymentLines(n, [line], c));
  return n;
};

/** 목록 화면(HTML). 스스로 자료를 읽는 부품은 없다 */
const cardsHtml = async (me: Member, q: Record<string, string>) => {
  who.me = me;
  return renderToStaticMarkup(await CardsPage({ searchParams: Promise.resolve(q) })).replaceAll("<!-- -->", "");
};
describe("등록한 내역이 목록에 보인다 (보고서 7번)", () => {
  const Y = kstYear();
  const save = async (used: string, back: string, reason: string, more: Record<string, string | string[]> = {}) => {
    who.me = staff;
    const fd = new FormData();
    for (const [k, x] of Object.entries({ ...cardForm({ used_date: used, used_reason: reason, ...more }), back, _once: newOnceToken() })) for (const y of Array.isArray(x) ? x : [x]) fd.append(k, String(y));
    const e = await saveCardUse(fd).then(() => null, (e: unknown) => e);
    if (!(e instanceof Moved)) throw e;
    const q = Object.fromEntries(new URLSearchParams(e.url.split("?")[1]));
    expect(q.error).toBeUndefined();
    return q;
  };
  const rowsOf = (html: string) => [...html.matchAll(/<tr><td class="m-hide keep code">(\d*)<\/td>.*?<td class="wrap m-title ev">(?:<a[^>]*>)?([^<]*)/g)].map((m) => [m[1], m[2]]);
  it("처음 화면은 사용일이나 등록일이 올해인 것이고, 건수·합계도 같다. 지난해만 고르면 사용일로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    await save(`${Y - 1}-12-31`, "/cards", "지난해쓴것");
    await save(`${Y + 1}-01-02`, "/cards", "다음해쓸것");
    const [old] = await insertCardUses(v, [{ ...item, used_date: `${Y - 1}.06.01`, reason: "지난해등록" }], staff);
    await exec("UPDATE CARD_USED SET app_date = ? WHERE num = ?", [`${Y - 1}-06-02 10:00:00`, old]);
    const html = await cardsHtml(staff, { view: "mine" });
    expect(html).toContain(`<option value="${Y}+" selected="">${Y} + 올해 등록</option>`);
    expect(rowsOf(html).map((r) => r[1]).sort()).toEqual(["다음해쓸것", "지난해쓴것"]);
    const f = { writer: staff.neo_name! };
    expect(await listCardUses({ ...f, year: `${Y}+` }, staff, 0, 10)).toMatchObject({ total: 2, money: 60000 });
    expect((await listCardUses({ ...f, year: String(Y) }, staff, 0, 10)).total).toBe(0);
    expect((await listCardUses({ ...f, year: String(Y - 1) }, staff, 0, 10)).total).toBe(2);
  });
  it("조건을 걸어 두고 등록해 목록에 없을 때만 맨 위에 함께 보이고, 건수·합계에는 넣지 않는다. 볼 수 없는 번호는 보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const back = `/cards?year=${Y}&view=mine`;
    const q = await save([`${Y - 1}-12-30`, `${Y - 1}-12-31`] as never, back, ["하나", "둘"] as never, { used_name: [staff.neo_name!, staff.neo_name!], used_name_text: ["", ""], used_money: ["1,000", "2,000"], used_remark: ["", ""] });
    expect(q.msg).toContain("2건 등록했습니다");
    const html = await cardsHtml(staff, q);
    expect(rowsOf(html)).toEqual([["", "둘"], ["", "하나"]]);
    expect(html).toContain("<b>0건</b>");
    // 안내를 지난 주소(다시 열기)에는 없다
    expect(rowsOf(await cardsHtml(staff, { year: String(Y), view: "mine" }))).toEqual([]);
    // 조건에 드는 것은 두 번 나오지 않는다
    const again = await save(`${Y}-01-01`, back, "올해것");
    expect(rowsOf(await cardsHtml(staff, again))).toEqual([["1", "올해것"]]);
    // 고쳐서 조건을 벗어난 것도 같다
    const n = Number((await one<{ num: number }>("SELECT num FROM CARD_USED WHERE used_reason = '올해것' AND writeID = ?", [staff.neo_id]))!.num);
    const moved = await save(`${Y - 1}-05-05`, back, "올해것", { num: String(n), _ver: await ver(n) });
    expect(rowsOf(await cardsHtml(staff, moved))).toEqual([["", "올해것"]]);
    // 남의 번호를 주소에 적어도 보이지 않는다
    await exec("UPDATE fone_project SET common_project = 'team', subteam = '__t다른팀' WHERE pro_num = ?", [pro]);
    await exec("UPDATE CARD_USED SET writeID = 'zz', writer = 'zz', used_name = 'zz', neo_subteam = '__t다른팀', neo_team = '기획실' WHERE num = ?", [n]);
    expect(await cardsHtml(staff, { year: String(Y), showline: String(n) })).not.toContain("올해것");
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ?", [n]);
    await exec("DELETE FROM CARD_USED WHERE num = ?", [n]);
  });
});

describe("삭제를 물을 때 (보고서 16번)", () => {
  it("어느 내역인지 업체·금액·사용일을 말한다. 빈 업체와 환불도", async (ctx) => {
    expect(cardDeleteAsk({ used_reason: "식당", used_money: 1000, used_date: "2026.12.20" })).toBe("식당 1,000원(2026.12.20) 내역을 삭제하시겠습니까?");
    expect(cardDeleteAsk({ used_reason: " ", used_money: -50000, used_date: "2026-12-20" })).toBe("(업체 없음) -50,000원(2026.12.20) 내역을 삭제하시겠습니까?");
    for (const p of ["cards/page.tsx", "projects/[id]/lines/page.tsx"]) expect(fs.readFileSync(`src/app/(app)/${p}`, "utf8"), p).toContain("cardDeleteAsk(");
    if (!up) return ctx.skip();
    await insertCardUses(v, [{ ...item, reason: "식당", money: 1000 }], staff);
    const html = await cardsHtml(staff, { view: "mine" });
    expect(html).toContain("식당 사용 내역");
  });
});

describe("카드 사용과 견적 항목", () => {
  it("페이먼트에 묶인 항목이면 지우기·옮기기를 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    const pay = await bind(pro, (await linesOf(n))[0].num);
    const why = `P.NO ${pay}`;
    await expect(deleteCardUse(n, await delVer(n), admin)).rejects.toThrow(why);
    await expect(updateCardUse(n, await ver(n), { ...v, event_num: pro2 }, item, admin)).rejects.toThrow(why);
    expect((await linesOf(n)).map((l) => l.pro_num)).toEqual([pro]);
    expect((await getCardUse(n))?.event_num).toBe(pro);
  });

  it("행사 없는 사용(일반관리비)에 남은 옛 항목은 저장할 때 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    await exec("UPDATE CARD_USED SET gubun = '일반관리비' WHERE num = ?", [n]);
    await updateCardUse(n, await ver(n), { ...v, gubun: "일반관리비", event_num: null }, item, admin);
    expect(await linesOf(n)).toEqual([]);
  });

  it("다른 프로젝트로 옮겨 간 카드 사용의 내용이 옛 항목의 비고로 보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [{ ...item, remark: "비밀 메모" }], staff);
    const text = async () => (await listLines(pro)).map((l) => l.remark_text).join();
    expect(await text()).toContain("비밀 메모");
    await exec("UPDATE CARD_USED SET event_num = ? WHERE num = ?", [pro2, n]);
    expect(await text()).not.toContain("비밀 메모");
  });

  it("그사이 분류가 지워졌어도 저장된 분류 이름은 그대로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    await exec("UPDATE CARD_USED SET cate1_num = 999998, cate2_num = 999999, cate1_name = '없앤 대분류', cate2_name = '없앤 소분류' WHERE num = ?", [n]);
    await updateCardUse(n, await ver(n), { ...v, cate1: 999998, cate2: 999999 }, { ...item, money: 5 }, staff);
    const c = await getCardUse(n);
    expect([c?.cate1_name, c?.cate2_name, c?.used_money]).toEqual(["없앤 대분류", "없앤 소분류", 5]);
    expect((await linesOf(n))[0].cate2_name).toBe("없앤 소분류");
  });

  it("지우기를 기다리는 사이 다른 사람이 먼저 지웠으면 지웠다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses({ ...v, gubun: "일반관리비", event_num: null }, [item], staff);
    const seen = await delVer(n);
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("DELETE FROM CARD_USED WHERE num = ?", [n]);
      const late = deleteCardUse(n, seen, admin);
      await new Promise((r) => setTimeout(r, 300));
      await c.commit();
      expect(await late).toBe(false);
    } finally {
      await c.rollback();
      c.release();
    }
  });

  it("여러 항목을 함께 저장할 때, 기다리는 사이 묶인 둘째 항목도 알아챈다", async (ctx) => {
    if (!up) return ctx.skip();
    const add = async () => (await getLine((await exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_company, pay_status) VALUES (?, ?, 1, 1, 1, 1, 1, 'x', ?)", [staff.neo_id, pro, LINE_STATUS.registered])).insertId))!;
    const [a, b] = [await add(), await add()];
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [b.num]);
      const late = Promise.allSettled([tx((t) => lockLinesForEdit([a, b], t))]);
      await new Promise((r) => setTimeout(r, 300));
      const [r] = await c.query("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, ?, 1, 'Y', 'Y', 'N')", [pro, staff.neo_id]);
      await setPaymentLines((r as { insertId: number }).insertId, [b.num], c);
      await c.commit();
      const [got] = await late;
      expect(got.status === "rejected" ? String(got.reason.message) : "저장됨").toContain("결재가 진행되어");
    } finally {
      await c.rollback();
      c.release();
    }
  });
});

describe("검색", () => {
  it("한 자리로 적힌 사용일도 기간 검색에 나오고, 빈칸이 붙은 카드번호도 카드로 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    await exec("UPDATE CARD_USED SET used_date = '2026/5/1', card_gbn = ? WHERE num = ?", [` ${T} `, n]);
    const hit = async (f: object) => (await listCardUses({ event_num: String(pro), ...f }, admin, 0, 10)).total;
    expect([await hit({ start_date: "2026-04-30", end_date: "2026-05-02" }), await hit({ start_date: "2026-05-02" }), await hit({ card: T })]).toEqual([1, 0, 1]);
  });
  it("숫자로 된 분류 이름은 분류 번호가 아니라 이름으로 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await insertCardUses(v, [item], staff);
    expect([(await listLines(pro, { cate1: String(cate1) })).length, (await listLines(pro, { cate1: cateName.trim() })).length]).toEqual([0, 1]);
  });
});

describe("등록·수정 화면에서 보낸 것", () => {
  it("등록하면 견적 항목의 변경 기록도 남고, 관리팀이 지우면 항목 삭제도 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await say(saveCardUse, staff, cardForm({ _once: newOnceToken() }))).toContain("1건 등록했습니다");
    const n = (await one<{ num: number }>("SELECT num FROM CARD_USED WHERE event_num = ?", [pro]))!.num;
    expect(await say(removeCardUse, admin, { num: n, _ver: await delVer(n) })).toContain("실행가에서도 제외했습니다");
    expect((await logs("line")).map((l) => [l.action, l.pro_num])).toEqual([["추가", pro], ["삭제", pro]]);
    expect(await say(removeCardUse, admin, { num: n, _ver: "x" })).toBe("이미 삭제된 내역입니다.");
  });

  it("다른 프로젝트로 옮기면 두 프로젝트에 항목 기록이 남고, 관리팀이 옮긴 것은 팀장 승인을 풀었다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y' WHERE pro_num IN (?, ?)", [pro, pro2]);
    const msg = await say(saveCardUse, admin, cardForm({ num: n, _ver: await ver(n), event_num: pro2 }));
    expect(msg).toContain("수정했습니다");
    expect(msg).not.toContain("팀장 승인을 해제했습니다");
    expect((await logs("line")).map((l) => [l.action, l.pro_num])).toEqual([["삭제", pro], ["추가", pro2]]);
    expect(await say(saveCardUse, staff, cardForm({ _once: newOnceToken() }))).toContain("팀장 승인을 해제했습니다");
  });

  it("칸 수가 어긋나거나 고치면서 여러 줄을 보내면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await say(saveCardUse, staff, cardForm({ _once: newOnceToken(), used_reason: ["식대", "택시"] }))).toContain("입력 칸 수가 일치하지 않습니다");
    const [n] = await insertCardUses(v, [item], staff);
    const two = Object.fromEntries(Object.entries(cardForm()).filter(([k]) => k.startsWith("used_")).map(([k, x]) => [k, [String(x), String(x)]]));
    expect(await say(saveCardUse, staff, cardForm({ num: n, _ver: await ver(n), ...two }))).toContain("입력 칸 수가 일치하지 않습니다");
  });

  it("남이 먼저 고쳤으면 적은 값의 잘못보다 그것을 먼저 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    const seen = await ver(n);
    await updateCardUse(n, seen, v, { ...item, money: 7 }, admin);
    expect(await say(saveCardUse, staff, cardForm({ num: n, _ver: seen, card_gbn: "없는카드" }))).toContain(STALE_SAVE);
  });

  it("그사이 사용 중지한 카드로는 새로 등록하지 못하고, 그 카드로 적힌 내역은 그대로 고칠 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const off = `${T}off`;
    const [n] = await insertCardUses({ ...v, card_gbn: off }, [item], staff);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [off]);
    expect(await say(saveCardUse, staff, cardForm({ num: n, _ver: await ver(n), card_gbn: off, used_remark: "메모" }))).toContain("수정했습니다");
    expect(await say(saveCardUse, staff, cardForm({ _once: newOnceToken(), card_gbn: off }))).toContain("등록되어 있지 않습니다");
    await expect(insertCardUses({ ...v, card_gbn: off }, [item], staff)).rejects.toThrow();
  });

  it("등록자가 빈 옛 내역을 고쳐도 고친 사람이 등록자가 되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], staff);
    await exec("UPDATE CARD_USED SET writer = '' WHERE num = ?", [n]);
    expect(await say(saveCardUse, admin, cardForm({ num: n, _ver: await ver(n), used_remark: "메모" }))).toContain("수정했습니다");
    expect((await getCardUse(n))?.writer).toBe("");
  });
});

describe("앞서 「내 행사 아님」으로 반환된 내역", () => {
  it("등록한 사람에게 건수를 알리고, 지울 때 누가 반환했는지 기록에 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a] = await insertCardUses(v, [item], staff);
    await markReturned(a, pro, owner.neo_name);
    expect(await countReturned(staff)).toBe(1);
    const msg = await say(removeCardUse, admin, { num: a, _ver: await delVer(a) });
    expect(msg).toBe("삭제했습니다."); // 프로젝트에서 이미 빠져 있어 실행가 이야기를 하지 않는다
    const del = (await logs("card")).find((l) => l.action === "삭제");
    expect(del?.detail).toContain(owner.neo_name);
    expect(del?.detail).toContain(`프로젝트 ${pro}`);
  });
});

describe("견적 항목", () => {
  const add = async (price = 100) => (await exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, cate1_name, cate2_name, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_company, pay_status) VALUES (?, ?, ?, ?, 'x', 'y', ?, 1, 1, ?, 0, '', ?)", [owner.neo_id, pro, cate1, cate2, price, price, LINE_STATUS.registered])).insertId;
  it("화면을 연 뒤 남이 고친 항목은 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await add();
    const seen = verOf(await getLine(n), LINE_DELETE_VER);
    await exec("UPDATE QUOTATION_LINE SET quo_price = 200 WHERE num = ?", [n]);
    const del = async (s: string) => say(removeLine, owner, { pro_num: pro, num: n, _ver: s });
    expect(await del(seen)).toContain(STALE_DELETE);
    expect(await del("")).toContain(STALE_DELETE);
    expect(await getLine(n)).toBeDefined();
    expect(await del(verOf(await getLine(n), LINE_DELETE_VER))).toContain("삭제했습니다");
  });
  const quote = (o: Record<string, string[]>) => ({ pro_num: pro, _once: newOnceToken(), cate1: ["0", String(cate1), "999998"], cate2: ["0", String(cate2), "0"], cate1_text: ["", "", ""], cate2_text: ["", "", ""], price: ["", "10", "10"], qty: ["1", "1", "1"], days: ["1", "1", "1"], remark: ["", "", ""], ...o });
  it("사전 견적: 빈 줄이 앞에 있어도 화면에 보이는 줄 번호로 알리고, 칸 수가 어긋나면 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await say(addQuoteLines, owner, quote({}))).toMatch(/^3번째 항목: /);
    expect(await say(addQuoteLines, owner, quote({ price: ["10", "10"] }))).toContain("입력 칸 수가 일치하지 않습니다");
    expect(await listLines(pro)).toEqual([]);
  });
  it("일괄 저장: 항목마다 있어야 할 칸이 빠지면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = [await add(), await add()];
    const vers = await Promise.all([a, b].map(async (n) => verOf(await getLine(n), LINE_VER)));
    const one2 = ["1", "1"];
    expect(await say(saveLinesBulk, owner, { pro_num: pro, _once: newOnceToken(), l_num: [String(a), String(b)], l_ver: vers, l_price: ["5"], l_qty: one2, l_days: one2, l_execute: one2, l_company: ["", ""], l_remark: ["", ""] })).toContain("입력 칸 수가 일치하지 않습니다");
    expect((await listLines(pro)).map((l) => l.quo_price)).toEqual([100, 100]);
  });
});

describe("화면", () => {
  const read = (f: string) => fs.readFileSync(`src/${f}`, "utf8");
  it("견적 항목을 지우는 폼은 화면이 보여 준 지문을 보낸다", () => {
    expect(read("app/(app)/projects/[id]/lines/page.tsx")).toMatch(/id=\{`del-\$\{l\.num\}`\} ver=\{verOf\(l, LINE_DELETE_VER\)\} action=\{removeLine\}/);
  });
  it("고르는 칸의 값은 글자와 따로 적는다(이름의 겹친 빈칸이 줄어 다른 값이 가지 않게)", () => {
    for (const f of ["app/(app)/cards/page.tsx", "app/(app)/cards/CardForm.tsx", "app/(app)/cards/CardItems.tsx", "app/(app)/projects/[id]/lines/page.tsx"]) expect(read(f), f).not.toMatch(/<option( key=\{\w+\})?>\{/);
  });
});
