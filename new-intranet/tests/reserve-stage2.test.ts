/**
 * 리저브 2단계(사용자 결정 2026-12-31): 프로젝트에 쓴 리저브가 계산서 합계에 들어가고, 대표 완료 승인으로 확정된다.
 * 전환이 끝나기 전에는 아무것도 달라지지 않아야 한다: 같은 자료로 전환 전·뒤를 견준다. 로컬 DB에 닿지 않으면 건너뛴다. 만든 자료와 전환 기록은 끝에 되돌린다.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

import { correctUse, saveBill, saveUse } from "@/app/(app)/reserve/actions";
import { saveProject } from "@/app/(app)/projects/actions";
import { carryBasis, carryGap, ledgerCalc, REASON_RESERVE_MISSING, REASON_RESERVE_PLANNED, REASON_UNEXPLAINED, reserveYear, salesByBasis, type ReserveUsed } from "@/lib/carryRules";
import { exec, one, pool, rows } from "@/lib/db";
import { billedTotalOf, billedTotalSql, invoiceItems, invoiceTotalOf } from "@/lib/invoices";
import { newOnceToken } from "@/lib/onceToken";
import { getProject, listProjects, projectSeen, PROJECT_VER, rejectProject, setProjectFlag } from "@/lib/repo/projects";
import { addUse, deleteUse, fixUse, getReserve, insertBill, listReserves, listUses, manualReserveLines, projectUses, reservesFrom, reserveTargetVer, setUseState, verOfUse } from "@/lib/repo/reserve";
import { moveStateOf } from "@/lib/reserveRules";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { readSettingsNow, saveSettings } from "@/lib/settings";
import { verOf } from "@/lib/ver";
import { dropClient, makeClient } from "./clientFixture";
import { dbUp } from "./dbUp";

describe("리저브 2단계 규칙 (DB 없음)", () => {
  const inv = [{ money: "7,000,000", date: "2027.03.10" }];
  it("이관 상태: 전환 뒤에는 계산서 칸을 비워야 「이관 완료」이고, 남겨 두면 매출이 두 번 들어가므로 따로 알린다", () => {
    const s = (noted: number, sum: number, after: boolean, count = 1) => moveStateOf({ noted, sum, after, count });
    expect([s(100, 100, false), s(100, 0, false), s(100, 60, false)]).toEqual(["이관 완료", "금액 다름", "금액 다름"]);
    expect([s(100, 100, true), s(100, 0, true), s(100, 60, true), s(60, 100, true)]).toEqual(["계산서 항목 정리 필요", "이관 완료", "계산서 항목 정리 필요", "금액 다름"]);
    expect([s(0, 100, true, 0), s(0, 0, false, 0)]).toEqual(["미이관", "미이관"]);
    expect(s(0, 0, true, 0)).toBe("이관할 항목 없음");
  });
  const used = (amount: number, done = true, date = "2026-06-01") => [{ date, amount, done }];
  it("매출의 해는 리저브 계산서를 발행한 해와 프로젝트의 해 중 늦은 해다(금액 정정 화면도 이 함수로 보인다)", () => {
    expect(reserveYear({ date: "2026.10.20" }, 2027)).toBe(2027);
    expect(reserveYear({ date: "2027.01.05" }, 2026)).toBe(2027);
    expect(reserveYear({ date: "2026.10.20" }, null)).toBe(2026);
    expect(readFileSync("src/app/(app)/reserve/[id]/page.tsx", "utf8")).toMatch(/const year = reserveYear\(/);
  });
  it("시스템 설정의 메뉴 닫기 안내는 전환이 끝났는지를 그대로 넘긴다", () => {
    const src = readFileSync("src/app/(app)/settings/page.tsx", "utf8");
    expect(src).toMatch(/counts, mailLog, after, reserveT/);
    expect(src).toContain("closeBlock(reserveT, after)");
  });
  it("이월 후보: 리저브로 받은 금액은 발행한 것으로 보고, 화면을 연 뒤 달라지면 지문이 바뀐다", () => {
    expect(carryGap(10_000_000, inv, 2027, 2027, [])).toEqual({ issued: 7_000_000, left: 3_000_000, reason: "계산서 일부 미발행" });
    expect(carryGap(10_000_000, inv, 2027, 2027, used(3_000_000, false)).reason).toBe("");
    expect(carryGap(10_000_000, [], 2027, 2027, used(3_000_000)).reason).toBe("계산서 일부 미발행");
    expect(carryBasis(1, inv, 2027, 2027, [])).not.toBe(carryBasis(1, inv, 2027, 2027, used(1)));
    // 다음 해에 발행한 리저브는 계산서처럼 이 해에 발행한 것으로 세지 않는다
    expect(carryGap(10_000_000, inv, 2027, 2027, used(3_000_000, true, "2028-01-05")).left).toBe(3_000_000);
  });
  const calc = (sales: number, reserve?: ReserveUsed[], projYear = 2027) =>
    ledgerCalc({ year: 2027, projYear, eventYear: projYear, carried: false, invoices: inv, execute: 0, sales, cost: null, reserve });
  it("회계 원장 대조표: 확정분은 매출이고, 빠졌거나 먼저 들어간 금액은 까닭을 적는다", () => {
    expect(calc(10_000_000, used(3_000_000))).toMatchObject({ sysSales: 10_000_000, salesDiff: 0, reasons: [] });
    expect(calc(7_000_000, used(3_000_000)).reasons.map((r) => r.label)).toEqual([REASON_RESERVE_MISSING]);
    expect(calc(10_000_000, used(3_000_000, false))).toMatchObject({ sysSales: 7_000_000, reasons: [{ label: REASON_RESERVE_PLANNED }] });
    expect(calc(8_000_000, used(3_000_000)).reasons.map((r) => r.label)).toEqual([REASON_UNEXPLAINED]);
    expect(calc(7_000_000)).toEqual(calc(7_000_000, []));
  });
  it("두 기준 매출: 프로젝트가 속한 해에만 한 번 들어가고 두 기준의 차이를 만들지 않는다", () => {
    const p = { pro_num: 1, name: "a", projYear: 2027, eventYear: 2027, invoices: inv, storedTotal: 7_000_000, reserve: used(3_000_000) };
    expect(salesByBasis(2027, [p])).toMatchObject({ event: 10_000_000, issue: 10_000_000, reserve: 3_000_000, gaps: [], mismatches: [] });
    expect(salesByBasis(2026, [p])).toMatchObject({ event: 0, issue: 0, reserve: 0 });
    expect(salesByBasis(2027, [{ ...p, invoices: [], storedTotal: 0 }])).toMatchObject({ event: 3_000_000, issue: 3_000_000, eventCount: 1, issueCount: 1 });
  });
  it("매출의 해: 행사보다 늦게 발행한 리저브는 계산서처럼 발행한 해의 매출이고, 행사일 기준은 프로젝트의 해다", () => {
    const late = used(3_000_000, true, "2028-02-01");
    const p = { pro_num: 1, name: "a", projYear: 2027, eventYear: 2027, invoices: inv, storedTotal: 7_000_000, reserve: late };
    expect(salesByBasis(2027, [p])).toMatchObject({ event: 10_000_000, issue: 7_000_000 });
    expect(salesByBasis(2028, [p])).toMatchObject({ event: 0, issue: 3_000_000, issueReserve: 3_000_000 });
    expect(calc(7_000_000, late)).toMatchObject({ salesDiff: -3_000_000, reasons: [{ label: "다음 해 발행" }] });
    // 그 해에 회계 원장 매출이 없어 합계 차이가 0으로 보여도, 빠진 리저브 매출을 알린다
    const missing = ledgerCalc({ year: 2028, projYear: 2027, eventYear: 2027, carried: false, invoices: inv, execute: 0, sales: 0, cost: null, reserve: late });
    expect(missing.reasons.map((r) => r.label)).toContain(REASON_RESERVE_MISSING);
  });
});

const T = "__t_rs2";
const mgr: Member = { neo_no: 0, neo_id: `${T}_a`, neo_name: "이단계관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const boss: Member = { ...mgr, neo_id: `${T}_c`, neo_name: "이단계대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" };

describe("리저브 2단계 (로컬 DB)", () => {
  let up = false, pro = 0, cli = 0, wasOn: boolean | undefined, cut: Record<string, unknown> | undefined;
  const tokens: string[] = [];
  const nothing = async () => undefined;
  const restoreCut = async () => {
    await exec("DELETE FROM app_cutover WHERE id = 1");
    if (cut) await exec(`INSERT INTO app_cutover (${Object.keys(cut).join(",")}) VALUES (${Object.keys(cut).map(() => "?").join(",")})`, Object.values(cut) as never[]);
  };
  const after = (on: boolean) => exec("INSERT INTO app_cutover (id, status) VALUES (1, ?) AS n ON DUPLICATE KEY UPDATE status = n.status", [on ? "done" : "canceled"]);
  const clearReserve = async () => {
    await exec("DELETE U FROM app_reserve_use U JOIN app_reserve R ON R.id = U.reserve_id JOIN app_reserve_bill B ON B.id = R.bill_id WHERE B.client_num = ?", [cli]);
    await exec("DELETE R FROM app_reserve R JOIN app_reserve_bill B ON B.id = R.bill_id WHERE B.client_num = ?", [cli]);
    await exec("DELETE FROM app_reserve_bill WHERE client_num = ?", [cli]);
  };
  const wipe = async () => {
    cli = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [T]))?.num ?? 0);
    await clearReserve();
    await exec("DELETE G FROM app_approval_log G JOIN fone_project P ON P.pro_num = G.pro_num WHERE P.client = ?", [T]);
    await exec("DELETE X FROM app_invoice_extra X JOIN fone_project P ON P.pro_num = X.pro_num WHERE P.client = ?", [T]);
    await exec("DELETE FROM fone_project WHERE client = ?", [T]);
    await exec("DELETE FROM fone_member WHERE neo_id IN (?, ?)", [mgr.neo_id, boss.neo_id]);
    await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [mgr.neo_id, boss.neo_id]);
    await dropClient(T);
  };
  beforeAll(async () => {
    if (!(up = await dbUp())) return;
    await applySchema(pool());
    cut = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
    await wipe();
    await makeClient(T, T);
    cli = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [T]))!.num);
    for (const m of [mgr, boss])
      await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
    wasOn = (await readSettingsNow()).reserveOn;
    await saveSettings({ reserveOn: true }, mgr, undefined, null);
    who.me = mgr;
  });
  beforeEach(async () => {
    if (!up) return;
    await after(true);
    await clearReserve();
    await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [mgr.neo_id, boss.neo_id]);
    await exec("DELETE FROM fone_project WHERE client = ?", [T]);
    pro = (await exec(
      `INSERT INTO fone_project (project_name, writeid, client, client_kor, team, subteam, project_date, project_edate, invoice_money, invoice_date, invoice_price, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo)
       VALUES ('[26997] __t이단계행사', ?, ?, ?, '경영관리', '관리팀', '2026.11.20', '2026-11-20', '["7,000,000"]', '["2026.11.20"]', 7000000, 'Y', 'Y', 'Y', 'N')`, [mgr.neo_id, T, T])).insertId;
  });
  afterAll(async () => {
    if (up) {
      await wipe();
      await restoreCut();
      if (wasOn !== undefined) await saveSettings({ reserveOn: wasOn }, mgr, undefined, null);
      await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [mgr.neo_id, boss.neo_id]);
      if (tokens.length) await exec(`DELETE FROM app_submit_token WHERE token IN (${tokens.map(() => "?").join(",")})`, tokens);
    }
    await pool().end();
  });

  const reserveOf = async (amount = 10_000_000) => {
    const bill = await insertBill(mgr, { client_num: cli, issue_date: "2026-06-01", total: amount, memo: T, moved_from: null }, [{ po_no: "PO-1", amount, from_pro_num: null, memo: "" }], nothing);
    return (await listReserves({ bill }))[0];
  };
  const spend = async (rid: number, amount: number) => addUse(mgr, rid, reserveTargetVer((await getReserve(rid))!), { kind: "사용", amount, pro_num: pro, state: "예정", basis: "" }, nothing);
  const useNow = async (rid: number) => (await listUses({ reserve: rid }))[0];
  const seen = async () => (await projectSeen([(await getProject(pro))!])).get(pro)!;
  const approve = async () => setProjectFlag(pro, "ceo", boss, await seen());
  /** 목록이 센 합계(SQL)와 프로젝트 한 건으로 센 합계(JS) */
  const totals = async () => {
    const p = (await getProject(pro))!;
    const sql = Number((await one<{ n: number }>(`SELECT ${billedTotalSql("p.")} n FROM fone_project p WHERE p.pro_num = ?`, [pro]))!.n);
    expect(billedTotalOf({ ...p, reserve_used: (await projectUses(pro)).reduce((s, u) => s + u.amount, 0) })).toBe(sql);
    return sql;
  };
  /** 화면 동작 하나를 부르고 안내 글 또는 오류 글을 돌려준다 */
  const act = async (f: (fd: FormData) => Promise<unknown>, v: Record<string, string>, more?: (fd: FormData) => void) => {
    const fd = new FormData();
    for (const [k, x] of Object.entries(v)) fd.set(k, x);
    more?.(fd);
    try {
      const r = (await f(fd)) as { msg?: string; error?: string } | undefined;
      return { msg: r?.msg ?? "", error: r?.error ?? "" };
    } catch (e) {
      if (!(e instanceof Moved)) throw e;
      const q = new URL(e.url, "http://x").searchParams;
      return { msg: q.get("msg") ?? "", error: q.get("error") ?? "" };
    }
  };

  it("전환 전: 사용을 등록해도 계산서 합계·결재·이월에 들어가지 않고, 예정·확정은 관리팀이 직접 바꾼다", async (ctx) => {
    if (!up) return ctx.skip();
    await after(false);
    const saw = await seen();
    const r = await reserveOf();
    const id = await spend(r.id, 3_000_000);
    expect(await totals()).toBe(7_000_000);
    expect(await projectUses(pro)).toEqual([]);
    expect(await seen()).toBe(saw);
    expect(await approve()).toBe(true);
    expect((await useNow(r.id)).state).toBe("예정");
    expect(await setUseState(id, "확정", nothing)).toBe(true);
    expect(await rejectProject(pro, "ceoCancel", boss, "다시")).toBe(true);
    expect((await useNow(r.id)).state).toBe("확정");
    await expect(fixUse(id, verOfUse(await useNow(r.id)), 1_000_000, "x", nothing)).rejects.toThrow(/전환한 뒤/);
    expect(await deleteUse(id, verOfUse(await useNow(r.id)), nothing)).toBeTruthy();
  });

  it("전환 뒤: 예정도 합계에 들어가고, 대표 완료 승인이 확정하고, 승인 취소가 되돌린다. 변경 기록이 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await reserveOf();
    const old = await seen();
    const id = await spend(r.id, 3_000_000);
    expect(await totals()).toBe(10_000_000);
    expect((await listProjects({ q: "__t이단계행사" } as never, mgr, 0, 10) as { list: { pro_num: number; reserve_used: number }[] }).list.filter((p) => p.pro_num === pro).map((p) => Number(p.reserve_used))).toEqual([3_000_000]);
    // 리저브가 더해진 것을 보지 못한 대표의 승인은 막는다
    await expect(setProjectFlag(pro, "ceo", boss, old)).rejects.toThrow();
    await expect(setUseState(id, "확정", nothing)).rejects.toThrow(/자동으로/);
    expect(await approve()).toBe(true);
    expect((await projectUses(pro)).map((u) => [u.po_no, u.issue_date, u.amount, u.state])).toEqual([["PO-1", "2026-06-01", 3_000_000, "확정"]]);
    expect(await rejectProject(pro, "ceoCancel", boss, "다시")).toBe(true);
    expect((await useNow(r.id)).state).toBe("예정");
    const log = await rows<{ note: string }>("SELECT JSON_UNQUOTE(JSON_EXTRACT(detail, '$.note')) note FROM app_audit_log WHERE kind = 'reserve' AND target_num = ? ORDER BY id", [id]);
    expect(log.map((l) => l.note)).toEqual(["대표 완료 승인으로 확정", "완료 승인이 취소되어 예정으로 되돌림"]);
  });

  it("승인 뒤: 새 사용은 바로 확정, 삭제는 막고, 금액 정정은 사유와 함께 확정을 유지한다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await reserveOf();
    await approve();
    const once = newOnceToken();
    tokens.push(once);
    expect(await act(saveUse, { _once: once, _ver: reserveTargetVer((await getReserve(r.id))!), reserve_id: String(r.id), kind: "사용", use_amount: "3,000,000", pro_num: String(pro), basis: "" })).toMatchObject({ error: "" });
    let u = await useNow(r.id);
    expect(u.state).toBe("확정");
    await expect(deleteUse(u.id, verOfUse(u), nothing)).rejects.toThrow(/금액 정정/);
    const fix = async (amount: string, why: string, ver = verOfUse(u)) => act(correctUse, { id: String(u.id), reserve_id: String(r.id), _ver: ver, fix_amount: amount, fix_why: why });
    expect((await fix("2,500,000", "")).error).toMatch(/사유/);
    expect((await fix("0", "x")).error).not.toBe("");
    expect((await fix("10,000,001", "x")).error).toMatch(/잔액/);
    const stale = verOfUse(u);
    expect((await fix("2,500,000", "실제 사용 금액")).error).toBe("");
    u = await useNow(r.id);
    expect(u).toMatchObject({ amount: 2_500_000, state: "확정", was_amount: 3_000_000, fix_why: "실제 사용 금액" });
    expect(await totals()).toBe(9_500_000);
    expect((await getReserve(r.id))!.left).toBe(7_500_000);
    expect((await fix("2,600,000", "x", stale)).error).not.toBe("");
    // 승인한 금액으로 되돌리면 정정 표시가 없어진다
    expect((await fix("3,000,000", "되돌림")).error).toBe("");
    expect(await useNow(r.id)).toMatchObject({ was_amount: null, fix_why: "" });
    expect((await rows<{ note: string }>("SELECT JSON_UNQUOTE(JSON_EXTRACT(detail, '$.note')) note FROM app_audit_log WHERE kind = 'reserve' AND target_num = ? AND JSON_UNQUOTE(JSON_EXTRACT(detail, '$.note')) LIKE '금액 정정%' ORDER BY id", [u.id])).map((l) => l.note)).toEqual(["금액 정정 사유: 실제 사용 금액", "금액 정정 사유: 되돌림"]);
    // 승인을 취소하면 삭제할 수 있다
    await rejectProject(pro, "ceoCancel", boss, "프로젝트 잘못 지정");
    expect(await deleteUse(u.id, verOfUse(await useNow(r.id)), nothing)).toBeTruthy();
  });

  it("대표 승인과 사용 등록·정정이 동시에 와도 승인된 프로젝트에 예정이 남거나, 승인한 금액과 다르게 확정되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await reserveOf();
    await spend(r.id, 1_000_000);
    const u = await useNow(r.id), saw = await seen(), target = reserveTargetVer((await getReserve(r.id))!);
    const done = await Promise.allSettled([
      setProjectFlag(pro, "ceo", boss, saw),
      addUse(mgr, r.id, target, { kind: "사용", amount: 2_000_000, pro_num: pro, state: "예정", basis: "" }, nothing),
      fixUse(u.id, verOfUse(u), 1_500_000, "정정", nothing),
    ]);
    const approved = done[0].status === "fulfilled";
    expect(done.filter((d) => d.status === "rejected").map((d) => String((d as PromiseRejectedResult).reason)).filter((m) => /deadlock|timeout/i.test(m))).toEqual([]);
    const now = await projectUses(pro);
    expect(new Set(now.map((x) => x.state))).toEqual(new Set([approved ? "확정" : "예정"]));
  });

  describe("섞인 계산서: 프로젝트 「계산서 발행」에서 리저브로 전환", () => {
    type Row = { money: string; date?: string; memo?: string; issuer?: string; cut?: string; po?: string; once?: string };
    /** 화면 하나: 연 때의 프로젝트 지문과 리저브 지문 */
    const open = async () => ({ ver: verOf((await getProject(pro))!, PROJECT_VER), cutSeen: await reservesFrom(pro) });
    const send = async (list: Row[], page?: { ver: string; cutSeen: string }, name = "__t이단계행사") => {
      const at = page ?? (await open());
      return act(saveProject, { pro_num: String(pro), _ver: at.ver, client: T, subteam: "관리팀", projectname: name, start_date: "2026-11-20", end_date: "", quotation: "0", po_gbn: "N", common_project: "team"}, (fd) => {
        for (const r of list) {
          fd.append("invoice_money", r.money); fd.append("invoice_date", r.date ?? ""); fd.append("invoice_raw", ""); fd.append("invoice_issuer", r.issuer ?? ""); fd.append("invoice_memo", r.memo ?? "");
          fd.append("invoice_cut", r.cut ?? ""); fd.append("invoice_po", r.po ?? "");
          const once = r.cut ? (r.once ?? newOnceToken()) : "";
          if (once) tokens.push(once);
          fd.append("invoice_once", once); fd.append("invoice_seen", r.cut ? at.cutSeen : "");
        }
      });
    };
    const mine = () => listReserves({ client: cli });

    it("줄에는 남은 금액만 남고, 전환한 금액은 발행일·클라이언트·발생 프로젝트와 함께 「리저브」에 등록된다", async (ctx) => {
      if (!up) return ctx.skip();
      const r = await send([{ money: "10,000,000", date: "2026-12-01", cut: "3,000,000", po: "PO-9" }]);
      expect(r.error).toBe("");
      expect(r.msg).toContain("3,000,000원을 「리저브」에 등록");
      const p = (await getProject(pro))!;
      expect(invoiceItems(p)).toMatchObject([{ money: "7,000,000", date: "2026.12.01", memo: "계산서 10,000,000원 중 3,000,000원 리저브 전환" }]);
      expect(await mine()).toMatchObject([{ po_no: "PO-9", amount: 3_000_000, left: 3_000_000, issue_date: "2026-12-01", client_num: cli, from_pro_num: pro }]);
      expect((await rows<{ title: string }>("SELECT title FROM app_audit_log WHERE kind = 'reserve' AND pro_num = ? ORDER BY id", [pro])).map((x) => x.title)).toEqual(["리저브 계산서", "PO별 리저브 PO-9"]);
      // 전환한 금액을 이 프로젝트에 쓰면 처음 계산서 금액이 된다
      await spend((await mine())[0].id, 3_000_000);
      expect(await totals()).toBe(10_000_000);
    });
    it("전액을 전환하면 줄이 없어진다", async (ctx) => {
      if (!up) return ctx.skip();
      expect((await send([{ money: "5,000", date: "2026-12-01", cut: "5,000" }])).error).toBe("");
      expect(invoiceTotalOf((await getProject(pro))!)).toBe(0);
      expect((await mine()).map((x) => x.amount)).toEqual([5000]);
    });
    it.each([
      ["일부 전환: 남은 줄이 저장 전과 같다", { money: "10,000,000", date: "2026-11-20", cut: "3,000,000" }, 3_000_000],
      ["전액 전환: 새 줄이 통째로 빠져 프로젝트가 그대로다", { money: "3,000,000", date: "2026-12-01", cut: "3,000,000" }, 3_000_000],
    ])("같은 저장이 다시 와도 한 번만 등록한다. %s", async (_, row: Row, amount) => {
      if (!up) return;
      const list = [{ ...row, once: newOnceToken() }], keep = { money: "7,000,000", date: "2026-11-20" };
      const body = amount === 3_000_000 && row.money === "3,000,000" ? [keep, ...list] : list;
      const page = await open();
      const both = await Promise.all([send(body, page), send(body, page)]);
      expect(both.filter((r) => !r.error).length).toBe(1);
      // 응답이 끊긴 뒤 같은 화면에서, 또는 화면을 새로 불러와 적던 값을 되살려 다시 저장
      expect((await send(body, page)).error).toMatch(/이미 등록/);
      expect((await send(body)).error).toMatch(/이미 등록/);
      expect((await mine()).map((x) => x.amount)).toEqual([amount]);
    });
    it("두 창이나 두 사람이 같은 계산서를 전환하면 나중 저장은 알리고 멈춘다", async (ctx) => {
      if (!up) return ctx.skip();
      const list = [{ money: "10,000,000", date: "2026-11-20", cut: "3,000,000" }];
      const page = await open();
      const both = await Promise.all([send(list, page), send(list, page)]);
      expect(both.filter((r) => !r.error).length).toBe(1);
      expect((await send(list, { ...(await open()), cutSeen: page.cutSeen })).error).toMatch(/새로 등록되었거나/);
      expect((await mine()).map((x) => x.amount)).toEqual([3_000_000]);
    });
    it("리저브는 모두 조회하므로 원래 금액·발행처·메모는 계산서 메모에 적지 않고 변경 기록에만 남긴다", async (ctx) => {
      if (!up) return ctx.skip();
      expect((await send([{ money: "10,000,000", date: "2026-12-01", issuer: "발행처비공개", memo: "메모비공개", cut: "3,000,000" }])).error).toBe("");
      const bill = await one<{ memo: string }>("SELECT memo FROM app_reserve_bill WHERE client_num = ?", [cli]);
      expect(bill?.memo).toBe("프로젝트 계산서에서 전환");
      const log = await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'reserve' AND title = '리저브 계산서' AND pro_num = ?", [pro]);
      expect(JSON.stringify(log?.detail)).toMatch(/10,000,000원 중 3,000,000원.*발행처비공개.*메모비공개/);
    });
    it("전환 기록을 붙인 메모가 길이를 넘으면 기록을 빼지 않고 알린다", async (ctx) => {
      if (!up) return ctx.skip();
      expect((await send([{ money: "10,000,000", date: "2026-12-01", memo: "가".repeat(195), cut: "3,000,000" }])).error).toMatch(/메모/);
      expect(await mine()).toEqual([]);
    });
    const moveIt = (total: number, date = "2026-11-20", moved: number | null = pro) =>
      act(saveBill, { client_num: String(cli), issue_date: date, total: String(total), amount: String(total), bill_memo: "", memo: "", po_no: "", from_pro_num: "", moved_from: moved ? String(moved) : "" }, (fd) => { const t = newOnceToken(); tokens.push(t); fd.set("_once", t); });
    const rename = (name: string) => exec("UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [`[26997] ${name}`, pro]);
    it("예전 리저브 프로젝트는 「이관」만 쓴다: 전체든 일부든 전환을 막는다", async (ctx) => {
      if (!up) return ctx.skip();
      await rename("__t이단계 리저브");
      for (const cut of ["7,000,000", "3,000,000"]) expect((await send([{ money: "7,000,000", date: "2026-11-20", cut }], undefined, "__t이단계 리저브")).error).toMatch(/기존 수기 입력분/);
      expect(await mine()).toEqual([]);
      expect(invoiceTotalOf((await getProject(pro))!)).toBe(7_000_000);
    });
    it("이관은 같은 발행일로 두 번 되지 않는다(원래 받은 금액으로 고쳐 등록해도). 전환 전에는 1단계 동작 그대로다", async (ctx) => {
      if (!up) return ctx.skip();
      await rename("__t이단계 리저브");
      expect((await moveIt(10_000_000)).error).toBe("");
      expect((await moveIt(7_000_000)).error).toMatch(/이미 이관/);
      expect((await moveIt(5_000_000, "2026-11-21")).error).toBe("");
      await after(false);
      expect((await moveIt(7_000_000)).error).toBe("");
    });
    it("이관한 뒤 행사명을 바꿔도 같은 계산서를 전환할 수 없고, 남은 항목이 「기존 수기 입력분」에 보인다", async (ctx) => {
      if (!up) return ctx.skip();
      await rename("__t이단계 리저브");
      expect((await moveIt(10_000_000)).error).toBe("");
      await rename("__t이단계행사");
      expect((await send([{ money: "7,000,000", date: "2026-11-20", cut: "3,000,000" }])).error).toMatch(/이미 있습니다/);
      const shown = async () => (await manualReserveLines()).some((x) => x.pro_num === pro);
      expect(await shown()).toBe(true);
      await after(false);
      expect(await shown()).toBe(false);
      await after(true);
      // 항목을 비우고 다른 행사로 쓰면 그 행사의 새 계산서는 상관없다
      expect((await send([{ money: "2,000,000", date: "2026-12-10" }])).error).toBe("");
      expect(await shown()).toBe(false);
      expect((await send([{ money: "2,000,000", date: "2026-12-10", cut: "500,000" }])).error).toBe("");
    });
    it("「리저브」에 직접 등록한 계산서는 전환할 수 없고, 전환한 계산서는 직접 등록할 수 없다", async (ctx) => {
      if (!up) return ctx.skip();
      const row = { money: "7,000,000", date: "2026-11-20", cut: "3,000,000" };
      expect((await moveIt(3_000_000, "2026-11-20", null)).error).toBe("");
      expect((await moveIt(3_000_000, "2026-11-20", null)).error).toMatch(/이미 등록/);
      expect((await send([row])).error).toMatch(/이미 있습니다/);
      await clearReserve();
      expect((await send([row])).error).toBe("");
      expect((await moveIt(3_000_000, "2026-11-20", null)).error).toMatch(/이미 등록/);
      expect((await mine()).length).toBe(1);
    });
    it("한 번에 전환하는 줄끼리는 발행일과 금액이 같아도 다른 계산서로 등록한다", async (ctx) => {
      if (!up) return ctx.skip();
      const row = { money: "5,000", date: "2026-12-01", cut: "1,000" };
      expect((await send([row, row])).error).toBe("");
      expect((await mine()).map((x) => x.amount)).toEqual([1000, 1000]);
    });
    it("전환할 금액은 처음 적을 때의 리저브 지문과 함께 보관되고, 지우면 새로 받는다", () => {
      const src = readFileSync("src/components/InvoiceRows.tsx", "utf8");
      expect(src).toContain("seen: r.seen ?? cutSeen");
      expect(src).toContain("once: undefined, seen: undefined");
      expect(src).not.toContain("_cut_seen");
    });
    it("사용을 등록할 때 계산서 항목에 같은 금액이 남아 있으면 알린다(전환 뒤에만)", async (ctx) => {
      if (!up) return ctx.skip();
      const use = async (amount: number) => {
        const r = await reserveOf(8_000_000);
        const out = await act(saveUse, { reserve_id: String(r.id), _ver: reserveTargetVer((await getReserve(r.id))!), kind: "사용", use_amount: String(amount), pro_num: String(pro), basis: "" }, (fd) => { const t = newOnceToken(); tokens.push(t); fd.set("_once", t); });
        await clearReserve();
        return out.msg;
      };
      expect(await use(7_000_000)).toContain("같은 금액(7,000,000원)");
      expect(await use(6_000_000)).toBe("등록했습니다.");
      await after(false);
      expect(await use(7_000_000)).toBe("등록했습니다.");
    });
    it("금액·발행일이 맞지 않거나, 메뉴가 닫혔거나, 전환 전이면 프로젝트도 저장하지 않는다", async (ctx) => {
      if (!up) return ctx.skip();
      const bad: [Row, RegExp][] = [
        [{ money: "1,000", date: "2026-12-01", cut: "1,001" }, /보다 큽니다/],
        [{ money: "1,000", cut: "100" }, /발행일/],
        [{ money: "1,000", date: "2026-12-01", cut: "0" }, /전환할 금액/],
        [{ money: "1,000", date: "2026-12-01", po: "PO" }, /전환할 금액을 입력/],
      ];
      for (const [row, why] of bad) expect((await send([row])).error).toMatch(why);
      const ok = [{ money: "1,000", date: "2026-12-01", cut: "100" }];
      await exec("UPDATE app_cutover SET status = 'canceled' WHERE id = 1");
      expect((await send(ok)).error).toMatch(/전환할 수 없습니다/);
      await after(true);
      await saveSettings({ reserveOn: false }, mgr, undefined, null);
      try {
        expect((await send(ok)).error).toMatch(/닫혀/);
      } finally {
        await saveSettings({ reserveOn: true }, mgr, undefined, null);
      }
      expect(invoiceTotalOf((await getProject(pro))!)).toBe(7_000_000);
      expect(await mine()).toEqual([]);
    });
  });
});
