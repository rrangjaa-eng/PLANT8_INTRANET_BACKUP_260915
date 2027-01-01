/**
 * 여러 줄을 한 번에 등록하는 폼(견적 항목·법인카드 사용)은 줄마다 한 번용 표를 보낸다(action.rowsOnce).
 * 답이 끊긴 뒤 줄을 더 적어 다시 보내면 이미 등록된 줄은 건너뛴다: 예전엔 폼에만 표가 있어 「하나 더 등록」에 확인하면 앞 줄까지 또 등록됐다.
 * 로컬 DB에 닿지 않으면 건너뛴다.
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
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me }));

import { exec, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { addQuoteLines } from "@/app/(app)/projects/lineActions";
import { saveCardUse } from "@/app/(app)/cards/actions";
import { dropClient, makeClient } from "./clientFixture";
import { dbUp } from "./dbUp";

const T = "__t_rowonce";
const me: Member = { neo_no: 0, neo_id: T, neo_name: "줄표직원", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const used: string[] = [];
const uuid = () => (used.push(crypto.randomUUID()), used.at(-1)!);
let up = false, pro = 0, cate = "";
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  who.me = me;
  await makeClient(T, "검사고객");
  pro = (await insertProject(
    { client: T, client_kor: "검사고객", client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 0, start_date: "2026.12.20", end_date: "",
      project_place: "", project_target: "", project_name: "__줄마다표", po_gbn: "N", po_number: "", description: "", common_project: "team" },
    me.neo_id, [], "2026-12-28 10:00:00",
  )).id;
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, ?, '', 1)", [T, me.neo_name, me.neo_team, me.neo_subteam]);
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t줄표카드', ?)", [T]);
  cate = String((await import("@/lib/cateRules")).CATE1_ETC);
});
afterAll(async () => {
  if (up) {
    await dropClient(T);
    await exec("DELETE FROM CARD_USED WHERE card_gbn = ?", [T]);
    await exec("DELETE FROM fone_member WHERE neo_id = ?", [T]);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM app_audit_log WHERE pro_num = ? OR actor_id = ?", [pro, T]);
    await deleteProject(pro);
    for (const t of used) await exec("DELETE FROM app_submit_token WHERE token = ?", [t]);
  }
  await pool().end();
});

type Row = { t: string; say: string; money: string };
const row = (say: string, money = "1,000"): Row => ({ t: uuid(), say, money });
async function send(act: (fd: FormData) => Promise<unknown>, once: string, same: Record<string, string>, cells: (r: Row) => Record<string, string>, list: Row[], rowTokens = true) {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ _once: once, ...same })) fd.append(k, v);
  for (const r of list) for (const [k, v] of Object.entries({ ...(rowTokens && { _row_once: r.t }), ...cells(r) })) fd.append(k, v);
  const e = await act(fd).then(() => null, (x: unknown) => x);
  if (!(e instanceof Moved)) throw e;
  const q = new URL(e.url, "http://x");
  return { path: q.pathname, msg: q.searchParams.get("msg") ?? "", error: q.searchParams.get("error") ?? "", again: q.searchParams.get("again"), from: q.searchParams.get("from") };
}
const quote = (once: string, list: Row[], rowTokens?: boolean) => send(addQuoteLines, once, { pro_num: String(pro) }, (r) => ({ cate1: cate, cate1_text: r.say, cate2_text: "", price: r.money, qty: "", days: "", remark: "" }), list, rowTokens);
const card = (once: string, list: Row[], more?: Record<string, string>) => send(saveCardUse, once, { gubun: "접대비", event_num: "", neo_subteam: "기획1팀", card_gbn: T, back: "/cards", ...more }, (r) => ({ used_date: "2026-12-21", used_name: me.neo_name!, used_name_text: "", used_reason: r.say, used_money: r.money, used_remark: "" }), list);
const quoted = async (say: string) => (await rows<{ n: string }>("SELECT cate1_name n FROM QUOTATION_LINE WHERE pro_num = ? AND cate1_name LIKE ? ORDER BY num", [pro, `${say}%`])).map((r) => r.n.slice(say.length));
const carded = async (say: string) => (await rows<{ n: string }>("SELECT used_reason n FROM CARD_USED WHERE card_gbn = ? AND used_reason LIKE ? ORDER BY num", [T, `${say}%`])).map((r) => r.n.slice(say.length));

for (const [name, post, have] of [["견적 항목", quote, quoted], ["법인카드 사용", card, carded]] as const)
  describe(name, () => {
    it("답이 끊긴 뒤 줄을 더 적어 다시 보내면 묻지 않고 더한 줄만 등록한다. 또 보내도 그대로다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), list = [row("가1"), row("가2")];
      expect((await post(f, list)).error).toBe("");
      const r = await post(f, [...list, row("가3")]);
      expect(r).toMatchObject({ error: "", again: null });
      expect(r.msg).toMatch(/1건.*등록했습니다.*2건은 이미 등록되어 있어 중복 등록하지 않았습니다\. 첫 저장 결과: .*2건/);
      expect(await have("가")).toEqual(["1", "2", "3"]);
      // 보낸 그대로(첫 표·같은 줄)가 또 오면 폼의 표는 다르지만 줄마다 이미 등록됐다
      const last = await post(f, [list[0], list[1]]);
      expect(last.error).toBe("");
      expect(await have("가")).toEqual(["1", "2", "3"]);
    });
    it("고친 줄이 있으면 하나 더 등록할지 묻고, 「확인」(새 폼 표)이면 고친 줄만 새로 등록한다. 그 답이 또 끊겨도 한 번이다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), a = row("나1"), b = row("나2"), c = row("나3");
      await post(f, [a, b]);
      const fixed = [a, { ...b, money: "2,000" }, c];
      expect(await post(f, fixed)).toMatchObject({ again: "1", path: "/here" });
      expect(await have("나")).toEqual(["1", "2"]);
      const g = uuid();
      expect((await post(g, fixed)).error).toBe("");
      expect(await have("나")).toEqual(["1", "2", "2", "3"]);
      await post(g, fixed);
      const r = await post(g, [...fixed, row("나4")]);
      expect(r).toMatchObject({ error: "", again: null });
      expect(await have("나")).toEqual(["1", "2", "2", "3", "4"]);
    });
    it("답이 끊긴 뒤 등록된 줄을 제외하고 다시 보내면 그 줄이 남아 있다고 이름과 금액으로 알린다. 삭제한 뒤에는 말하지 않는다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), a = row("사1"), b = row("사2", "2,000"), c = row("사3");
      await post(f, [a, b]);
      const left = /이번에 제외한 1건\(.*사2.* · 2,000원\)은 앞선 저장에서 이미 등록되었습니다/;
      expect((await post(f, [a])).msg).toMatch(left); // 제외만
      const r = await post(f, [a, c]); // 제외하고 새로 더함
      expect(r.error).toBe("");
      expect(r.msg).toMatch(left);
      // 고친 줄이 있어 「하나 더 등록」에 확인하면 폼의 표가 바뀌어도 알린다
      expect((await post(f, [{ ...a, money: "1,500" }])).again).toBe("1");
      expect((await post(uuid(), [{ ...a, money: "1,500" }])).msg).toMatch(/제외한 2건\(.*사2.*사3/);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ? AND cate1_name IN ('사2', '사3')", [pro]);
      await exec("DELETE FROM CARD_USED WHERE card_gbn = ? AND used_reason IN ('사2', '사3')", [T]);
      expect((await post(f, [a, row("사4")])).msg).not.toMatch(/제외한/);
    });
    it("「하나 더 등록」에 확인한 저장까지 또 끊긴 뒤 줄을 더해 다시 보내도, 처음에 등록된 줄을 제외한 것을 알린다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), g = uuid(), a = row("아1"), b = row("아2"), c = row("아3");
      await post(f, [a, b]);
      const fixed = { ...a, money: "3,000" };
      expect((await post(f, [fixed])).again).toBe("1");
      await post(g, [fixed]);
      expect((await post(g, [fixed, c])).msg).toMatch(/이번에 제외한 1건\(.*아2/);
      expect((await post(g, [row("아4")])).msg).toMatch(/이번에 제외한 3건/); // 모두 제외하고 새 줄만
    });
    it("더한 줄을 동시에 두 번 보내도 한 번만 등록한다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), list = [row("다1")];
      await post(f, list);
      const more = [...list, row("다2")];
      const both = await Promise.all([post(f, more), post(f, more)]);
      expect(both.map((r) => r.error)).toEqual(["", ""]);
      expect(await have("다")).toEqual(["1", "2"]);
    });
    it("틀린 줄이 있으면 하나도 등록하지 않고, 고쳐 다시 보내면 모두 등록한다", async (ctx) => {
      if (!up) return ctx.skip();
      const f = uuid(), a = row("라1"), b = row("라2", "가나");
      expect((await post(f, [a, b])).error).toMatch(/2번째 항목: /);
      expect(await have("라")).toEqual([]);
      expect((await post(f, [a, { ...b, money: "5" }])).error).toBe("");
      expect(await have("라")).toEqual(["1", "2"]);
    });
  });

it("배포 전 화면(줄 표가 없음)은 예전처럼 폼의 표로 막고, 달라졌으면 묻는다", async (ctx) => {
  if (!up) return ctx.skip();
  const f = uuid(), list = [row("마1")];
  expect((await quote(f, list, false)).error).toBe("");
  expect((await quote(f, list, false)).error).toBe("");
  expect((await quote(f, [...list, row("마2")], false)).again).toBe("1");
  expect(await quoted("마")).toEqual(["1"]);
});
it("법인카드: 답이 끊긴 뒤 「등록하고 이어서」로 다시 누르면 앞서 등록한 내역을 이어 받는 양식으로 가고, 공통 칸을 바꿨으면 묻는다", async (ctx) => {
  if (!up) return ctx.skip();
  const f = uuid(), list = [row("바1")];
  await card(f, list);
  const made = (await rows<{ num: number }>("SELECT num FROM CARD_USED WHERE card_gbn = ? AND used_reason = '바1'", [T]))[0].num;
  expect(await card(f, list, { more: "1" })).toMatchObject({ error: "", path: "/cards/new", from: String(made) });
  expect((await card(f, list, { gubun: "일반관리비" })).again).toBe("1");
  expect(await carded("바")).toEqual(["1"]);
});
