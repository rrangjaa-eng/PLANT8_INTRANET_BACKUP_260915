/**
 * 이월 결정(carryDecide)과 회계 원장 대조표 저장(addLedger·saveLedgerAll)을 서버 동작 그대로 불러,
 * 낡은 화면에서 누른 것과 그사이 지워진 프로젝트를 본다. 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { readFileSync } from "node:fs";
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
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import { dbUp } from "./dbUp";
import { newOnceToken as newToken } from "@/lib/onceToken";
import { exec, one, pool, rows, tx, type Db } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { carrySeen } from "@/lib/carryRules";
import { getCarry, listCarry, setCarry } from "@/lib/repo/carry";
import { getLedger, ledgerSig, saveLedger } from "@/lib/repo/ledger";
import { carryDecide } from "@/app/(app)/projects/carryActions";
import { addLedger, removeLedger, saveLedgerAll } from "@/app/(app)/ledger/actions";

const P = "__cd이월";
const first: Member = { neo_no: 0, neo_id: "__cd_a", neo_name: "관리하나", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const second: Member = { ...first, neo_id: "__cd_b", neo_name: "관리둘" };

let up = false;
let pro = 0;
const clean = async () => {
  for (const { pro_num } of await rows<{ pro_num: number }>("SELECT pro_num FROM fone_project WHERE LEFT(project_name, ?) = ?", [P.length, P])) {
    await exec("DELETE FROM app_project_carry WHERE pro_num = ?", [pro_num]);
    await exec("DELETE FROM app_ledger WHERE pro_num = ?", [pro_num]);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro_num]);
    await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro_num]);
  }
  await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [first.neo_id, second.neo_id]);
};
beforeAll(async () => {
  up = await dbUp();
  if (up) await clean();
});
beforeEach(async () => {
  if (!up) return;
  await clean();
  pro = Number((await exec("INSERT INTO fone_project (project_name, project_date, project_edate) VALUES (?, '2026-05-01', '2026-05-01')", [P])).insertId);
  await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_expect, quo_execute) VALUES (?, 1000, 500)", [pro]);
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

/** 서버 동작을 부르고 돌아간 화면의 안내를 읽는다 */
async function call(me: Member, action: (fd: FormData) => Promise<unknown>, f: Record<string, string | number>) {
  who.me = me;
  const fd = new FormData();
  fd.set("_once", newToken());
  for (const [k, v] of Object.entries(f)) fd.set(k, String(v));
  const e = await action(fd).then(() => null, (x: unknown) => x);
  if (!(e instanceof Moved)) throw e ?? new Error("화면 이동이 없다");
  const q = new URL(e.url, "http://x").searchParams;
  return { msg: q.get("msg") ?? "", error: q.get("error") ?? "" };
}
const see = async () => carrySeen(await getCarry(pro));
const press = (me: Member, act: string, from: number, ver?: string) =>
  call(me, carryDecide, { pro_num: pro, carry_act: act, from_year: from, back: "/projects/carry", ...(ver === undefined ? {} : { _carry_seen: ver }) });
const logs = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_audit_log WHERE pro_num = ? AND actor_id IN (?, ?)", [pro, first.neo_id, second.neo_id]))?.n);
/** 첫 결정의 시각을 옛날로 돌려, 뒤 사람이 덮으면(시각까지) 드러나게 한다 */
const old = () => exec("UPDATE app_project_carry SET updated_at = '2026-06-01 09:00:00' WHERE pro_num = ?", [pro]);

