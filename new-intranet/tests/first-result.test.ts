/**
 * 만드는 저장의 첫 결과(안내 글·갈 화면)는 저장과 같은 트랜잭션에서 두 번 눌림 방지 표에 적힌다(once.keepResult).
 * 저장 뒤 따로 적으면 그 사이 끊기거나 동시에 온 같은 전송이 풀린 승인·빈 계좌 같은 안내를 듣지 못한다.
 * 커밋하는 순간 표에 적혀 있는 글을 붙잡아, 처음 누른 사람이 본 글과 견준다. 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireMgmt: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import type { PoolConnection } from "mysql2/promise";
import { exec, one, pool, rows } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import type { Member } from "@/lib/roles";
import { readSettingsNow, saveSettings } from "@/lib/settings";
import { REOPEN_NOTE } from "@/lib/rules";
import { billTargetVer, getBill, getReserve, reserveTargetVer } from "@/lib/repo/reserve";

const T = "__t_first";
const YEAR = 2026;
const owner: Member = { neo_no: 0, neo_id: `${T}_a`, neo_name: "첫결과관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const staff: Member = { ...owner, neo_id: `${T}_b`, neo_name: "첫결과직원", neo_team: "기획실", neo_subteam: "__t첫팀", neo_manager: "" };
const tokens: string[] = [];
let up = false, pro = 0, cardName = "", went = "", wasOn: boolean | undefined;

/** 저장 하나를 부르고, 커밋하는 순간 표에 적혀 있던 글(kept)과 처음 누른 사람이 본 글(said)·간 화면을 돌려준다 */
async function save(act: (fd: FormData) => Promise<unknown>, v: Record<string, string>) {
  const once = crypto.randomUUID();
  tokens.push(once);
  const fd = new FormData();
  for (const [k, x] of Object.entries({ _once: once, ...v })) fd.set(k, x);
  const p = pool(), get = p.getConnection.bind(p);
  const kept: { msg: string | null; url: string | null }[] = [];
  const spy = vi.spyOn(p, "getConnection").mockImplementation(async () => {
    const c = (await get()) as PoolConnection, real = c.commit.bind(c);
    c.commit = async () => {
      const r = await one<{ msg: string | null; url: string | null }>("SELECT made_msg msg, made_url url FROM app_submit_token WHERE token = ?", [once], c);
      if (r) kept.push(r);
      await real();
    };
    return c;
  });
  let said = "", to = "";
  try {
    const r = (await act(fd)) as { msg?: string } | undefined;
    said = r?.msg ?? "";
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const u = new URL(e.url, "http://x");
    expect(u.searchParams.get("error"), e.url).toBeNull();
    said = u.searchParams.get("msg") ?? "";
    to = u.pathname;
    went = e.url;
  } finally {
    spy.mockRestore();
  }
  expect(kept, "저장과 같은 트랜잭션에 적힌 결과").toHaveLength(1);
  expect(kept[0].msg).toBe(said);
  if (to) expect(new URL(kept[0].url ?? "", "http://x").pathname).toBe(to);
  return said;
}

