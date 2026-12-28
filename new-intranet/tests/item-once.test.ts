/**
 * 새 항목은 「등록」으로 보내든 「일괄 저장」으로 보내든, 답이 끊겨 몇 번을 다시 보내든 한 번만 등록된다(repo/itemOnce.ts).
 * 저장이 끝난 뒤의 일이 실패해도 「저장하지 못했습니다」로 답하지 않는다(lib/afterSave.ts). 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
/** after: 저장(wrote)한 뒤의 읽기를 실패시킨다 */
const st = vi.hoisted(() => ({ me: null as unknown, after: false, wrote: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => {
    throw new Moved(u);
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Moved) throw e;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => st.me, currentUser: async () => st.me }));
vi.mock("@/lib/repo/lines", async (orig) => {
  const real = await orig<typeof import("@/lib/repo/lines")>();
  return {
    ...real,
    insertLine: (...a: Parameters<typeof real.insertLine>) => ((st.wrote = true), real.insertLine(...a)),
    updateLineCells: (...a: Parameters<typeof real.updateLineCells>) => ((st.wrote = true), real.updateLineCells(...a)),
    getLine: async (n: number) => {
      if (st.after && st.wrote) throw new Error("연결 끊김");
      return real.getLine(n);
    },
  };
});
vi.mock("@/lib/repo/payments", async (orig) => {
  const real = await orig<typeof import("@/lib/repo/payments")>();
  return {
    ...real,
    paymentForLine: async (...a: Parameters<typeof real.paymentForLine>) => {
      if (st.after && st.wrote) throw new Error("연결 끊김");
      return real.paymentForLine(...a);
    },
  };
});

import { onceSaved, verOf } from "@/lib/action";
import { exec, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { getLine, LINE_VER } from "@/lib/repo/lines";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { addLineRow, saveLinesBulk } from "@/app/(app)/projects/lineActions";
import { dropClient, makeClient } from "./clientFixture";
import { dbUp } from "./dbUp";

const me: Member = { neo_no: 0, neo_id: "__o_staff", neo_name: "검사직원", neo_team: "기획실", neo_subteam: "__o검사팀", neo_manager: "", neo_auth: 1, neo_mail: null };
let up = false;
let pro = 0;
let cate = "";
const used: string[] = [];
const uuid = () => (used.push(randomUUID()), used.at(-1)!);
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await makeClient("__o", "검사고객");
  pro = (await insertProject(
    { client: "__o", client_kor: "검사고객", client_name: "", team: "기획실", subteam: "__o검사팀", project_quotation: 0, start_date: "2026.12.20", end_date: "",
      project_place: "", project_target: "", project_name: "__항목한번", po_gbn: "N", po_number: "", description: "", common_project: "team" },
    me.neo_id, [], "2026-12-28 10:00:00",
  )).id;
  const { CATE1_ETC } = await import("@/lib/cateRules");
  cate = String(CATE1_ETC);
});
beforeEach(() => Object.assign(st, { me, after: false, wrote: false }));
afterAll(async () => {
  if (up) await dropClient("__o");
  if (up && pro) {
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [pro]);
    await deleteProject(pro);
  }
  if (up) for (const t of used) await exec("DELETE FROM app_submit_token WHERE token = ?", [t]);
  await pool().end();
});

const item = (name: string, price = "1000") => ({ cate1: cate, cate1_text: "검사", cate2_text: name, price, qty: "1", days: "1", execute: price, company: "", remark: name, adjust: "" });
const row = (once: string, name: string, over: Record<string, string> = {}) => addLineRow({ pro_num: pro, once, ...item(name), ...over });
async function bulk(token: string, news: { once: string; name: string; changed?: string }[], also: Record<string, string> = {}): Promise<{ error?: string; msg?: string }> {
  const fd = new FormData();
  fd.set("pro_num", String(pro));
  fd.set("_once", token);
  for (const [k, v] of Object.entries(also)) fd.append(k, v);
  for (const n of news) {
    for (const [k, v] of Object.entries(item(n.name))) fd.append(`n_${k}`, v);
    fd.append("n_once", n.once);
    fd.append("n_changed", n.changed ?? "");
  }
  try {
    await saveLinesBulk(fd);
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined };
  }
  throw new Error("화면을 옮기지 않았다");
}
/** 이미 있는 항목의 비고를 고쳐 보내는 칸들 */
async function edit(name: string, to: string) {
  const [{ num }] = await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = ?", [pro, name]);
  return { l_num: String(num), l_ver: verOf(await getLine(num), LINE_VER), l_price: "1000", l_qty: "1", l_days: "1", l_execute: "1000", l_company: "", l_remark: to, l_adjust: "" };
}
const count = async (name: string) => (await rows("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = ?", [pro, name])).length;