describe("이월 결정: 낡은 화면이 남의 결정을 덮지 않는다 (로컬 DB)", () => {
  it("한 사람이 「이월 안 함」으로 정한 뒤 옛 화면의 「이월 확정」은 누가 정했는지 알리고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const ver = await see();
    expect((await press(first, "keep", 2026, ver)).msg).toContain("2026년에 두기로");
    const r = await press(second, "carry", 2026, ver);
    expect(r.error).toContain("이월 안 함");
    expect(r.error).toContain("관리하나");
    expect(await getCarry(pro)).toMatchObject({ to_year: null, kept_year: 2026, by_name: "관리하나" });
    expect(await logs()).toBe(1);
  });

  it("프로젝트 수정 화면의 「이월」도 「이월 안 함」 결정을 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await press(first, "keep", 2026, await see());
    expect((await press(second, "carry", 2026, await see())).error).toContain("관리하나");
    expect((await getCarry(pro))?.kept_year).toBe(2026);
    // 미확인으로 되돌린 뒤에는 수정 화면에서 이월·되돌리기가 된다
    expect((await press(second, "unkeep", 2026, await see())).msg).toContain("미확인으로 되돌렸습니다");
    expect((await press(second, "carry", 2026, await see())).msg).toContain("2027년으로 이월했습니다");
    expect((await press(second, "undo", 2027, await see())).msg).toContain("이월을 되돌렸습니다");
  });

  it("먼저 이월한 것을 옛 화면의 「이월 안 함」이 덮지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const ver = await see();
    await press(first, "carry", 2026, ver);
    const r = await press(second, "keep", 2026, ver);
    expect(r.error).toContain("2027년으로 「이월 확정」");
    expect(r.error).toContain("관리하나");
    expect(await getCarry(pro)).toMatchObject({ to_year: 2027, kept_year: null, by_name: "관리하나" });
  });

  it.for([
    { act: "keep", from: 2026, before: [] as [string, number][] },
    { act: "carry", from: 2026, before: [] },
    { act: "undo", from: 2027, before: [["carry", 2026]] as [string, number][] },
    { act: "unkeep", from: 2026, before: [["keep", 2026]] as [string, number][] },
  ])("같은 결정($act)을 다시 누르면 「이미」로 알리고 처음 정한 사람·시각을 그대로 둔다", async ({ act, from, before }, ctx) => {
    if (!up) return ctx.skip();
    for (const [a, y] of before) await press(first, a, y, await see());
    const ver = await see();
    expect((await press(first, act, from, ver)).error).toBe("");
    await old();
    const was = await getCarry(pro);
    const n = await logs();
    const r = await press(second, act, from, ver);
    expect(r.error).toBe("");
    expect(r.msg).toMatch(/^이미 /);
    expect(r.msg).toContain("관리하나");
    expect(await getCarry(pro)).toEqual(was);
    expect(await logs()).toBe(n);
  });

  it("같은 상태로 보여도 그사이 새로 정한 결정이면 멈춘다(이월·되돌리기·미확인)", async (ctx) => {
    if (!up) return ctx.skip();
    const blank = await see();
    await press(first, "keep", 2026, blank);
    await old();
    const kept = await see();
    await press(first, "unkeep", 2026, kept);
    // 미확인 → 이월 안 함 → 미확인: 해도 상태도 같지만 옛 화면이다
    expect((await press(second, "carry", 2026, blank)).error).toContain("「미확인」");
    expect((await press(second, "keep", 2026, blank)).error).toContain("관리하나");
    await press(first, "keep", 2026, await see());
    expect((await press(second, "unkeep", 2026, kept)).error).toContain("관리하나");
    await press(first, "unkeep", 2026, await see());
    await setCarry(pro, 2027, second);
    await old();
    const carried = await see();
    await setCarry(pro, 2027, first);
    expect((await press(second, "undo", 2027, carried)).error).toContain("관리하나");
    expect((await getCarry(pro))?.to_year).toBe(2027);
  });

  it("이미 이월한 프로젝트를 계산서가 모두 발행됐어도 한 해 더 이월하고, 한 해씩 되돌린다 (사용자 결정 2026-12-29)", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET invoice_money = '1000', invoice_date = '2027-03-01', invoice_price = 1000 WHERE pro_num = ?", [pro]);
    await press(first, "carry", 2026, await see());
    const ver = await see();
    expect((await press(first, "carry", 2027, ver)).msg).toContain("2028년으로 이월했습니다");
    // 같은 화면에서 한 번 더 눌러도 2029년으로 넘어가지 않는다
    expect((await press(second, "carry", 2027, ver)).msg).toMatch(/^이미 /);
    expect(await getCarry(pro)).toMatchObject({ to_year: 2028, by_name: "관리하나" });
    expect((await press(first, "undo", 2028, await see())).msg).toContain("2027년");
    expect((await getCarry(pro))?.to_year).toBe(2027);
  });

  it("수정 화면의 이월 단추는 이미 이월한 프로젝트에도 나온다", () => {
    const s = readFileSync("src/app/(app)/projects/ProjectForm.tsx", "utf8");
    expect(s).toContain("{isAdminTeam(me) && carryAllowed(projYear) ? (");
  });

  it("후보 화면의 지문이나 해가 빠진 전송은 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await press(first, "keep", 2026)).error).toContain("화면 정보가 빠져");
    expect((await press(first, "carry", 2026, "")).error).not.toBe("");
    expect((await press(first, "carry", 0)).error).toContain("화면 정보가 빠져");
    expect(await getCarry(pro)).toBeUndefined();
  });

  it("「이월 안 함」인 프로젝트는 견적 항목이 없어져도 후보 화면 자료에 남아 되돌릴 수 있고, 화면 지문이 잠근 뒤 지문과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const row = async () => (await listCarry(2026)).find((r) => r.pro_num === pro);
    expect(carrySeen(await row())).toBe(await see());
    await press(first, "keep", 2026, await see());
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    expect((await row())?.kept_year).toBe(2026);
    expect(carrySeen(await row())).toBe(await see());
  });
});

