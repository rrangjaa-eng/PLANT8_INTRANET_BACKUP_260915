/**
 * 견적·실행가 입력 화면의 저장(lineActions): 여러 칸의 잘못을 한 번에 알리고, 견적서도 소분류를 이름으로 찾고, 등록한 뒤 실행가 입력으로 잇는다.
 * 반려된 프로젝트의 사유(returned.requestInfo)도 함께 본다. 저장이 던진 오류(FormError.at)를 그대로 보려고 run 은 안의 일만 부르게 바꾼다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error { constructor(public url: string) { super(url); } }
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));
vi.mock("@/lib/action", async (real) => {
  const { withOnceSlot } = await import("@/lib/once");
  return { ...(await real<object>()), run: (_fd: unknown, fn: () => Promise<unknown>) => withOnceSlot(fn) };
});

import { addQuoteLines, saveLinesBulk } from "@/app/(app)/projects/lineActions";
import { exec, pool, rows } from "@/lib/db";
import { FormError } from "@/lib/form";
import { newOnceToken } from "@/lib/onceToken";
import { isFreeCate2 } from "@/lib/cateRules";
import type { Member } from "@/lib/roles";
import { getLine, LINE_VER, listLines } from "@/lib/repo/lines";
import { pickableCates } from "@/lib/repo/masters";
import { getProject, requestSums } from "@/lib/repo/projects";
import { requestInfo } from "@/lib/repo/returned";
import { LINE_STATUS } from "@/lib/rules";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";

const T = "__lent";
const owner: Member = { neo_no: 0, neo_id: `${T}_o`, neo_name: "가상등록자", neo_team: "기획실", neo_subteam: `${T}팀`, neo_manager: "", neo_auth: 1, neo_mail: null };
let up = false, pro = 0, cate1 = 0, cate2 = 0, sub = "";
const clean = async () => {
  for (const { n } of await rows<{ n: number }>("SELECT pro_num n FROM fone_project WHERE LEFT(writeid, ?) = ?", [T.length, T]))
    for (const t of ["QUOTATION_LINE", "app_approval_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [n]);
  await exec("DELETE FROM fone_member WHERE LEFT(neo_id, ?) = ?", [T.length, T]);
  await exec("DELETE FROM app_audit_log WHERE LEFT(actor_id, ?) = ?", [T.length, T]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  const { c1, c2 } = await pickableCates();
  const x = c2.find((s) => !isFreeCate2(s.NUM) && c1.some((k) => k.cate_num === Number(s.CATE_NUM)))!;
  [cate1, cate2, sub] = [Number(x.CATE_NUM), x.NUM, x.SUBCATE_TIT];
});
beforeEach(async () => {
  if (!up) return;
  await clean();
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '기획실', ?, '', 1)", [owner.neo_id, owner.neo_name, owner.neo_subteam]);
  pro = (await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, ?, 'common', '2026.11.20')", [`${T}행사`, owner.neo_id, owner.neo_subteam])).insertId;
});
afterAll(async () => { if (up) await clean(); await pool().end(); });

/** 저장을 부르고 던진 것을 받는다: 옮긴 주소(Moved) 또는 잘못(FormError) */
async function send(act: (fd: FormData) => Promise<unknown>, f: Record<string, string | number | string[]>): Promise<Moved | FormError> {
  who.me = owner;
  const fd = new FormData();
  for (const [k, x] of Object.entries({ pro_num: pro, _once: newOnceToken(), ...f })) for (const y of Array.isArray(x) ? x : [x]) fd.append(k, String(y));
  try { await act(fd); } catch (e) { if (e instanceof Moved || e instanceof FormError) return e; throw e; }
  throw new Error("답이 없다");
}
const at = (e: Moved | FormError) => (e instanceof FormError ? (e.at ?? []).map((x) => [x.name, x.i]) : e.url);
const quote = (list: Partial<Record<"cate1" | "cate1_text" | "cate2_text" | "price" | "qty" | "days" | "remark", string>>[]) =>
  Object.fromEntries((["cate1", "cate1_text", "cate2_text", "price", "qty", "days", "remark"] as const).map((k) => [k, list.map((r) => r[k] ?? (k === "cate1" ? "0" : k === "qty" || k === "days" ? "1" : ""))]));