describe("새 항목은 한 번만 등록된다", () => {
  it("「등록」한 뒤 답을 못 받고 「일괄 저장」을 눌러도 다시 등록하지 않고, 함께 보낸 다른 항목은 등록한다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid();
    expect(await row(t, "가")).toMatchObject({ ok: true });
    const r = await bulk(uuid(), [{ once: t, name: "가" }, { once: uuid(), name: "나" }]);
    expect(r.msg).toMatch(/새 항목 1건을 등록.*이미 등록된 새 항목 1건은 다시 등록하지 않았습니다/);
    expect([await count("가"), await count("나")]).toEqual([1, 1]);
  });
  it("「일괄 저장」한 뒤 「등록」이나 새 표의 「일괄 저장」을 다시 눌러도 그렇다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid(), f = uuid();
    expect((await bulk(f, [{ once: t, name: "다" }])).msg).toMatch(/1건을 등록/);
    expect(await onceSaved([f, t, randomUUID()])).toEqual(expect.arrayContaining([f, t]));
    expect(await row(t, "다")).toEqual({ ok: true, msg: "이미 등록되었습니다." });
    expect((await bulk(uuid(), [{ once: t, name: "다" }])).error).toBeUndefined();
    expect(await count("다")).toBe(1);
  });
  it("이미 등록된 뒤 고쳐 보낸 값은 말없이 버리지 않는다: 알리고, 일괄 저장이면 하나도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid(), f = uuid(), other = uuid();
    await row(t, "라");
    expect(await row(t, "라고침", { changed: "Y" })).toMatchObject({ ok: false, dup: true, msg: expect.stringMatching(/이미 등록/) });
    expect((await bulk(f, [{ once: other, name: "마" }, { once: t, name: "라고침", changed: "Y" }])).error).toMatch(/이미 등록된 항목/);
    expect([await count("라"), await count("라고침"), await count("마")]).toEqual([1, 0, 0]);
    expect(await onceSaved([f, other])).toEqual([]); // 저장되지 않았으니 다시 보낼 수 있다
    expect((await bulk(f, [{ once: other, name: "마" }])).msg).toMatch(/1건을 등록/);
  });
  it("같은 항목을 「등록」과 「일괄 저장」이 동시에 보내도 한 번만 등록한다", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < 5; i++) {
      const t = uuid(), name = `동시${i}`;
      const [a, b, c] = await Promise.all([row(t, name), bulk(uuid(), [{ once: t, name }]), row(t, name)]);
      expect([a.ok, b.error, c.ok]).toEqual([true, undefined, true]);
      expect(await count(name)).toBe(1);
    }
  });
  it("등록하지 못한 항목의 표는 쓰이지 않은 것으로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid();
    expect((await row(t, "바", { price: "글자" })).ok).toBe(false);
    expect(await onceSaved([t])).toEqual([]);
    expect((await row(t, "바", { changed: "Y" })).ok).toBe(true);
  });
  it("이미 있는 항목만 고친 「일괄 저장」도 저장됐는지 물으면 끝났다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    await row(uuid(), "사");
    const f = uuid();
    expect((await bulk(f, [], await edit("사", "사고침"))).msg).toMatch(/1건을 저장/);
    expect(await onceSaved([f])).toEqual([f]);
  });
});

describe("저장이 끝난 뒤의 일이 실패해도 저장됐다고 답한다", () => {
  it("등록·일괄 저장", async (ctx) => {
    if (!up) return ctx.skip();
    st.after = true;
    expect(await row(uuid(), "아")).toMatchObject({ ok: true });
    Object.assign(st, { after: false, wrote: false });
    const cells = await edit("아", "아고침");
    st.after = true;
    expect((await bulk(uuid(), [{ once: uuid(), name: "자" }], cells)).msg).toMatch(/1건을 저장했습니다. 새 항목 1건을 등록/);
    expect([await count("아고침"), await count("자")]).toEqual([1, 1]);
  });
});