const wipe = async () => {
  await exec("DELETE U FROM app_reserve_use U JOIN app_reserve R ON R.id = U.reserve_id JOIN app_reserve_bill B ON B.id = R.bill_id WHERE B.memo = ?", [T]);
  await exec("DELETE R FROM app_reserve R JOIN app_reserve_bill B ON B.id = R.bill_id WHERE B.memo = ?", [T]);
  await exec("DELETE FROM app_reserve_bill WHERE memo = ?", [T]);
  await exec("DELETE L FROM app_ledger L JOIN fone_project P ON P.pro_num = L.pro_num WHERE P.project_name = ?", [T]);
  await exec("DELETE L FROM QUOTATION_LINE L JOIN fone_project P ON P.pro_num = L.pro_num WHERE P.project_name = ?", [T]);
  await exec("DELETE G FROM app_approval_log G JOIN fone_project P ON P.pro_num = G.pro_num WHERE P.project_name = ?", [T]);
  await exec("DELETE R FROM app_card_return R JOIN CARD_USED C ON C.num = R.card_use_num WHERE C.card_gbn = ?", [T]);
  await exec("DELETE FROM CARD_USED WHERE card_gbn = ?", [T]);
  await exec("DELETE FROM fone_project WHERE project_name = ?", [T]);
  await exec("DELETE FROM fone_card WHERE card_num = ? OR (card_num = '9713' AND card_name = '__t새카드')", [T]);
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [T]);
  await exec("DELETE I FROM app_partner_info I JOIN fone_partners P ON P.num = I.partner_num WHERE P.company = ?", [T]);
  await exec("DELETE FROM fone_partners WHERE company = ?", [T]);
  await exec("DELETE FROM fone_client WHERE partner_id IN (?, ?)", [`${T}1`, `${T}2`]);
  await exec("DELETE FROM REPORT_CATEGORY2 WHERE CATE_TIT = ?", [T]);
  await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_title = ?", [T]);
  await exec("DELETE FROM fone_member WHERE neo_id IN (?, ?)", [owner.neo_id, staff.neo_id]);
  await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [owner.neo_id, staff.neo_id]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await wipe();
  for (const m of [owner, staff])
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  // 비어 있는 번호를 직접 정한다: 오래 쓴 시험 DB 는 자동 번호가 1,000,000 을 넘어 새 인트라넷에서만 만든 것이 된다. 직원이 보통 쓰는 예전 인트라넷 프로젝트로 시험한다
  const used = new Set((await rows<{ n: number }>("SELECT pro_num n FROM fone_project WHERE pro_num BETWEEN 900000 AND 999999")).map((r) => r.n));
  let free = 999999;
  while (used.has(free)) free--;
  if (free < 900000) throw new Error("시험에 쓸 빈 프로젝트 번호(900000~999999)가 없습니다. 시험 DB를 새로 만드세요.");
  pro = (await exec("INSERT INTO fone_project (pro_num, project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, ?, ?, 'common', '2026.11.20')", [free, T, owner.neo_id, staff.neo_subteam])).insertId;
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t카드', ?)", [T]);
  cardName = T;
  wasOn = (await readSettingsNow()).reserveOn;
  await saveSettings({ reserveOn: true }, owner, undefined, null);
  who.me = owner;
});
afterAll(async () => {
  if (up) {
    if (wasOn !== undefined) await saveSettings({ reserveOn: wasOn }, owner, undefined, null);
    await wipe();
    if (tokens.length) await exec(`DELETE FROM app_submit_token WHERE token IN (${tokens.map(() => "?").join(",")})`, tokens);
  }
  await pool().end();
});
/** 팀장 승인까지 난 상태로 되돌린다: 견적이 바뀌면 승인이 풀린다 */
const approved = () => exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pro]);