describe("회계 원장 대조표: 프로젝트를 잠근 뒤의 모습으로 저장한다 (로컬 DB)", () => {
  /** 프로젝트 행을 잡은 채 저장을 시작시키고, 저장이 기다리는 동안 change 를 한 뒤 놓는다 */
  async function during(save: () => ReturnType<typeof call>, change: (c: Db) => Promise<unknown>) {
    let out!: ReturnType<typeof call>;
    await tx(async (c) => {
      await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro], c);
      let done = false;
      out = save().finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false);
      await change(c);
    });
    return out;
  }
  const orphan = () => exec("DELETE FROM app_ledger WHERE pro_num = ?", [pro]);

  it("넣는 동안 프로젝트가 지워지면 멈추고, 주인 없는 대조표 줄을 남기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    try {
      const r = await during(() => call(first, addLedger, { year: 2026, pro_num: pro, sales: "100", cost: "", memo: "" }), (c) => exec("DELETE FROM fone_project WHERE pro_num = ?", [pro], c));
      expect(await getLedger(2026, pro)).toBeUndefined();
      expect(r.error).toContain("이미 삭제되었을 수 있습니다");
      expect(await logs()).toBe(0);
    } finally {
      await orphan();
    }
  });

  it("저장하는 동안 행사명이 바뀌면 변경 기록에는 바뀐 이름을 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await saveLedger(2026, pro, { sales: 100, cost: null, memo: "" }, first);
    const was = ledgerSig(await getLedger(2026, pro));
    const r = await during(() => call(first, saveLedgerAll, { year: 2026, pro, [`sales_${pro}`]: "200", [`cost_${pro}`]: "", [`memo_${pro}`]: "", [`was_${pro}`]: was }), (c) => exec("UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [`${P} 새이름`, pro], c));
    expect(r.msg).toContain("저장했습니다");
    const title = async () => (await one<{ title: string }>("SELECT title FROM app_audit_log WHERE pro_num = ? ORDER BY id DESC LIMIT 1", [pro]))?.title;
    expect(await title()).toBe(`${P} 새이름`);
    const now = ledgerSig(await getLedger(2026, pro));
    expect((await call(first, removeLedger, { year: 2026, pro_num: pro, was: now })).msg).toContain("뺐습니다");
    expect(await title()).toBe(`${P} 새이름`);
    expect(await getLedger(2026, pro)).toBeUndefined();
  });
});
