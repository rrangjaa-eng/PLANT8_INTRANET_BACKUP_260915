/**
 * 프로젝트·리저브 상세 화면이 읽는 것 전부를 한 시점으로 읽는가(재-26). 화면이 본체(프로젝트·리저브)를 읽은 바로 뒤에 다른 연결로 본체와 딸린 줄을 함께 고쳐도,
 * 옛 본체와 새 줄이 한 장에 섞이지 않아야 한다. 화면이 돌려준 뒤 React 가 부르는 비동기 부품까지 그려 보아, 화면이 끝난 뒤 새 연결로 읽는 것도 잡는다(삼-04).
 * 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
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
  return { ...(await orig<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...DEFAULTS, reserveOn: true, leaveOn: true }) };
});

import { connectionOptions, exec, pool } from "@/lib/db";
import { dbUp } from "./dbUp";

const T = "__t_snap";
const OLD = `${T}옛`, NEW = `${T}새`;
let up = false;
let pro = 0, bill = 0, reserve = 0, card = 0;
const clean = async () => {
  if (reserve) await exec("DELETE FROM app_reserve_use WHERE reserve_id = ?", [reserve]);
  if (bill) await exec("DELETE FROM app_reserve WHERE bill_id = ?", [bill]);
  if (bill) await exec("DELETE FROM app_reserve_bill WHERE id = ?", [bill]);
  if (pro) for (const t of ["QUOTATION_LINE", "app_approval_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
  if (card) await exec("DELETE FROM CARD_USED WHERE num = ?", [card]);
  pro = bill = reserve = card = 0;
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
type Part = (p: object) => Promise<unknown>;
/** 화면을 끝까지 그린 글: 비동기 부품은 React 처럼 화면이 돌려준 뒤에 부른다 */
const drawn = async (tree: unknown): Promise<string> => {
  if (!tree || typeof tree !== "object" || tree instanceof Promise) return texts(tree);
  if (Array.isArray(tree)) return (await Promise.all(tree.map(drawn))).join("");
  const el = tree as { type?: unknown; props?: object };
  if (typeof el.type === "function" && el.type.constructor.name === "AsyncFunction") return drawn(await (el.type as Part)(el.props!));
  return (await Promise.all(Object.values("props" in tree ? el.props! : tree).map(drawn))).join("");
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
type Page = (p: never) => Promise<unknown>;
const open = async (page: Page, a: object) => drawn(await page(a as never));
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
      const seen = await between("fone_project", change, () => open(Page, args(pro)));
      expect(seen).toContain(OLD);
      expect(seen).not.toContain(NEW);
      // 다시 열면 새 것끼리 보인다
      const again = await open(Page, args(pro));
      expect(again).toContain(NEW);
      expect(again).not.toContain(OLD);
    });
  it("프로젝트 수정: 여는 사이 반려돼도 옛 승인 기록과 옛 프로젝트가 함께 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const Page = (await import("@/app/(app)/projects/[id]/edit/page")).default;
    const change: [string, unknown[]][] = [["INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('project', ?, ?, 'leaderReject', ?, '시험', ?, '2026-12-28 00:00:00')", [pro, pro, T, NEW]]];
    expect(await between("fone_project", change, () => open(Page, args(pro)))).not.toContain(NEW);
    expect(await open(Page, args(pro))).toContain(NEW);
  });
  it("리저브: 여는 사이 사용이 적혀도 옛 잔액에 새 사용이 섞이지 않는다(PO별·계산서)", async (ctx) => {
    if (!up) return ctx.skip();
    const at = "2026-12-28 00:00:00";
    bill = (await exec("INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, created_at, updated_at) VALUES (0, '2026-12-01', 1000, ?, ?, ?)", [OLD, at, at])).insertId;
    reserve = (await exec("INSERT INTO app_reserve (bill_id, po_no, amount, memo, created_at, updated_at) VALUES (?, ?, 1000, ?, ?, ?)", [bill, OLD, OLD, at, at])).insertId;
    const One = (await import("@/app/(app)/reserve/[id]/page")).default, Bill = (await import("@/app/(app)/reserve/bill/[id]/page")).default;
    const used: [string, unknown[]][] = [["INSERT INTO app_reserve_use (reserve_id, kind, amount, state, basis, created_at, updated_at) VALUES (?, '환불', 300, '확정', ?, ?, ?)", [reserve, NEW, at, at]]];
    expect(await between("app_reserve", used, () => open(One, args(reserve)))).not.toContain(NEW);
    expect(await open(One, args(reserve))).toContain(NEW);
    const renamed: [string, unknown[]][] = [["UPDATE app_reserve_bill SET memo = ? WHERE id = ?", [NEW, bill]], ["UPDATE app_reserve SET po_no = ? WHERE id = ?", [NEW, reserve]]];
    expect(await between("app_reserve_bill", renamed, () => open(Bill, args(bill)))).not.toContain(NEW);
    expect(await open(Bill, args(bill))).toContain(NEW);
  });
  it("프로젝트 수정: 여는 사이 견적금액이 바뀌어도 계산서 칸은 옛 견적금액이다", async (ctx) => {
    if (!up) return ctx.skip();
    const Page = (await import("@/app/(app)/projects/[id]/edit/page")).default;
    await exec("UPDATE QUOTATION_LINE SET quo_expect = 1111111 WHERE pro_num = ?", [pro]);
    const seen = await between("fone_project", [["UPDATE QUOTATION_LINE SET quo_expect = 2222222 WHERE pro_num = ?", [pro]]], () => open(Page, args(pro)));
    expect(seen).toContain("1,111,111");
    expect(seen).not.toContain("2,222,222");
    expect(await open(Page, args(pro))).toContain("2,222,222");
  });
  it("리저브 현황: 여는 사이 사용이 적혀도 위 합계와 아래 표가 같은 때의 것이다(보기 넷)", async (ctx) => {
    if (!up) return ctx.skip();
    const at = "2026-12-28 00:00:00";
    bill = (await exec("INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, created_at, updated_at) VALUES (0, '2026-12-01', 7654321, ?, ?, ?)", [OLD, at, at])).insertId;
    reserve = (await exec("INSERT INTO app_reserve (bill_id, po_no, amount, memo, created_at, updated_at) VALUES (?, ?, 7654321, ?, ?, ?)", [bill, OLD, OLD, at, at])).insertId;
    const List = (await import("@/app/(app)/reserve/page")).default;
    const tab = (t: string) => ({ searchParams: Promise.resolve({ tab: t }) });
    const renamed: [string, unknown[]][] = [["UPDATE app_reserve SET po_no = ? WHERE id = ?", [NEW, reserve]]];
    const seen = await between("app_reserve", renamed, () => open(List, tab("each")));
    expect(seen).toContain(OLD);
    expect(seen).not.toContain(NEW);
    for (const t of ["client", "project", "manual"]) await between("app_reserve", [], () => open(List, tab(t)));
  });
  it("법인카드 수정·등록: 여는 사이 프로젝트 이름과 내역이 함께 바뀌어도 옛 것끼리 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    card = (await exec("INSERT INTO CARD_USED (writeID, used_name, used_reason, used_money, used_date, event_num, event_tit, neo_subteam, gubun, card_gbn) VALUES (?, '시험', ?, '1000', '2026.11.20', ?, ?, '관리팀', '프로젝트', '')", [T, OLD, pro, OLD])).insertId;
    const Edit = (await import("@/app/(app)/cards/[num]/edit/page")).default, New = (await import("@/app/(app)/cards/new/page")).default;
    const a = { params: Promise.resolve({ num: String(card) }), searchParams: Promise.resolve({}) };
    const change: [string, unknown[]][] = [["UPDATE CARD_USED SET used_reason = ?, event_tit = ? WHERE num = ?", [NEW, NEW, card]], ["UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [NEW, pro]]];
    const seen = await between("CARD_USED", change, () => open(Edit, a));
    expect(seen).toContain(OLD);
    expect(seen).not.toContain(NEW);
    expect(await open(Edit, a)).toContain(NEW);
    await between("fone_project", [], () => open(New, { searchParams: Promise.resolve({ event_num: String(pro) }) }));
  });
});

