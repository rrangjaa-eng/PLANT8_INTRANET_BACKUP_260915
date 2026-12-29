/**
 * 새 항목은 「등록」으로 보내든 「일괄 저장」으로 보내든, 답이 끊겨 몇 번을 다시 보내든 한 번만 등록된다(action.claimRow·usedRow).
 * 저장이 끝난 뒤의 일이 실패해도 「저장하지 못했습니다」로 답하지 않는다(결과 안내를 저장 트랜잭션 안에서 만든다). 로컬 DB에 닿지 않으면 건너뛴다.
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

import { STALE_ROW, verOf } from "@/lib/action";
import { REOPEN_NOTE } from "@/lib/rules";
import { STALE_DELETE, STALE_SAVE } from "@/lib/ver";
import { exec, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { getLine, LINE_DELETE_VER, LINE_VER, linePick } from "@/lib/repo/lines";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { addLineRow, fixCompany, removeLine, saveLineRow, saveLinesBulk } from "@/app/(app)/projects/lineActions";
import { dropClient, makeClient } from "./clientFixture";
import { dbUp } from "./dbUp";

const me: Member = { neo_no: 0, neo_id: "__o_staff", neo_name: "검사직원", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null };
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
    { client: "__o", client_kor: "검사고객", client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 0, start_date: "2026.12.20", end_date: "",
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
async function bulk(token: string, news: ({ once: string; name: string } & Record<string, string>)[], also: Record<string, string> = {}): Promise<{ error?: string; msg?: string; own?: string }> {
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
async function went(fn: (fd: FormData) => Promise<unknown>, fd: FormData): Promise<{ error?: string; msg?: string; own?: string }> {
  try {
    await fn(fd);
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined, ...(q.has("own") ? { own: q.get("own")! } : {}) };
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
    expect(r.msg).toMatch(/새 항목 1건을 등록.*새 항목 1건은 이미 등록되어 있어 두 번 넣지 않았습니다/);
    expect([await count("가"), await count("나")]).toEqual([1, 1]);
  });
  it("「일괄 저장」한 뒤 「등록」이나 새 표의 「일괄 저장」을 다시 눌러도 그렇다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid(), f = uuid();
    expect((await bulk(f, [{ once: t, name: "다" }])).msg).toMatch(/1건을 등록/);
    expect(await row(t, "다")).toMatchObject({ ok: true, msg: expect.stringMatching(/^이미 등록/) });
    expect((await bulk(f, [{ once: t, name: "다" }])).error).toBeUndefined(); // 같은 전송이 두 번 와도
    expect((await bulk(uuid(), [{ once: t, name: "다" }])).error).toBeUndefined();
    expect(await count("다")).toBe(1);
  });
  it("답이 끊긴 첫 전송이 다시 보낸 것보다 늦게 도착해도 두 번 등록하지 않는다. 그사이 고쳐 보냈으면 늦게 온 것을 말없이 버리지 않고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = uuid();
    expect(await row(t, "라")).toMatchObject({ ok: true });
    expect(await row(t, "라")).toMatchObject({ ok: true, msg: expect.stringMatching(/^이미 등록/) });
    expect(await row(t, "라", { execute: "900" })).toMatchObject({ ok: false, stale: true });
    expect(await count("라")).toBe(1);
  });
  it("앞 전송이 아직 저장하는 중이면 끝날 때까지 기다렸다가, 되돌려졌으면 등록하고 끝났으면 다시 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const end of ["commit", "rollback"] as const) {
      const t = uuid(), name = `기다림${end}`;
      const c = await pool().getConnection();
      try {
        await c.beginTransaction();
        await c.query("INSERT INTO app_submit_token (token, created_at) VALUES (?, NOW())", [t]);
        let done = false;
        const again = row(t, name).then((r) => ((done = true), r));
        await new Promise((go) => setTimeout(go, 300));
        expect(done).toBe(false);
        await c[end]();
        expect(await again).toMatchObject({ ok: true });
        expect(await count(name), end).toBe(end === "commit" ? 0 : 1);
      } finally {
        c.release();
      }
    }
  });
  it("표 모양이 아니면 저장하지 않는다(두 번 보낸 것을 가를 수 없다)", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await row("0.123", "모양")).toMatchObject({ ok: false, msg: expect.stringMatching(/^저장 확인 표시가 빠져/) });
    expect((await bulk(uuid(), [{ once: "0.123", name: "모양" }])).error).toMatch(/^저장 확인 표시가 빠져/);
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
    expect((await bulk(uuid(), [{ once: t, name: "승인" }])).msg).toMatch(/두 번 넣지 않았습니다/);
    expect(await sign()).toBe("Y");
    expect((await bulk(uuid(), [{ once: uuid(), name: "승인2" }])).msg).toMatch(/팀장 승인을 풀었습니다/);
    expect(await sign()).toBe("N");
  });
  // 첫 전송의 답이 끊긴 사람은 팀장 승인이 풀린 것을 아직 듣지 못했다(모은 검토 12)
  it("이미 등록된 항목을 다시 보내면 첫 저장이 푼 팀장 승인도 다시 알린다: 「등록」·「일괄 저장」 어느 쪽으로 보냈든, 고쳐 보냈든", async (ctx) => {
    if (!up) return ctx.skip();
    const approve = () => exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y' WHERE pro_num = ?", [pro]);
    const byRow = uuid(), byBulk = uuid(), both = [{ once: byRow, name: "풀림1" }, { once: byBulk, name: "풀림2" }];
    await approve();
    expect((await row(byRow, "풀림1")).msg).toBe(`등록했습니다.${REOPEN_NOTE}`);
    await approve();
    const first = (await bulk(uuid(), [both[1]])).msg!;
    expect(first).toBe(`새 항목 1건을 등록했습니다.${REOPEN_NOTE}`);

    expect(await row(byRow, "풀림1")).toMatchObject({ ok: true, msg: `이미 등록되었습니다. 첫 저장 결과: 등록했습니다.${REOPEN_NOTE}` });
    expect((await row(byBulk, "풀림2")).msg).toBe(`이미 등록되었습니다. 첫 저장 결과: ${first}`);
    // 보낼 것이 없을 때와, 다른 새 항목을 함께 보낼 때
    const said = `새 항목 2건은 이미 등록되어 있어 두 번 넣지 않았습니다. 첫 저장 결과: 등록했습니다.${REOPEN_NOTE} ${first}`;
    expect((await bulk(uuid(), both)).msg).toBe(said);
    expect((await bulk(uuid(), [...both, { once: uuid(), name: "풀림3" }])).msg).toBe(`새 항목 1건을 등록했습니다. ${said}`);
    // 고쳐 보냈을 때
    const changed = await row(byRow, "풀림1", { execute: "900" });
    expect(changed).toMatchObject({ ok: false, stale: true });
    expect(changed.msg).toContain(REOPEN_NOTE.trim());
    expect((await bulk(uuid(), [{ once: byRow, name: "풀림1", execute: "900" }])).error).toContain(REOPEN_NOTE.trim());
  });
  it("앞 전송과 동시에 와서 기다린 쪽도 첫 저장의 결과를 듣는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y' WHERE pro_num = ?", [pro]);
    const t = uuid();
    const all = await Promise.all([row(t, "함께"), row(t, "함께")]);
    for (const r of all) expect(r.msg).toContain(REOPEN_NOTE.trim());
    expect(await count("함께")).toBe(1);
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
  it("이미 있는 항목만 고친 「일괄 저장」의 답이 끊겨 다시 보내도 「내용이 바뀌었다」고 거절하지 않고 저장됐다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    await row(uuid(), "사");
    const f = uuid(), cells = await edit("사", "사고침");
    expect((await bulk(f, [], cells)).msg).toMatch(/1건을 저장/);
    const again = await bulk(f, [], cells);
    expect(again.error).toBeUndefined();
    expect(again.msg).toMatch(/저장/);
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
    const l = await getLine(num);
    return { num, ver: verOf(l, LINE_VER), del: verOf(l, LINE_DELETE_VER) };
  }
  const send = (l: { num: number; ver: string }, name: string, over: Record<string, string> = {}) => saveLineRow({ pro_num: pro, num: l.num, ver: l.ver, ...item(name), ...over });
  it("「수정」이 겹쳐 거절되면 저장하지 않고 화면이 새 내용을 받아 합치게 한다(stale). 새 지문으로 보내면 저장된다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("겹침");
    expect(await send(l, "겹침", { company: "첫 업체" })).toMatchObject({ ok: true });
    expect(await send(l, "겹침 고침")).toMatchObject({ ok: false, stale: true, msg: STALE_ROW });
    const now = (await getLine(l.num))!;
    expect([now.quo_company, now.quo_remark]).toEqual(["첫 업체", "겹침"]);
    expect(await send({ num: l.num, ver: verOf(now, LINE_VER) }, "겹침 고침", { company: "첫 업체" })).toMatchObject({ ok: true });
  });
  it("이 저장으로 업체·실행가가 실제로 바뀐 항목만 답에 적는다: 고른 표시는 이것으로만 이어진다(불편-1~3)", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await made("고름1"), b = await made("고름2");
    let was = "";
    const seen = async (l: { num: number }) => (was = linePick(await getLine(l.num)));
    const own = async (l: { num: number }) => `line=${l.num}~${was}~${linePick(await getLine(l.num))}`;
    await seen(a);
    const now = async (l: { num: number }) => ({ num: l.num, ver: verOf(await getLine(l.num), LINE_VER) });
    expect((await send(a, "고름1", { company: "새 업체" })).own).toBe(await own(a));
    expect((await send(await now(a), "고름1", { company: "새 업체" })).own ?? "").toBe(""); // 바뀐 것이 없다
    expect((await send(await now(a), "고름1", { company: "새 업체", remark: "비고만" })).own ?? "").toBe("");
    await seen(b);
    expect((await send(b, "고름2", { execute: "1" })).own).toBe(await own(b));
    expect((await send(b, "고름2", { company: "거절" })).own).toBeUndefined(); // 그사이 바뀌어 거절됐다
    const cells = async (l: { num: number }, over: Record<string, string>) => ({ l_num: String(l.num), l_ver: (await now(l)).ver, l_cate1: cate, l_cate1_text: "검사", l_cate2_text: "고름", l_price: "1000", l_qty: "1", l_days: "1", l_execute: "1", l_company: "", l_remark: "", l_adjust: "", ...over });
    await seen(b);
    const r = await bulk(uuid(), [], await cells(b, { l_company: "묶음 업체" }));
    expect(r).toMatchObject({ own: await own(b) });
    expect((await bulk(uuid(), [], await cells(b, { l_company: "묶음 업체", l_remark: "비고만" }))).own).toBeUndefined();
  });
  it("「수정」의 답이 끊겨 그대로 다시 눌러도 거절하지 않고 이미 저장된 것으로 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("수정표");
    expect((await send(l, "수정표2")).ok).toBe(true);
    const now = verOf(await getLine(l.num), LINE_VER);
    expect(await send(l, "수정표2")).toMatchObject({ ok: true, ver: now });
    expect(verOf(await getLine(l.num), LINE_VER)).toBe(now);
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
    await send(l, "삭제", { company: "남이 고침" });
    expect((await del(l.del)).error).toBe(STALE_DELETE);
    expect((await del()).error).toBe(STALE_DELETE);
    expect(await getLine(l.num)).toBeTruthy();
    expect((await del(verOf(await getLine(l.num), LINE_DELETE_VER))).msg).toMatch(/삭제했습니다/);
  });
  it("승인 뒤 업체명도 그사이 바뀌었으면 저장하지 않고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const l = await made("업체");
    await exec("UPDATE QUOTATION_LINE SET quo_company = '남업체' WHERE num = ?", [l.num]);
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pro]);
    st.me = { ...me, neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };
    const go = (was: string) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ pro_num: String(pro), num: String(l.num), was, company: "내업체" })) fd.set(k, v);
      return went(fixCompany, fd);
    };
    try {
      expect((await go("")).error).toBe(STALE_SAVE);
      expect((await getLine(l.num))?.quo_company).toBe("남업체");
      expect((await go("남업체")).msg).toMatch(/업체명을 저장했습니다/);
      expect((await getLine(l.num))?.quo_company).toBe("내업체");
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [pro]);
    }
  });
});