describe("견적서 등록", () => {
  it("여러 줄의 잘못을 한 번에 담고, 칸의 차례(i)는 빈 줄도 센다. 하나도 등록하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const e = await send(addQuoteLines, quote([{ cate1: String(cate1), price: "10" }, {}, { price: "1.5", qty: "x" }, { cate1: String(cate1), cate2_text: "조명" }]));
    expect(at(e)).toEqual([["cate1", 2], ["price", 2], ["qty", 2], ["price", 3]]);
    expect(e.message).toBe("3번째 항목: 대분류를 선택해 주세요. (모두 4곳)");
    expect(await listLines(pro)).toEqual([]);
  });
  it("잘못이 하나면 그 글만 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const e = await send(addQuoteLines, quote([{ cate1: String(cate1) , cate2_text: "조명" }]));
    expect([e.message, at(e)]).toEqual(["단가를 입력해 주세요.", [["price", 0]]]);
  });
  it("소분류를 이름으로 찾고, 등록한 뒤 「실행가 입력」으로 잇는다", async (ctx) => {
    if (!up) return ctx.skip();
    const e = await send(addQuoteLines, quote([{ cate1: String(cate1), cate2_text: sub, price: "1,000", qty: "2", days: "3" }, { cate1: String(cate1), cate2_text: `${T}직접`, price: "7" }]));
    expect(at(e)).toContain(`&next=lines-${pro}`);
    expect((await listLines(pro)).map((l) => [Number(l.cate1_num), Number(l.cate2_num) === cate2, l.cate2_name, Number(l.quo_expect)])).toEqual([[cate1, true, sub, 6000], [cate1, false, `${T}직접`, 7]]);
  });
});

describe("실행가 「일괄 저장」", () => {
  const add = async () => (await exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, cate1_name, cate2_name, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_company, pay_status) VALUES (?, ?, ?, ?, 'x', 'y', 100, 1, 1, 100, 0, '', ?)", [owner.neo_id, pro, cate1, cate2, LINE_STATUS.registered])).insertId;
  it("저장된 항목과 새 항목의 잘못을 함께 담고, 하나도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const nums = [await add(), await add()];
    const vers = await Promise.all(nums.map(async (n) => verOf(await getLine(n), LINE_VER)));
    const n = { n_cate1: "0", n_cate1_text: "", n_cate2_text: "조명", n_price: "", n_qty: "1", n_days: "1", n_execute: "", n_company: "", n_remark: "", n_adjust: "", n_once: newOnceToken() };
    const e = await send(saveLinesBulk, { l_num: nums.map(String), l_ver: vers, l_price: ["200", "1.5"], l_qty: ["1", "1"], l_days: ["1", "y"], l_execute: ["0", "0"], l_company: ["", ""], l_remark: ["", ""], ...n });
    expect(at(e)).toEqual([["l_price", 1], ["l_days", 1], ["n_cate1", 0], ["n_price", 0]]);
    expect(e.message).toContain("(모두 4곳)");
    expect((await listLines(pro)).map((l) => Number(l.quo_price))).toEqual([100, 100]);
  });
  it("실행가가 마이너스인데 사유가 없으면 비고 칸을 가리킨다", async (ctx) => {
    if (!up) return ctx.skip();
    const num = await add();
    const e = await send(saveLinesBulk, { l_num: String(num), l_ver: verOf(await getLine(num), LINE_VER), l_price: "100", l_qty: "1", l_days: "1", l_execute: "-5", l_company: "", l_remark: "" });
    expect(at(e)).toEqual([["l_remark", 0]]);
  });
});

describe("반려된 프로젝트의 사유", () => {
  const info = async (me = owner) => requestInfo(me, (await getProject(pro))!);
  const log = (action: string, reason: string) => exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('project', ?, ?, ?, ?, '가상팀장', ?, NOW())", [pro, pro, action, `${T}_l`, reason]);
  it("반려되어 돌아와 있을 때만 사유가 있다. 다시 승인요청하면 없다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await info()).returned).toBeNull();
    await log("manager", "");
    await log("leaderReject", "단가를 다시 확인해 주세요");
    expect((await info()).returned).toMatchObject({ who: "가상팀장", why: "단가를 다시 확인해 주세요" });
    await exec("UPDATE fone_project SET confirm_manager = 'Y' WHERE pro_num = ?", [pro]);
    await log("manager", "");
    expect((await info()).returned).toBeNull();
  });
  it("승인요청할 수 없는 사람에게는 승인요청 단추를 주지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await info({ ...owner, neo_id: `${T}_x`, neo_subteam: "다른팀" })).ask).toBeNull();
  });
  it("승인요청 단추에 그 프로젝트의 숫자를 함께 준다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET confirm_manager = 'N' WHERE pro_num = ?", [pro]);
    const ask = (await info()).ask!;
    expect(ask.sums).toEqual((await requestSums([pro])).get(pro));
    expect(ask.off).toBe(!ask.sums!.lines); // 견적 항목이 없으면 누를 수 없다
  });
});