describe("첫 저장의 결과는 저장과 함께 적힌다", () => {
  it("법인카드 등록: 풀린 팀장 승인까지", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveCardUse } = await import("@/app/(app)/cards/actions");
    await approved();
    who.me = staff;
    const c = (await one<{ c1: string; c2: number }>("SELECT CATE_NUM c1, NUM c2 FROM REPORT_CATEGORY2 B WHERE EXISTS (SELECT 1 FROM REPORT_CATEGORY1 A WHERE A.cate_num = B.CATE_NUM) LIMIT 1"))!;
    const said = await save(saveCardUse, {
      gubun: "", event_num: String(pro), neo_subteam: staff.neo_subteam ?? "", card_gbn: cardName, cate1: String(c.c1), cate2: String(c.c2), cate1_text: "", cate2_text: "",
      used_date: "2026-11-20", used_name: staff.neo_name, used_name_text: "", used_reason: "식대", used_money: "30,000", used_remark: "",
    });
    expect(said).toBe(`「${T}」에 1건 등록했습니다. 프로젝트 실행가에도 반영됐습니다.${REOPEN_NOTE}`);
  });
  it("법인카드 「등록하고 이어서」: 목록이 아니라 방금 등록한 내역을 이어 받는 양식으로 간다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveCardUse } = await import("@/app/(app)/cards/actions");
    who.me = staff;
    const use = (reason: string, more?: string) => save(saveCardUse, {
      gubun: "접대비", event_num: "", neo_subteam: staff.neo_subteam ?? "", card_gbn: cardName, back: "/cards?q=가",
      used_date: "2026-11-21", used_name: staff.neo_name, used_name_text: "", used_reason: reason, used_money: "1,000", used_remark: "", ...(more && { more }),
    });
    expect(await use("이어서하나", "1")).toBe("접대비 1건 등록했습니다.");
    const made = (await one<{ num: number }>("SELECT num FROM CARD_USED WHERE card_gbn = ? AND used_reason = '이어서하나'", [cardName]))!.num;
    const q = new URL(went, "http://x");
    expect([q.pathname, q.searchParams.get("from"), q.searchParams.get("back")]).toEqual(["/cards/new", String(made), "/cards?q=가"]);
    await use("이어서둘");
    expect([...new URL(went, "http://x").searchParams.keys()]).toContain("showline");
    expect(went.startsWith("/cards?")).toBe(true);
  });
  it("대조표 추가", async (ctx) => {
    if (!up) return ctx.skip();
    who.me = owner;
    const { addLedger } = await import("@/app/(app)/ledger/actions");
    expect(await save(addLedger, { year: String(YEAR), pro_num: String(pro), sales: "1000", cost: "", memo: "" })).toBe("대조표에 추가했습니다.");
  });
  it("PO별 리저브 추가와 리저브 사용 등록", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveReserve, saveUse } = await import("@/app/(app)/reserve/actions");
    const cl = await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}하나`, `${T}1`]);
    const bill = (await exec("INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, by_id, by_name, created_at, updated_at) VALUES (?, '2026-11-20', 1000, ?, ?, ?, '2026-11-20 10:00:00', '2026-11-20 10:00:00')", [cl.insertId, T, owner.neo_id, owner.neo_name])).insertId;
    expect(await save(saveReserve, { bill_id: String(bill), _ver: billTargetVer((await getBill(bill))!), po_no: "PO1", amount: "1000", from_pro_num: "", memo: "" })).toBe("PO별 리저브를 추가했습니다.");
    const r = (await one<{ id: number }>("SELECT id FROM app_reserve WHERE bill_id = ?", [bill]))!.id;
    expect(await save(saveUse, { reserve_id: String(r), _ver: reserveTargetVer((await getReserve(r))!), kind: "사용", state: "예정", use_amount: "100", pro_num: String(pro), basis: "" })).toBe("등록했습니다.");
  });
  it("업체 등록: 비어 있는 계좌 안내까지", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePartner } = await import("@/app/(app)/partners/actions");
    expect(await save(savePartner, { company: T, bank: "", account_no: "", holder: "", contact_name: "", contact_phone: "", contact_hphone: "", no_biz: "1" }))
      .toMatch(/^등록했습니다\. 은행·계좌번호·예금주가 비어 있어 이 업체로는 페이먼트를 만들 수 없습니다\.$/);
    const made = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [T]))!.num;
    expect(new URL(went, "http://x").searchParams.get("next")).toBe(`account-${made}`);
  });
  it("클라이언트 등록 두 곳", async (ctx) => {
    if (!up) return ctx.skip();
    const { registerClient, saveClient } = await import("@/app/(app)/clients/actions");
    await exec("DELETE FROM fone_client WHERE partner_id = ?", [`${T}1`]);
    expect(await save(registerClient, { partner_name: `${T}하나`, partner_id: `${T}1` })).toBe("등록했습니다.");
    expect(await save(saveClient, { partner_name: "__t두번째고객", partner_id: `${T}2` })).toBe("등록했습니다.");
  });
  it("분류 추가와 카드 등록", async (ctx) => {
    if (!up) return ctx.skip();
    const { addCate1, addCate2 } = await import("@/app/(app)/settings/categories/actions");
    const { saveCard } = await import("@/app/(app)/cards/master/actions");
    expect(await save(addCate1, { title: T })).toMatch(new RegExp(`^대분류 「${T}」.* 추가했습니다`));
    const c1 = (await one<{ n: number }>("SELECT cate_num n FROM REPORT_CATEGORY1 WHERE cate_title = ?", [T]))!.n;
    expect(await save(addCate2, { c1: String(c1), title: "__t소" })).toMatch(/^소분류 「__t소」.* 추가했습니다/);
    expect(await save(saveCard, { card_name: "__t새카드", card_num: "9713" })).toBe("등록했습니다.");
  });
});
