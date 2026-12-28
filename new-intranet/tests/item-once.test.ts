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
    // 저장한 트랜잭션 안의 읽기(db 를 받음)는 그대로 두고, 커밋 뒤에 따로 읽는 것만 실패시킨다
    getLine: async (n: number, db?: Parameters<typeof real.getLine>[1]) => {
      if (st.after && st.wrote && !db) throw new Error("연결 끊김");
      return real.getLine(n, db);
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

import { closeToken, verOf } from "@/lib/action";
import { exec, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { getLine, LINE_VER } from "@/lib/repo/lines";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { rowVals } from "@/lib/lineMerge";
import { addLineRow, removeLine, saveCompany, saveLineRow, saveLinesBulk } from "@/app/(app)/projects/lineActions";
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
async function bulk(token: string, news: ({ once: string; name: string } & Record<string, string>)[], also: Record<string, string> = {}): Promise<{ error?: string; msg?: string }> {
  const fd = new FormData();
  fd.set("pro_num", String(pro));
  fd.set("_once", token);
  for (const [k, v] of Object.entries(also)) fd.append(k, v);
  for (const n of news) {
    for (const [k, v] of Object.entries({ ...item(n.name), ...n })) if (k !== "once" && k !== "name") fd.append(`n_${k}`, v);
    fd.append("n_once", n.once);
  }
  return went(saveLinesBulk, fd);
}
async function went(fn: (fd: FormData) => Promise<unknown>, fd: FormData): Promise<{ error?: string; msg?: string }> {
  try {
    await fn(fd);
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
    expect([await closeToken(f), await closeToken(t)]).toEqual([true, true]);
    expect(await row(t, "다")).toMatchObject({ ok: true, msg: expect.stringMatching(/^이미 저장/) });
    expect((await bulk(uuid(), [{ once: t, name: "다" }])).error).toBeUndefined();
    expect(await count("다")).toBe(1);
  });
  it("화면이 「안 됐다」는 답을 받은 저장은 늦게 도착해도 저장되지 않는다. 일괄 저장이면 하나도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid(), f = uuid(), other = uuid();
    expect([await closeToken(t), await closeToken(f)]).toEqual([false, false]);
    expect(await row(t, "라")).toMatchObject({ ok: false, msg: expect.stringMatching(/취소되었습니다/) });
    expect((await bulk(f, [{ once: other, name: "라" }])).error).toMatch(/취소되었습니다/);
    expect((await bulk(uuid(), [{ once: other, name: "라" }, { once: t, name: "라" }])).error).toMatch(/취소되었습니다/);
    expect(await count("라")).toBe(0);
    expect((await bulk(uuid(), [{ once: other, name: "라" }])).msg).toMatch(/1건을 등록/);
  });
  it("저장이 진행 중일 때 물으면 끝날 때까지 기다렸다가 끝났다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid();
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("INSERT INTO app_submit_token (token, created_at) VALUES (?, NOW())", [t]);
      let answer: boolean | undefined;
      const asked = closeToken(t).then((x) => (answer = x));
      await new Promise((go) => setTimeout(go, 300));
      expect(answer).toBeUndefined();
      await c.commit();
      expect(await asked).toBe(true);
    } finally {
      c.release();
    }
  });
  it("표 모양이 아니면 저장하지 않는다(두 번 보낸 것을 가를 수 없다)", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await row("0.123", "모양")).ok).toBe(false);
    expect((await bulk(uuid(), [{ once: "0.123", name: "모양" }])).error).toMatch(/표가 없어/);
    expect(await count("모양")).toBe(0);
  });
  it("수량만 적은 새 항목을 말없이 빼지 않고, 빠진 칸을 알리며 함께 보낸 것도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const only = { cate1: "", cate1_text: "", cate2_text: "", price: "", execute: "", remark: "", qty: "3" };
    expect((await bulk(uuid(), [{ once: uuid(), name: "수량만옆" }, { once: uuid(), name: "", ...only }])).error).toMatch(/대분류를 골라/);
    expect(await count("수량만옆")).toBe(0);
    // 아무것도 적지 않은 항목(수량을 비워도 1과 같다)은 그대로 건너뛴다
    expect((await bulk(uuid(), [{ once: uuid(), name: "수량만옆" }, { once: uuid(), name: "", ...only, qty: "" }])).msg).toMatch(/1건을 등록/);
  });
  it("이미 등록된 항목만 다시 보내면 그사이 난 팀장 승인을 풀지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid();
    const sign = async () => (await rows<{ v: string }>("SELECT confirm_kuckjang v FROM fone_project WHERE pro_num = ?", [pro]))[0].v;
    await row(t, "승인");
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y' WHERE pro_num = ?", [pro]);
    expect((await bulk(uuid(), [{ once: t, name: "승인" }])).msg).toMatch(/다시 등록하지 않았습니다/);
    expect(await sign()).toBe("Y");
    expect((await bulk(uuid(), [{ once: uuid(), name: "승인2" }])).msg).toMatch(/팀장 승인을 풀었습니다/);
    expect(await sign()).toBe("N");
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
    expect((await row(t, "바")).ok).toBe(true);
  });
  it("이미 있는 항목만 고친 「일괄 저장」도 저장됐는지 물으면 끝났다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    await row(uuid(), "사");
    const f = uuid();
    expect((await bulk(f, [], await edit("사", "사고침"))).msg).toMatch(/1건을 저장/);
    expect(await closeToken(f)).toBe(true);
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

describe("다른 사람이 그사이 고친 항목", () => {
  /** 저장된 항목 하나와, 화면이 열린 때 받은 지문 */
  async function made(name: string) {
    await row(uuid(), name);
    const [{ num }] = await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = ?", [pro, name]);
    return { num, ver: verOf(await getLine(num), LINE_VER) };
  }
  const send = (l: { num: number; ver: string }, name: string, over: Record<string, string> = {}, once = uuid()) =>
    saveLineRow({ pro_num: pro, num: l.num, ver: l.ver, once, ...item(name), ...over });
  it("「수정」이 거절되면 지금 저장된 내용을 함께 돌려준다(화면이 합친다). 저장되면 저장한 내용을 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("겹침");
    expect(await send(l, "겹침", { company: "첫 업체" })).toMatchObject({ ok: true, now: { company: "첫 업체" } });
    const r = await send(l, "겹침 고침");
    const now = (await getLine(l.num))!;
    expect(r).toMatchObject({ ok: false, ver: verOf(now, LINE_VER), now: rowVals(now) });
    expect([now.quo_company, now.quo_remark]).toEqual(["첫 업체", "겹침"]);
  });
  it("「수정」의 답이 끊겨도 저장됐는지 물을 수 있고, 취소된 뒤에는 늦게 와도 저장되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("수정표"), t = uuid(), late = uuid();
    const r = await send(l, "수정표2", {}, t);
    expect([r.ok, await closeToken(t), await closeToken(late)]).toEqual([true, true, false]);
    expect(await send({ num: l.num, ver: r.ver! }, "늦음", {}, late)).toMatchObject({ ok: false, msg: expect.stringMatching(/취소/) });
    expect((await getLine(l.num))?.quo_remark).toBe("수정표2");
  });
  it("화면을 연 뒤 고쳐진 항목은 삭제하지 않고 알린다. 지문이 없어도 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("삭제");
    const del = (ver?: string) => {
      const fd = new FormData();
      fd.set("pro_num", String(pro));
      fd.set("num", String(l.num));
      if (ver) fd.set("_ver", ver);
      return went(removeLine, fd);
    };
    const { ver } = await send(l, "삭제", { company: "남이 고침" });
    expect((await del(l.ver)).error).toMatch(/다른 사람이 이 내용을 고쳐 삭제하지 않았습니다/);
    expect((await del()).error).toBeTruthy();
    expect(await getLine(l.num)).toBeTruthy();
    expect((await del(ver)).msg).toMatch(/삭제했습니다/);
  });
  it("승인 뒤 업체명도 그사이 바뀌었으면 저장하지 않고 지금 업체명을 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("업체");
    await exec("UPDATE QUOTATION_LINE SET quo_company = '남업체' WHERE num = ?", [l.num]);
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pro]);
    st.me = { ...me, neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };
    const go = (was: string) => saveCompany({ pro_num: pro, num: l.num, was, company: "내업체", once: uuid() });
    try {
      expect(await go("")).toMatchObject({ ok: false, now: "남업체" });
      expect((await getLine(l.num))?.quo_company).toBe("남업체");
      expect(await go("남업체")).toMatchObject({ ok: true });
      expect((await getLine(l.num))?.quo_company).toBe("내업체");
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [pro]);
    }
  });
});