describe("스스로 자료를 읽는 비동기 부품", () => {
  /**
   * <부품 /> 으로 두면 화면이 끝난 뒤(한 시점 읽기가 닫힌 뒤) 따로 읽는다. 금액·상태를 함께 보이는 화면은 snapshot 안에서 `await 부품({…})` 으로 부른다.
   * 아래는 따로 읽어도 뜻이 틀려지지 않는 자리다. 새 자리는 까닭을 적을 수 있을 때만 더한다.
   */
  const APART: Record<string, string> = {
    "projects/page.tsx RenumberNote": "전환 때 바뀐 번호만 보인다. 목록의 금액·상태와 견주지 않는다",
    "projects/new/page.tsx ProjectForm": "새로 쓰는 양식이라 저장된 프로젝트·금액이 없다(고르는 목록뿐)",
    "profile/page.tsx MyInfo": "읽기가 하나뿐이다(내 팀장)",
    "inbox/page.tsx CalendarTab": "안에서 읽는 것을 스스로 한 시점(snapshot)으로 묶는다. 탭의 건수는 메뉴 건수와 같은 값이라 일정과 견주지 않는다",
    "ledger/page.tsx BasisTab": "두 기준 매출을 한 질의로 읽은 줄에서 센다",
    "settings/sync/after-cutover/page.tsx Part": "두 자료를 견주는 사이 바뀌었는지 다시 읽어 본다(afterCutoverDiff). 한 시점으로 묶으면 바뀐 것을 보지 못한다",
  };
  it("화면이 <부품 /> 으로 두는 것은 까닭을 적은 자리뿐이다", () => {
    const root = path.join(process.cwd(), "src");
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => ({ f, src: fs.readFileSync(path.join(root, f), "utf8") }));
    const names = new Set(files.flatMap(({ src }) => [...src.matchAll(/(?<!default )\basync function ([A-Z]\w*)|\bconst ([A-Z]\w*)\s*(?::[^=]+)?=\s*async\b/g)].map((m) => m[1] ?? m[2])));
    expect(names).toContain("CarryNote");
    const used = files.flatMap(({ f, src }) => [...new Set([...src.matchAll(/<([A-Z]\w*)\b/g)].map((m) => m[1]))].filter((n) => names.has(n) && !new RegExp(`import type[^;]*\\b${n}\\b`).test(src)).map((n) => `${f.replace("app/(app)/", "")} ${n}`));
    expect(used.sort()).toEqual(Object.keys(APART).sort());
  });
});
