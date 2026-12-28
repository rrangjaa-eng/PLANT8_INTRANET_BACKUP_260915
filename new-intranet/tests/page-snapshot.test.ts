/**
 * 프로젝트·리저브 상세 화면이 읽는 것 전부를 한 시점으로 읽는가(재-26). 화면이 본체(프로젝트·리저브)를 읽은 바로 뒤에 다른 연결로 본체와 딸린 줄을 함께 고쳐도,
 * 옛 본체와 새 줄이 한 장에 섞이지 않아야 한다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import mysql from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`redirect ${u}`); }, unstable_rethrow: () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => h.me, requireAdminTeam: async () => h.me, currentUser: async () => h.me }));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules");
  return { ...(await orig<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...DEFAULTS, reserveOn: true }) };
});

import { connectionOptions, exec, pool } from "@/lib/db";
import { dbUp } from "./dbUp";

const T = "__t_snap";
const OLD = `${T}옛`, NEW = `${T}새`;
let up = false;
let pro = 0, bill = 0, reserve = 0;
const clean = async () => {
  if (reserve) await exec("DELETE FROM app_reserve_use WHERE reserve_id = ?", [reserve]);
  if (bill) await exec("DELETE FROM app_reserve WHERE bill_id = ?", [bill]);
  if (bill) await exec("DELETE FROM app_reserve_bill WHERE id = ?", [bill]);
  if (pro) for (const t of ["QUOTATION_LINE", "app_approval_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
  pro = bill = reserve = 0;
};
beforeAll(async () => { up = await dbUp(); });
beforeEach(async () => {
  if (!up) return;
  await clean();
  h.me = { neo_no: 0, neo_id: T, neo_name: "시험", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1 };
  pro = (await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, '관리팀', 'common', '2026.11.20')", [OLD, T])).insertId;
  await exec("INSERT INTO QUOTATION_LINE (pro_num, cate1_name, cate2_name, quo_remark, quo_company, app_date) VALUES (?, '대', '소', ?, '', '2026-12-01 00:00:00')", [pro, OLD]);
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

/** 화면(서버 부품)이 돌려준 모양에 든 글 전부 */
const texts = (tree: unknown): string => {
  if (typeof tree === "string" || typeof tree === "number") return `${tree}\n`;
  if (tree instanceof Promise || !tree || typeof tree !== "object") return "";
  if (Array.isArray(tree)) return tree.map(texts).join("");
  const p = "props" in tree ? (tree as { props: object }).props : tree;
  return Object.values(p).map(texts).join("");
};
/** table 을 처음 읽은 바로 뒤에 다른 연결로 change 를 한 번에 저장한다 */
async function between<R>(table: string, change: [string, unknown[]][], read: () => Promise<R>): Promise<R> {
  let done = false, conns = 0;
  const get = pool().getConnection.bind(pool()), undo: (() => void)[] = [];
  const spy = vi.spyOn(pool(), "getConnection").mockImplementation(async () => {
    conns++;
    const c = await get(), real = Object.getPrototypeOf(c).query.bind(c), query = vi.spyOn(c, "query");
    undo.push(() => query.mockRestore());
    query.mockImplementation((async (...a: unknown[]) => {
      const r = await real(...a);
      if (!done && new RegExp(`FROM ${table}\\b`).test(JSON.stringify(a[0]))) {
        done = true;
        const o = await mysql.createConnection(connectionOptions());
        await o.beginTransaction();
        for (const [sql, params] of change) await o.query(sql, params);
        await o.commit();
        await o.end();
      }
      return r;
    }) as never);
    return c;
  });
  try {
    const r = await read();
    expect(done).toBe(true);
    expect(conns).toBe(1); // 화면이 부르는 읽기 함수가 모두 한 연결을 쓴다
    return r;
  } finally {
    spy.mockRestore();
    undo.forEach((f) => f());
  }
}
const args = (id: number) => ({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) });

describe("상세 화면은 읽는 것 전부를 한 시점으로 읽는다", () => {
  const load = {
    견적서: () => import("@/app/(app)/projects/[id]/quotation/page"),
    완료보고서: () => import("@/app/(app)/projects/[id]/preview/page"),
    "실행가·페이먼트 등록": () => import("@/app/(app)/projects/[id]/lines/page"),
  };
  for (const [name, page] of Object.entries(load))
    it(`${name}: 여는 사이 프로젝트와 항목이 함께 바뀌어도 옛 것끼리 보인다`, async (ctx) => {
      if (!up) return ctx.skip();
      const Page = (await page()).default;
      const change: [string, unknown[]][] = [["UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [NEW, pro]], ["UPDATE QUOTATION_LINE SET quo_remark = ? WHERE pro_num = ?", [NEW, pro]]];
      const seen = texts(await between("fone_project", change, () => Page(args(pro))));
      expect(seen).toContain(OLD);
      expect(seen).not.toContain(NEW);
      // 다시 열면 새 것끼리 보인다
      const again = texts(await Page(args(pro)));
      expect(again).toContain(NEW);
      expect(again).not.toContain(OLD);
    });
  it("프로젝트 수정: 여는 사이 반려돼도 옛 승인 기록과 옛 프로젝트가 함께 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const Page = (await import("@/app/(app)/projects/[id]/edit/page")).default;
    const change: [string, unknown[]][] = [["INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('project', ?, ?, 'leaderReject', ?, '시험', ?, '2026-12-28 00:00:00')", [pro, pro, T, NEW]]];
    expect(texts(await between("fone_project", change, () => Page(args(pro))))).not.toContain(NEW);
    expect(texts(await Page(args(pro)))).toContain(NEW);
  });
  it("리저브: 여는 사이 사용이 적혀도 옛 잔액에 새 사용이 섞이지 않는다(PO별·계산서)", async (ctx) => {
    if (!up) return ctx.skip();
    const at = "2026-12-28 00:00:00";
    bill = (await exec("INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, created_at, updated_at) VALUES (0, '2026-12-01', 1000, ?, ?, ?)", [OLD, at, at])).insertId;
    reserve = (await exec("INSERT INTO app_reserve (bill_id, po_no, amount, memo, created_at, updated_at) VALUES (?, ?, 1000, ?, ?, ?)", [bill, OLD, OLD, at, at])).insertId;
    const One = (await import("@/app/(app)/reserve/[id]/page")).default, Bill = (await import("@/app/(app)/reserve/bill/[id]/page")).default;
    const used: [string, unknown[]][] = [["INSERT INTO app_reserve_use (reserve_id, kind, amount, state, basis, created_at, updated_at) VALUES (?, '환불', 300, '확정', ?, ?, ?)", [reserve, NEW, at, at]]];
    expect(texts(await between("app_reserve", used, () => One(args(reserve))))).not.toContain(NEW);
    expect(texts(await One(args(reserve)))).toContain(NEW);
    const renamed: [string, unknown[]][] = [["UPDATE app_reserve_bill SET memo = ? WHERE id = ?", [NEW, bill]], ["UPDATE app_reserve SET po_no = ? WHERE id = ?", [NEW, reserve]]];
    expect(texts(await between("app_reserve_bill", renamed, () => Bill(args(bill))))).not.toContain(NEW);
    expect(texts(await Bill(args(bill)))).toContain(NEW);
  });
});
