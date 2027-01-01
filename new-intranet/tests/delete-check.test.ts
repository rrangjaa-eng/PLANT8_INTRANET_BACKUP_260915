/**
 * 삭제: 확인창에 알린 것, 확인한 지문, 실제로 지우는 것, 변경 기록이 모두 같은가. 그리고 삭제·순서 옮기기가 항목을 번호 순으로 잠그는가.
 * 화면의 서버 동작을 그대로 불러 본다(로그인·화면 이동은 시험용으로 바꿔 끼운다). 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
/** me: 로그인한 사람. sql: DB에 쓰기 직전에 끼워 넣을 일. boom: 이 종류의 기록을 적은 뒤 오류를 낸다 */
const hook = vi.hoisted(() => ({ me: null as unknown, sql: null as null | ((sql: string) => Promise<unknown>), boom: "" }));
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
vi.mock("@/lib/session", () => ({ requireUser: async () => hook.me, requireMgmt: async () => hook.me, requireAdminTeam: async () => hook.me, currentUser: async () => hook.me }));
vi.mock("@/lib/db", async (orig) => {
  const real = await orig<typeof import("@/lib/db")>();
  return { ...real, exec: async (...a: Parameters<typeof real.exec>) => {
    await hook.sql?.(a[0]);
    return real.exec(...a);
  } };
});
vi.mock("@/lib/audit", async (orig) => {
  const real = await orig<typeof import("@/lib/audit")>();
  return { ...real, audit: async (...a: Parameters<typeof real.audit>) => {
    const r = await real.audit(...a);
    if (hook.boom && a[1].kind === hook.boom) throw new Error("기록 뒤 오류");
    return r;
  } };
});

import { exec, one, pool, rows, tx, type Db } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { cardDeleteSeen, CARD_VER, getCardUse, insertCardUses, updateCardUse } from "@/lib/repo/cards";
import { getLine, LINE_DELETE_VER, listLines } from "@/lib/repo/lines";
import { insertCard, insertCate1, insertCate2, holdCard, resolveCategory, setCardOff, setCateOff } from "@/lib/repo/masters";
import { getProject, projectDeleteMessage, projectDeleteSeen } from "@/lib/repo/projects";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";

const T = "__지움시험";
const admin: Member = { neo_no: 0, neo_id: "__d_admin", neo_name: "시험관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const AT = "2026-12-28 00:00:00";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let up = false, pro = 0, cate = 0, sub = 0;
const pros: number[] = [];

const line = async (name: string, more: Record<string, unknown> = {}) => {
  const v: Record<string, unknown> = { pro_num: pro, cate2_name: name, quo_price: 1000, quo_soo: 1, quo_day: 1, quo_expect: 1000, quo_execute: 500, quo_benefit: 500, quo_company: T, pay_status: "페이먼트등록", app_date: AT, ...more };
  return (await exec(`INSERT INTO QUOTATION_LINE (${Object.keys(v).join(",")}) VALUES (${Object.keys(v).map(() => "?").join(",")})`, Object.values(v))).insertId;
};
const form = (v: Record<string, unknown>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, String(x));
  return fd;
};
async function moved(p: Promise<unknown>): Promise<{ error?: string; msg?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined };
  }
  throw new Error("화면을 옮기지 않았다");
}
const view = async () => (await projectDeleteSeen([(await getProject(pro))!])).get(pro)!;
const removeProject = async (ver: string) => moved((await import("@/app/(app)/projects/actions")).removeProject(form({ pro_num: pro, _ver: ver })));
const removeLine = async (num: number, ver?: string) =>
  moved((await import("@/app/(app)/projects/lineActions")).removeLine(form({ pro_num: pro, num, _ver: ver ?? verOf(await getLine(num), LINE_DELETE_VER) })));
const removeCard = async (num: number, ver: string) => moved((await import("@/app/(app)/cards/actions")).removeCardUse(form({ num, _ver: ver })));
const logs = async () => (await rows<{ kind: string; target_num: number; detail: string }>("SELECT kind, target_num, detail FROM app_audit_log WHERE pro_num = ? AND action = '삭제' ORDER BY id", [pro]))
  .map((r) => ({ kind: r.kind, num: r.target_num, ...(JSON.parse(r.detail) as { values: Record<string, string>; note: string }) }));
const count = async (table: string, col = "pro_num") => (await one<{ n: number }>(`SELECT COUNT(*) n FROM ${table} WHERE ${col} = ?`, [pro]))!.n;
/** 다른 사람의 저장: 열린 채로 두었다가 release() 하면 끝난다 */
async function other(sql: string, args: unknown[]) {
  const c = await pool().getConnection();
  await c.beginTransaction();
  await c.query(sql, args);
  return async () => {
    await c.commit();
    c.release();
  };
}

type Node = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
/** 화면(서버 부품)이 돌려준 모양에서 이 조건에 맞는 부품의 값(props)들 */
function propsIn(tree: unknown, hit: (p: Record<string, unknown>) => boolean): Record<string, unknown>[] {
  if (Array.isArray(tree)) return tree.flatMap((x) => propsIn(x, hit));
  const p = (tree as Node | null)?.props;
  return p ? [...(hit(p) ? [p] : []), ...propsIn(p.children, hit)] : [];
}
const page = (q: Record<string, string>) => ({ params: Promise.resolve({ id: String(pro) }), searchParams: Promise.resolve(q) });

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  cate = (await insertCate1(`${T}대`)).insertId;
  sub = (await insertCate2({ cate_num: cate, cate_title: `${T}대` } as never, `${T}소`, 1)).insertId;
  await insertCard(T, T);
});
beforeEach(async () => {
  hook.me = admin;
  if (!up) return;
  pro = (await exec("INSERT INTO fone_project (project_name, writeid, team, subteam, project_date, project_edate) VALUES (?, '__d', '기획실', '기획1팀', '2026.12.01', '2026.12.01')", [T])).insertId;
  pros.push(pro);
});
afterEach(async () => {
  hook.sql = null;
  hook.boom = "";
  if (!up) return;
  await exec("DELETE FROM app_cate_off WHERE cate_id IN (?)", [[cate, sub]]);
  await exec("DELETE FROM app_card_off WHERE card_id IN (SELECT num FROM fone_card WHERE card_num = ?)", [T]);
});
afterAll(async () => {
  if (up) {
    for (const t of ["QUOTATION_LINE", "app_line_order", "app_project_carry", "app_ledger", "app_audit_log", "app_project_gone", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num IN (?)`, [pros]);
    await exec("DELETE FROM CARD_USED WHERE event_num IN (?)", [pros]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [admin.neo_id]);
    await exec("DELETE FROM REPORT_CATEGORY2 WHERE NUM = ?", [sub]);
    await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [cate]);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
  }
  await pool().end();
});

describe("항목을 잠그는 차례", () => {
  for (const what of ["순서 옮기기", "삭제"] as const)
    it(`항목 ${what}: 앞 번호 항목을 기다리는 동안 그 항목을 먼저 쥐고 있지 않는다(페이먼트 저장과 서로 기다리지 않게)`, async (ctx) => {
      if (!up) return ctx.skip();
      const [a, b] = [await line("앞"), await line("뒤")];
      const release = await other("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE", [a]);
      const { moveLine } = await import("@/app/(app)/projects/lineActions");
      const done = what === "순서 옮기기" ? moveLine({ pro_num: pro, num: b, by: -1, beside: a, to: 1 }) : removeLine(b);
      try {
        await wait(400);
        // 기다리는 중이어야 하고(아직 끝나지 않음), 뒤 번호는 비어 있어야 한다
        expect(await Promise.race([done, wait(50).then(() => "기다림")])).toBe("기다림");
        expect(await tx((c) => rows("SELECT num FROM QUOTATION_LINE WHERE num = ? FOR UPDATE NOWAIT", [b], c))).toHaveLength(1);
      } finally {
        await release();
        await done;
      }
      expect((await listLines(pro)).map((l) => l.cate2_name)).toEqual(what === "순서 옮기기" ? ["뒤", "앞"] : ["앞"]);
    });
});

describe("프로젝트 삭제", () => {
  it("확인창은 함께 지워지는 것을 빠짐없이 알린다: 발행일만 적힌 계산서, 합계 0, 읽을 수 없는 계산서, 이월 안 함", async (ctx) => {
    if (!up) return ctx.skip();
    expect(projectDeleteMessage(await view())).not.toContain("함께 삭제됩니다");
    await line("가");
    await exec("INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?, NULL, 2026, '', '', ?)", [pro, AT]);
    await exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, by_id, by_name, updated_at) VALUES (?, 2026, 5, NULL, '', '', '', ?)", [pro, AT]);
    for (const [money, date, says] of [
      [null, '["2026-12-01"]', "계산서 발행 내역 1건 (합계 0"],
      ['["1,000","-1,000"]', '["",""]', "계산서 발행 내역 2건 (합계 0"],
      ["깨진 값", null, "계산서 발행 내역 (읽을 수 없는 값)"],
    ]) {
      await exec("UPDATE fone_project SET invoice_money = ?, invoice_date = ?, invoice_price = 0 WHERE pro_num = ?", [money, date, pro]);
      const text = projectDeleteMessage(await view());
      for (const x of ["견적 항목 1건", says!, "대조표에 입력한 값 1건", "「이월 안 함」 표시 (2026년)"]) expect(text).toContain(x);
    }
  });

  it("목록에 보인 합계와 지금 항목이 다르면 빈 지문을 내준다", async (ctx) => {
    if (!up) return ctx.skip();
    await line("가");
    const p = (await getProject(pro))!;
    const ver = async (expect_total: number) => (await projectDeleteSeen([{ ...p, expect_total, execute_total: 500 }])).get(pro)!.ver;
    expect(await ver(1000)).not.toBe("");
    expect(await ver(0)).toBe("");
  });

  it("화면을 연 뒤 승인 상태·항목 순서·저장된 견적가·카드 연결·이월이 바뀌었으면 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = [await line("가"), await line("나")];
    const changes: [string, unknown[]][] = [
      ["UPDATE fone_project SET confirm_kuckjang = 'Y' WHERE pro_num = ?", [pro]],
      ["INSERT INTO app_line_order (num, pro_num, pos) VALUES (?, ?, 1)", [b, pro]],
      ["UPDATE QUOTATION_LINE SET quo_expect = 7 WHERE num = ?", [a]],
      ["UPDATE QUOTATION_LINE SET quo_benefit = 7 WHERE num = ?", [a]],
      ["UPDATE QUOTATION_LINE SET card_num = 999999999 WHERE num = ?", [a]],
      ["INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?, NULL, 2026, '', '', ?)", [pro, AT]],
    ];
    const { deleteProject } = await import("@/lib/repo/projects");
    for (const [sql, args] of changes) {
      const { ver } = await view();
      await exec(sql, args);
      await expect(deleteProject(pro, { guard: () => null, seen: ver }), sql).rejects.toThrow(/삭제하지 않았습니다/);
    }
    expect(await count("QUOTATION_LINE")).toBe(2);
    await deleteProject(pro, { guard: () => null, seen: (await view()).ver });
    expect(await count("fone_project")).toBe(0);
  });

  it("확인한 뒤 가져오기가 넣은 항목은 지우지 않고, 삭제를 모두 되돌린다", async (ctx) => {
    if (!up) return ctx.skip();
    await line("가");
    const { ver } = await view();
    hook.sql = async (sql) => {
      if (!sql.startsWith("DELETE FROM QUOTATION_LINE")) return;
      hook.sql = null;
      await line("새로 들어옴");
    };
    expect((await removeProject(ver)).error).toMatch(/삭제하지 않았습니다/);
    expect((await listLines(pro)).map((l) => l.cate2_name)).toEqual(["가", "새로 들어옴"]);
    expect(await count("fone_project")).toBe(1);
    expect(await logs()).toEqual([]);
  });

  it("기록에는 계산서·이월·대조표·항목 값과 순서가 원문 그대로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = [await line("가", { quo_remark: " 앞뒤 빈칸 ", quo_company: "" }), await line("나", { quo_remark: null })];
    await exec("INSERT INTO app_line_order (num, pro_num, pos) VALUES (?, ?, 1), (?, ?, 2)", [b, pro, a, pro]);
    await exec("UPDATE fone_project SET invoice_money = '[\"1,000\"]', invoice_date = '[\"2026-12-01\"]', invoice_price = 1000 WHERE pro_num = ?", [pro]);
    await exec("INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?, 2027, 2026, '', '', ?)", [pro, AT]);
    await exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, by_id, by_name, updated_at) VALUES (?, 2026, 5, 3, '메모', '', '', ?)", [pro, AT]);
    expect((await removeProject((await view()).ver)).msg).toMatch(/견적 항목 2건도 함께/);
    const [p, l1, l2] = await logs();
    expect(p).toMatchObject({ kind: "project", num: pro, values: { invoice_money: '["1,000"]', invoice_date: '["2026-12-01"]', invoice_price: "1000", carry_year: "2027", kept_year: "2026" } });
    expect(JSON.parse(p.values.ledger_rows)).toMatchObject([{ year: 2026, sales: 5, cost: 3, memo: "메모" }]);
    expect([l1, l2].map((l) => [l.num, l.note])).toEqual([[b, "프로젝트 삭제로 함께 삭제함 (1번째 항목)"], [a, "프로젝트 삭제로 함께 삭제함 (2번째 항목)"]]);
    expect(l2.values).toMatchObject({ cate2_name: "가", quo_price: "1000", quo_expect: "1000", quo_execute: "500", quo_remark: " 앞뒤 빈칸 ", quo_company: "", app_date: AT });
    expect(l1.values).not.toHaveProperty("quo_remark");
  });
});

describe("항목 삭제", () => {
  it("화면을 연 뒤 저장된 견적가나 카드 연결이 바뀐 항목은 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await line("가");
    for (const set of ["quo_expect = 7", "quo_benefit = 7", "card_num = 0"]) {
      const ver = verOf(await getLine(n), LINE_DELETE_VER);
      await exec(`UPDATE QUOTATION_LINE SET ${set} WHERE num = ?`, [n]);
      expect((await removeLine(n, ver)).error, set).toMatch(/삭제하지 않았습니다/);
    }
    expect((await removeLine(n)).msg).toMatch(/삭제했습니다/);
  });
});

describe("법인카드 사용 삭제", () => {
  const input = (event_num: number) => ({ cate1: cate, cate2: sub, cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: T, event_num });
  const item = { used_date: "2026.12.01", used_name: "x", reason: "식대", money: 1000, remark: "" };
  const seen = async (num: number, shown: Awaited<ReturnType<typeof listLines>> = []) => (await cardDeleteSeen([(await getCardUse(num))!], undefined, shown)).get(num)!;
  it("화면을 연 뒤 다른 사람이 내역이나 이어진 항목을 고쳤으면 지우지 않는다. 지문이 없어도 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [card] = await insertCardUses(input(pro), [item], admin);
    const shown = await listLines(pro);
    const list = await seen(card);
    expect(await seen(card, shown)).toBe(list); // 카드 목록과 실행가 화면의 지문은 같다
    await updateCardUse(card, verOf(await getCardUse(card), CARD_VER), input(pro), { ...item, money: 2000 });
    expect(await seen(card, shown)).toBe(""); // 실행가 화면에 보인 항목이 이미 옛것이다
    for (const ver of [list, ""]) expect((await removeCard(card, ver)).error).toMatch(/삭제하지 않았습니다/);
    const before = await seen(card);
    await exec("UPDATE QUOTATION_LINE SET quo_execute = 7 WHERE card_num = ?", [card]);
    expect((await removeCard(card, before)).error).toMatch(/삭제하지 않았습니다/);
    expect(await getCardUse(card)).toBeTruthy();
    expect((await removeCard(card, await seen(card))).msg).toMatch(/삭제했습니다/);
    expect(await count("QUOTATION_LINE")).toBe(0);
  });
  it("기록을 적은 뒤 오류가 나면 삭제와 기록이 함께 취소된다(항목·프로젝트·법인카드 사용)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await line("가");
    const [card] = await insertCardUses(input(pro), [item], admin);
    const all = async () => [await count("fone_project"), await count("QUOTATION_LINE"), await count("CARD_USED", "event_num"), await logs()];
    hook.boom = "line";
    expect((await removeLine(n)).error).toBeTruthy();
    hook.boom = "card";
    expect((await removeCard(card, await seen(card))).error).toBeTruthy();
    expect(await all()).toEqual([1, 2, 1, []]);
    hook.boom = "";
    await removeCard(card, await seen(card));
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [pro]);
    // 프로젝트 기록은 적힌 뒤, 함께 지운 항목의 기록에서 오류
    hook.boom = "line";
    expect((await removeProject((await view()).ver)).error).toBeTruthy();
    expect(await all()).toEqual([1, 1, 0, []]);
  });
  it("저장이 프로젝트를 기다리는 사이 카드를 사용 중지하면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const release = await other("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro]);
    const save = insertCardUses(input(pro), [item], admin).then(() => "저장됨", (e: Error) => e.message);
    await wait(200);
    const { num } = (await one<{ num: number }>("SELECT num FROM fone_card WHERE card_num = ?", [T]))!;
    await setCardOff(num, true, "t");
    await release();
    expect(await save).toMatch(/사용 중지한 카드/);
    expect(await count("CARD_USED", "event_num")).toBe(0);
  });
});

describe("화면의 삭제 단추", () => {
  it("프로젝트 목록·실행가·카드 목록의 단추가 보낸 지문으로 지워지고, 목록의 확인창은 지금 지워질 것을 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("가");
    const [c1, c2] = await insertCardUses({ cate1: cate, cate2: sub, cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: T, event_num: pro },
      ["식대", "교통"].map((reason, i) => ({ used_date: "2026.12.01", used_name: "x", reason, money: 1000 * (i + 1), remark: "" })), admin);
    const cards = await import("@/app/(app)/cards/actions");
    const lineAct = await import("@/app/(app)/projects/lineActions");
    const LinesPage = (await import("@/app/(app)/projects/[id]/lines/page")).default;
    const CardsPage = (await import("@/app/(app)/cards/page")).default;
    const ProjectsPage = (await import("@/app/(app)/projects/page")).default;
    const cardRow = (await listLines(pro)).find((l) => Number(l.card_num) === c1)!;
    const lines = await LinesPage(page({}));
    // 확인 창은 어느 항목인지 적는다: 비슷한 줄이 많은 표에서 옆 줄을 지우지 않게
    expect(propsIn(lines, (p) => p.form === `del-${a}`).map((p) => p.message)).toEqual([expect.stringMatching(/^「[^」]*가[^」]*」 항목을 삭제하시겠습니까\?$/)]);
    const verOn = (tree: unknown, hit: (p: Record<string, unknown>) => boolean) => String(propsIn(tree, hit)[0]?.ver ?? "");
    expect((await removeCard(c1, verOn(lines, (p) => p.id === `delc-${cardRow.num}`))).msg).toMatch(/삭제했습니다/);
    expect((await removeCard(c2, verOn(await CardsPage(page({ event_num: String(pro) })), (p) => p.action === cards.removeCardUse))).msg).toMatch(/삭제했습니다/);
    expect((await removeLine(a, verOn(lines, (p) => p.id === `del-${a}` && p.action === lineAct.removeLine))).msg).toMatch(/삭제했습니다/);

    await line("나");
    await exec("UPDATE fone_project SET invoice_date = '[\"2026-12-01\"]' WHERE pro_num = ?", [pro]);
    const { removeProject: act } = await import("@/app/(app)/projects/actions");
    const [btn] = propsIn(await ProjectsPage(page({ gyear: "2026", search: T })), (p) => p.action === act && propsIn(p.children, (x) => x.name === "pro_num" && x.value === pro).length > 0);
    const [del] = propsIn(btn.children, (x) => typeof x.message === "string");
    expect(del.message).toContain("견적 항목 1건");
    expect(del.message).toContain("계산서 발행 내역 1건");
    expect((await removeProject(String(btn.ver))).msg).toMatch(/삭제했습니다/);
  });
});

describe("저장하는 사이 사용 중지된 분류", () => {
  it("사전견적 등록이 확인한 뒤 분류를 중지하면, 몇 번째 항목인지 알리고 하나도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addQuoteLines } = await import("@/app/(app)/projects/lineActions");
    for (const [level, id] of [[2, sub], [1, cate]] as const) {
      const fd = form({ pro_num: pro, _once: crypto.randomUUID() });
      for (const cate2 of [1000, sub])
        for (const [k, v] of Object.entries({ cate1: cate, cate2, cate1_text: "", cate2_text: "직접", price: "1000", qty: "1", days: "1", remark: "" })) fd.append(k, String(v));
      const release = await other("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro]);
      const save = moved(addQuoteLines(fd));
      await wait(200);
      await setCateOff(level, id, true, "t");
      await release();
      expect((await save).error).toMatch(level === 2 ? /^2번째 항목: .*사용 중지/ : /^1번째 항목: .*사용 중지/);
      await setCateOff(level, id, false, "t");
    }
    expect(await count("QUOTATION_LINE")).toBe(0);
  });
  it("저장이 분류·카드를 먼저 잡았으면 사용 중지는 저장이 끝나길 기다린다. 이미 적힌 분류는 그대로 둘 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const { num: cardId } = (await one<{ num: number }>("SELECT num FROM fone_card WHERE card_num = ?", [T]))!;
    const save = (c: Db) => resolveCategory(cate, sub, "", "", c);
    for (const [hold, stop] of [
      [save, (on: boolean) => setCateOff(1, cate, on, "t")],
      [(c: Db) => holdCard(T, c), (on: boolean) => setCardOff(cardId, on, "t")],
      [save, (on: boolean) => setCateOff(2, sub, on, "t")],
    ] as [(c: Db) => Promise<unknown>, (on: boolean) => Promise<boolean>][]) {
      let off: Promise<unknown> = Promise.resolve();
      await tx(async (c) => {
        await hold(c);
        off = stop(true);
        expect(await Promise.race([off, wait(300).then(() => "기다림")])).toBe("기다림");
      }, undefined, { readCommitted: true }); // 카드 사용 수정처럼 빈자리 잠금이 없는 저장에서도
      expect(await off).toBe(true);
      await expect(tx(hold)).rejects.toThrow(/사용 중지/);
      await stop(false);
    }
    await setCateOff(2, sub, true, "t");
    await expect(tx((c) => resolveCategory(cate, sub, "", "", c))).rejects.toThrow(/사용 중지/);
    await expect(tx((c) => resolveCategory(cate, sub, "", "", c, { cate1: cate, cate2: sub }))).resolves.toMatchObject({ cate2_name: `${T}소` });
  });
});
