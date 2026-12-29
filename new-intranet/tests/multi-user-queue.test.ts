/**
 * 여러 명이 함께 쓸 때(2026-12-28 보고서) 고친 결재·페이먼트 규칙.
 *   앞쪽: 화면 규칙(rules)과 SQL 짝이 같은 답인지, 새 규칙. 뒤쪽: 로컬 DB 로 반려·요청 취소·지급예정일·순서를 끝까지 돌린다(DB 에 닿지 않으면 건너뛴다).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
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
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me }));

import { turnText } from "@/components/Turn";
import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { fieldLabel, parseDetail } from "@/lib/auditLabels";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { addDaysIso, eventEndIso, kstTodayIso, showDate } from "@/lib/dates";
import { eventEndSql } from "@/lib/sort";
import type { Member } from "@/lib/roles";
import {
  canCancelRequest, finishesPayment, isProjectReject, paymentActions, paymentDueEditable, paymentStage, paymentStepNow, payoutPassed, projectActions, projectReturned, requestTransition, type PaymentAction, type PaymentFlags,
} from "@/lib/rules";
import { newOnceToken } from "@/lib/onceToken";
import { lockTaxRules } from "@/lib/settings";
import { TAX_NONE } from "@/lib/taxFormula";
import { applyPaymentAction, deletePayment, PAYMENT_DELETE_VER, dropFrozenCalc, freezePayCalcs, countPayments, getPayment, LinesMoved, listPayments, lockPaymentWithLines, madeBy, nextAwaiting, PAYMENT_LOCK_TX, PAYMENT_BODY, PAYMENT_VER, paymentUnfinished, QUEUE_ORDER, requestedAt, saveDueChecked, saveDuesChecked, savePayment } from "@/lib/repo/payments";
import { dueSeenOf } from "@/lib/round";
import { accountEdited, auditDue, dueChanges, sameMoneyOf } from "@/lib/repo/paymentSigns";
import { payRecord } from "@/lib/repo/paymentAudit";
import { changedSinceReject } from "@/lib/repo/paymentReject";
import { awaitingCount } from "@/lib/repo/awaiting";
import { countProjects, deleteProject, getProject, insertProject, listProjects, projectSeen, rejectProject, setProjectFlag } from "@/lib/repo/projects";
import { getLines, insertLine, ownBound } from "@/lib/repo/lines";
import { payeesOf, payeesVer, savePartnerAccount, savePaymentAccount } from "@/lib/repo/accounts";
import { lastEdit } from "@/lib/repo/lastEdit";
import { RESTORE_LOST_MARK } from "@/lib/restoreHold";
import { ACTOR_CHANGED, ACTOR_GONE, audit } from "@/lib/audit";
import { REASON_ETC } from "@/lib/reasons";
import { STALE_DELETE, verOf } from "@/lib/ver";

/** 돌 때마다 다른 이름 */
const RUN = Date.now().toString(36);
const T = `__q결재팀${RUN}`, P = `__q${RUN}_`, CO = `__q업체${RUN}`, CL = `__q${RUN}`;
const base: Member = { neo_no: 0, neo_id: `${P}staff`, neo_name: "큐직원", neo_team: "기획실", neo_subteam: T, neo_manager: "", neo_auth: 1, neo_mail: null } as Member;
const staff = base;
const lead: Member = { ...base, neo_id: `${P}lead`, neo_name: "큐팀장", neo_manager: T };
const admin: Member = { ...base, neo_id: `${P}admin`, neo_name: "큐관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };
const ceo: Member = { ...base, neo_id: `${P}ceo`, neo_name: "큐대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" };
const today = "2026-12-28";
const flags = (o: Partial<PaymentFlags>): PaymentFlags => ({ pay_wirteid: staff.neo_id, REQ_MANAGER: "N", REQ_MANAGER_ID: lead.neo_id, REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "Y", leader_now: lead.neo_id, due_date: null, last_action: null, ...o });

describe("새 결재 규칙", () => {
  it("지급예정일 당일부터 대표 승인이 끝난 건은 반려하지 못한다. 승인 전 건은 날짜와 상관없이 반려한다", () => {
    const done = { REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "Y" };
    expect(paymentActions(ceo, flags({ ...done, due_date: "2026-12-29" }), today)).toEqual(["ceoReset"]);
    expect(paymentActions(ceo, flags({ ...done, due_date: "2026-12-28" }), today)).toEqual([]);
    // 지급예정일이 비어 있으면 이미 보냈는지 알 수 없어 반려하지 못한다. 관리팀은 날짜를 적을 수 있다(옛 자료처럼 진행 상태가 비어 있어도)
    for (const due_date of [null, ""]) {
      expect(paymentActions(ceo, flags({ ...done, due_date }), today)).toEqual([]);
      for (const PAY_STATUS of ["Y", "", null]) expect(paymentDueEditable(admin, flags({ ...done, due_date, PAY_STATUS }))).toBe(true);
    }
    expect(paymentActions(ceo, flags({ REQ_MANAGER: "Y", REQ_ADMIN: "Y", due_date: null }), today)).toContain("ceoReset");
    expect(payoutPassed(flags({ REQ_CEO: "N", due_date: "2026-12-01" }), today)).toBe(false);
    expect(paymentActions(ceo, flags({ REQ_MANAGER: "Y", REQ_ADMIN: "Y", due_date: "2026-12-01" }), today)).toContain("ceoReset");
  });
  it("요청 취소는 등록자만, 다른 사람이 승인하기 전까지만", () => {
    expect(canCancelRequest(staff, flags({}))).toBe(true);
    expect(canCancelRequest(lead, flags({}))).toBe(false);
    expect(canCancelRequest(staff, flags({ REQ_MANAGER: "Y" }))).toBe(false);
    expect(canCancelRequest(staff, flags({ REQ_ADMIN: "Y" }))).toBe(false);
    for (const PAY_STATUS of ["R", "N", null]) expect(canCancelRequest(staff, flags({ PAY_STATUS }))).toBe(false);
    // 팀장이 올려 팀장 단계가 스스로 통과한 것은 다른 사람의 승인이 아니다
    expect(canCancelRequest(lead, flags({ pay_wirteid: lead.neo_id, REQ_MANAGER: "Y" }))).toBe(true);
  });
  it("결재 차례: 팀장 → 관리팀 → 대표, 결재 중이 아니면 없음", () => {
    expect(paymentStepNow(flags({}))).toBe("leader");
    expect(paymentStepNow(flags({ REQ_MANAGER: "Y" }))).toBe("admin");
    expect(paymentStepNow(flags({ REQ_MANAGER: "Y", REQ_ADMIN: "Y" }))).toBe("ceo");
    expect(paymentStepNow(flags({ PAY_STATUS: "R" }))).toBeNull();
  });
  it("프로젝트 반려는 승인할 차례인 사람만 한다", () => {
    const f = (s: string) => ({ neo_id: staff.neo_id, confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3], project_date: "2026.12.01" }) as never;
    for (const s of ["NNNN", "YNNN", "YYNN", "YYYN", "YYYY"])
      for (const m of [staff, lead, admin, ceo]) {
        const a = projectActions(m, f(s), lead.neo_id, false, today);
        const approve = a.filter((x) => !isProjectReject(x) && x !== "manager");
        expect(a.filter((x) => isProjectReject(x) && x !== "ceoCancel").length, `${m.neo_id} ${s}`).toBe(approve.length);
      }
    const back = { confirm_manager: "N", confirm_kuckjang: "N", confirm_admin: "N", confirm_ceo: "N" };
    expect(projectReturned({ ...back, last_action: "adminReject" })).toBe(true);
    expect(projectReturned({ ...back, last_action: "manager" })).toBe(false);
    expect(projectReturned({ ...back, confirm_manager: "Y", last_action: "adminReject" })).toBe(false);
  });
});

let up = false;
let pro = 0, partner = 0;
const cat = { cate1: 43, cate2: 1000, cate1_text: "__q분류", cate2_text: "__q항목" };
const act = async (num: number, a: Exclude<PaymentAction, "delete">, m: Member, reason = "") => applyPaymentAction(num, a, m, reason, verOf(await getPayment(num), PAYMENT_BODY));
async function pay(writer: Member, money = "100,000", request = true) {
  const l = await insertLine(pro, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO } as never, writer.neo_id, pool());
  return savePayment({
    existing: undefined, proNum: pro, lineNums: [l], writer, leaderId: lead.neo_id, actor: writer, payeeCompany: CO, request: request ? () => requestTransition(writer, lead.neo_id) : null,
    input: { pay_money: money, tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "처음" },
  } as never);
}
/** 직원이 고치지 않고 다시 승인요청한다 */
async function applyRequestAgain(n: number, by = staff) {
  const p = (await getPayment(n))!;
  await savePayment({
    existing: p, proNum: pro, lineNums: p.line_nums, writer: by, leaderId: lead.neo_id, actor: by, payeeCompany: CO, ver: verOf(p, PAYMENT_VER), request: () => requestTransition(by, lead.neo_id),
    input: { pay_money: p.pay_money!, tax: p.tax!, pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: p.remark! },
  });
}
/** 서버 동작을 이 사람으로 부르고, 옮겨 간 주소(안내 포함)를 돌려준다 */
async function call(fn: (fd: FormData) => Promise<unknown>, m: Member, fields: Record<string, string | string[]>): Promise<string> {
  who.me = m;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x);
  try {
    return JSON.stringify((await fn(fd)) ?? null);
  } catch (e) {
    if (e instanceof Moved) return decodeURIComponent(e.url.replaceAll("+", " "));
    throw e;
  }
}
const actions = () => import("@/app/(app)/payments/actions");
/** 화면에서 삭제 단추를 누른 것처럼, 지금 내용의 지문(_ver)과 함께 지운다 */
const delPayment = async (n: number, me: Member) => deletePayment(n, me, verOf(await getPayment(n), PAYMENT_DELETE_VER));
const seenOf = async (n: number) => verOf(await getPayment(n), PAYMENT_BODY);
/** 지금 저장된 날짜를 본 화면에서 관리팀이 지급예정일을 저장한다 */
const putDue = async (n: number, iso: string) => { const p = (await getPayment(n))!; return saveDueChecked(n, { iso, seen: dueSeenOf(p), shown: p.due_date ?? "" }, admin); };
const roundOf = async (n: number) => String((await getPayment(n))!.round);
const dueLogs = async (n: number) =>
  (await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'payment' AND target_num = ? ORDER BY id", [n]))
    .map((x) => parseDetail(x.detail).changes?.pay_due).filter(Boolean);
/** 이 시험이 만든 것만 지운다: 만들 때 받은 번호로. 이름 앞글자로 지우면 다른 자료까지 지울 수 있다. 앞 시험이 멈춰 남긴 것은 이름(RUN)이 달라 부딪히지 않는다 */
const made = { members: [] as number[] };
const cleanPays = async (pro: number) => {
  const nums = (await rows<{ num: number }>("SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?", [pro])).map((x) => x.num);
  for (const n of nums) for (const { table } of PAYMENT_TABLES) await exec(`DELETE FROM ${table} WHERE pay_num = ?`, [n]);
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE pro_num = ?", [pro]);
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
  await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [pro]);
  await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [pro]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  for (const m of [staff, lead, admin, ceo])
    made.members.push((await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager])).insertId);
  partner = Number(((await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [CO])) as { insertId: number }).insertId);
  await savePartnerAccount(partner, { bank: "KB국민은행", account: "111-22-444", holder: "큐업체" });
  await makeClient(CL, "큐고객");
  pro = (await insertProject(
    { client: CL, client_kor: "큐고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: "2026.01.05", end_date: "", project_place: "", project_target: "", project_name: "__큐행사",
      po_gbn: "N", po_number: "", description: "", common_project: "team" }, staff.neo_id, [], "2026-01-01 10:00:00")).id;
});
afterAll(async () => {
  if (!up) return;
  // 준비가 중간에 멈췄으면 만든 것까지만(번호가 0 인 것은 만들지 못한 것)
  if (pro) {
    await cleanPays(pro);
    await deleteProject(pro);
  }
  if (partner) {
    await exec("DELETE FROM app_audit_log WHERE kind = 'partner' AND target_num = ?", [partner]);
    await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [partner]);
    await exec("DELETE FROM fone_partners WHERE num = ?", [partner]);
  }
  for (const no of made.members) await exec("DELETE FROM fone_member WHERE neo_no = ?", [no]);
  await dropClient(CL);
});

describe("화면 규칙과 SQL 짝", () => {
  it("행사 끝나는 날: eventEndSql 은 eventEndIso 와 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const real = (await rows<{ d: string | null }>("SELECT DISTINCT project_date d FROM fone_project")).map((x) => x.d);
    const all = [...new Set([...real, null, "", "미정", "2026.12.24", "2026-12-20 ~ 2026-12-23", "2026/12/20-2026/12/24", " 2026.1.5 ", "2026.02.30", "2026.12.31-2027.01.02", "2026.02.10-2026.02.31", "2026.02.31-2026.03.02", "2026.12.24 오후",
      // 받아들이는 해(YEAR_MIN~YEAR_MAX) 밖
      "1989.12.31", "1990.01.01", "2100.12.31", "2101.01.01", "0026.05.01", "2026.12.30-2101.01.02", "1989.12.30-1990.01.02"])];
    const got = await rows<{ v: string | null; e: string | null }>(
      all.map(() => `SELECT v, DATE_FORMAT(${eventEndSql("v")}, '%Y-%m-%d') e FROM (SELECT ? v) t`).join(" UNION ALL "), all);
    const bad = got.map((x) => ({ v: x.v, sql: x.e, js: eventEndIso(x.v) })).filter((x) => x.sql !== x.js);
    expect(bad).toEqual([]);
  });
  it("처음 화면(올해 + 안 끝난 건): 지난해 것은 결재·지급이 안 끝난 것만", async (ctx) => {
    if (!up) return ctx.skip();
    const now = kstTodayIso();
    const year = "2099"; // 자료가 없는 해: 안 끝난 것만 남는다
    const { list, total } = await listPayments({ gyear: `${year}+` }, admin, 0, 5000);
    const every = (await listPayments({ gyear: "all" }, admin, 0, 100000)).list.filter((p) => paymentUnfinished(p, now));
    expect(total).toBe(every.length);
    expect(list.map((p) => p.num).sort((a, b) => a - b)).toEqual(every.map((p) => p.num).sort((a, b) => a - b));
  });
  it("프로젝트 「반려」·「행사 종료, 요청 전」 조건은 화면 판단과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const all = (await listProjects({ gyear: "all" } as never, admin, 0, 100000)).list;
    const idle = (p: (typeof all)[number]) => ["confirm_manager", "confirm_admin", "confirm_ceo"].every((k) => (p as never as Record<string, string>)[k] !== "Y");
    const R = (await listProjects({ gyear: "all", confirm: "R" } as never, admin, 0, 100000)).list.map((p) => p.pro_num).sort();
    expect(R).toEqual(all.filter((p) => projectReturned(p)).map((p) => p.pro_num).sort());
    const E = (await listProjects({ gyear: "all", confirm: "E" } as never, admin, 0, 100000)).list;
    expect(E.length).toBeGreaterThan(0);
    for (const p of E) expect(idle(p) && eventEndIso(p.project_date)! < kstTodayIso(), `${p.pro_num}`).toBe(true);
    expect(await countProjects({ gyear: "all", confirm: "E" } as never, admin)).toBe(E.length);
  });
});

describe("결재 흐름 (로컬 DB)", () => {
  it("오래된 것부터 보이고, 하나를 처리하면 다음 건이 나온다. 메뉴 건수도 같다", async (ctx) => {
    if (!up) return ctx.skip();
    await cleanPays(pro);
    const a = await pay(staff, "110,000"), b = await pay(staff, "120,000"), c = await pay(staff, "130,000");
    await exec("UPDATE app_approval_log SET created_at = '2026-01-02 09:00:00' WHERE target_num = ? AND target = 'payment'", [c]);
    const q = await listPayments({ awaitsMe: true, gyear: "all" }, lead, 0, 100, undefined, QUEUE_ORDER);
    expect(q.list.map((p) => p.num)).toEqual([c, a, b]);
    expect(q.sum).toBe(360000);
    expect(await awaitingCount(lead)).toBe(3);
    expect(await nextAwaiting(c, lead)).toEqual({ num: a, left: 2 });
    expect(await act(c, "leaderApprove", lead)).toBeTruthy();
    expect(await nextAwaiting(c, lead)).toEqual({ num: a, left: 2 });
    expect(await countPayments({ awaitsMe: true, gyear: "all" }, lead)).toBe(2);
  });
  it("결재 내용(지문 칸)은 승인하거나 지울 수 있는 줄만 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [mine] = (await listPayments({ awaitsMe: true, gyear: "all" }, lead, 0, 1)).list;
    expect(mine.body_lines).toBeTruthy();
    // 목록에서 만든 지문이 결재 때 다시 읽은 지문과 같아야 목록 승인이 받아들여진다
    expect(verOf(mine, PAYMENT_BODY)).toBe(verOf(await getPayment(mine.num), PAYMENT_BODY));
    const seen = (await listPayments({ gyear: "all", pro_num: String(pro) }, staff, 0, 10)).list;
    expect(seen.length).toBeGreaterThan(0);
    const can = seen.map((p) => paymentActions(staff, p).includes("delete"));
    expect(new Set(can)).toEqual(new Set([true, false]));
    expect(seen.map((p) => p.body_lines !== null)).toEqual(can);
  });
  it("요청 취소: 승인요청 전으로 돌아가고 지급예정일도 지워지며, 승인이 난 뒤엔 안 된다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff);
    expect(await putDue(n, "2031-01-10")).toMatchObject({ before: "", kept: false });
    expect(await act(n, "requestCancel", lead)).toBeNull();
    expect(await act(n, "requestCancel", staff)).toBeTruthy();
    const p = (await getPayment(n))!;
    expect([paymentStage(p), p.due_date]).toEqual(["notRequested", null]);
    expect(paymentActions(staff, p)).toEqual(["delete"]);
    const m = await pay(staff);
    await act(m, "leaderApprove", lead);
    expect(await act(m, "requestCancel", staff)).toBeNull();
  });
  it("반려 뒤 바뀐 것: 전·후를 보이고, 결재가 끝나면 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "200,000");
    expect(await changedSinceReject((await getPayment(n))!)).toBeNull();
    await act(n, "leaderReject", lead, "금액 확인");
    expect(await changedSinceReject((await getPayment(n))!)).toEqual([]);
    await exec("UPDATE QUOTATION_PAYMENT SET pay_money = '150,000', remark = '고침', PAY_STATUS = 'Y' WHERE num = ?", [n]);
    expect(await changedSinceReject((await getPayment(n))!)).toEqual([
      { label: "지급 금액", before: "200,000", after: "150,000" },
      { label: "세부사항", before: "처음", after: "고침" },
    ]);
    // 예전 인트라넷에서 결재가 바뀌었거나, 사본이 마지막 반려의 것이 아니면 견주지 않는다
    const last = (await one<{ id: number }>("SELECT MAX(id) id FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [n]))!.id;
    const addLog = (action: string, at: string) =>
      exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('payment', ?, ?, ?, '', '', '사유', ?)", [n, pro, action, at]);
    for (const [action, at] of [["oldIntranet", "2031-01-01 10:00:00"], ["leaderReject", "2031-01-01 10:00:00"]]) {
      await addLog(action, at);
      expect(await changedSinceReject((await getPayment(n))!), action).toBeNull();
      await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ? AND id > ?", [n, last]);
    }
    expect(await changedSinceReject((await getPayment(n))!)).toHaveLength(2);
    for (const [a, m] of [["leaderApprove", lead], ["adminApprove", admin], ["ceoApprove", ceo]] as const) expect(await act(n, a, m), a).toBeTruthy();
    expect(await changedSinceReject((await getPayment(n))!)).toBeNull();
  });
  it("대표가 올린 건은 관리팀이 확인하는 순간 대표 단계까지 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(ceo);
    expect(paymentStepNow((await getPayment(n))!)).toBe("admin");
    expect(finishesPayment("adminApprove", (await getPayment(n))!)).toBe(true);
    expect(await act(n, "adminApprove", admin)).toMatchObject({ ceoPassed: true });
    expect(await getPayment(n)).toMatchObject({ REQ_ADMIN: "Y", REQ_CEO: "Y" });
    // 직원 건은 관리팀 뒤에 대표가 남는다
    const s = await pay(staff);
    await act(s, "leaderApprove", lead);
    expect(await act(s, "adminApprove", admin)).toMatchObject({ ceoPassed: false });
    expect(paymentStepNow((await getPayment(s))!)).toBe("ceo");
  });
  it("대표 단계 자동 완료는 요청할 때 대표였던 건만: 뒤에 대표가 된 직원의 건, 기록 뒤에 다른 일이 있던 건은 대표 승인이 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(ceo);
    // 요청 뒤 예전 인트라넷에서 결재가 바뀌면 새 요청으로 본다
    await exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, created_at) VALUES ('payment', ?, ?, 'oldIntranet', '', '예전 인트라넷', '2026-12-28 10:00:00')", [n, pro]);
    expect(await act(n, "adminApprove", admin)).toMatchObject({ ceoPassed: false });
    const s = await pay(staff);
    await act(s, "leaderApprove", lead);
    await exec("UPDATE fone_member SET neo_team = '대표', neo_subteam = '대표', neo_manager = 'ceo' WHERE neo_id = ?", [staff.neo_id]);
    try {
      expect(await act(s, "adminApprove", admin)).toMatchObject({ ceoPassed: false });
    } finally {
      await exec("UPDATE fone_member SET neo_team = ?, neo_subteam = ?, neo_manager = ? WHERE neo_id = ?", [staff.neo_team, staff.neo_subteam, staff.neo_manager, staff.neo_id]);
    }
    expect((await getPayment(s))!.REQ_CEO).not.toBe("Y");
  });
  it("관리팀장이 올려 관리팀 단계까지 자동으로 통과한 건도 대표가 승인하기 전에는 요청을 취소한다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(admin);
    expect(await getPayment(n)).toMatchObject({ REQ_ADMIN: "Y", last_action: "adminAuto" });
    expect(await act(n, "requestCancel", admin)).toBeTruthy();
    // 사람이 승인한 관리팀 단계는 되돌리지 못한다
    expect(canCancelRequest(admin, flags({ pay_wirteid: admin.neo_id, REQ_MANAGER: "Y", REQ_MANAGER_ID: admin.neo_id, REQ_ADMIN: "Y", last_action: "adminApprove" }))).toBe(false);
  });
  it("지급예정일: 여러 건을 한 번에 저장하고, 기간으로 찾고, 바뀐 것은 전 날짜와 함께 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await pay(staff), b = await pay(staff), draft = await pay(staff, "100,000", false);
    const { savePayDues } = await actions();
    const send = async (m: Member, due: string, ...nums: number[]) =>
      call(savePayDues, m, { pick: nums.map(String), due_date: due, back: "/payments", ...Object.fromEntries(await Promise.all(nums.map(async (n) => [`_due_seen_${n}`, dueSeenOf((await getPayment(n))!)]))) });
    expect(await send(staff, "2031-03-10", a)).toMatch(/관리팀만/);
    expect(await send(admin, "2031-03-10", a, b, draft)).toMatch(/2건 저장했습니다.*저장하지/);
    expect((await listPayments({ gyear: "all", due_from: "2031-03-01", due_to: "2031-03-31" }, admin, 0, 50)).list.map((p) => p.num).sort()).toEqual([a, b].sort());
    // 거꾸로 적은 기간도 찾는다
    expect((await listPayments({ gyear: "all", due_from: "2031-03-31", due_to: "2031-03-01" }, admin, 0, 50)).total).toBe(2);
    expect((await dueChanges([(await getPayment(a))!])).size).toBe(0); // 처음 적은 것은 바뀐 것이 아니다
    await send(admin, "2031-03-20", a);
    expect((await dueChanges([(await getPayment(a))!])).get(a)).toMatchObject({ before: showDate("2031-03-10"), after: showDate("2031-03-20") });
    expect((await dueChanges([(await getPayment(a))!], addDaysIso(kstTodayIso(), 30))).size).toBe(0);
    await auditDue(admin, (await getPayment(b))!, "2031-03-10", "2031-04-01"); // 지금 날짜와 안 맞는 기록은 보이지 않는다
    expect((await dueChanges([(await getPayment(b))!])).size).toBe(0);
  });
  it("지급예정일: 화면을 연 뒤 다른 사람이 바꿨으면 한 건 저장·승인·여러 건 저장이 모두 덮지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { decidePayment, savePayDue, savePayDues } = await actions();
    const a = await pay(staff), b = await pay(staff);
    await act(a, "leaderApprove", lead);
    // 두 사람이 빈 화면을 열고, 앞사람이 먼저 저장했다
    const [seenA, seenB] = [dueSeenOf((await getPayment(a))!), dueSeenOf((await getPayment(b))!)];
    await putDue(a, "2031-05-10");
    const old = { num: String(a), back: "/payments", due_date: "2031-05-20", _due_seen: seenA, _due_shown: "" };
    expect(await call(savePayDue, admin, old)).toMatch(/error=.*그사이 지급예정일이 2031\.05\.10로 바뀌었습니다.*2031\.05\.20/);
    expect(await call(decidePayment, admin, { ...old, action: "adminApprove", _seen: await seenOf(a), _round: await roundOf(a) })).toMatch(/error=.*그사이 지급예정일이 2031\.05\.10로 바뀌었습니다/);
    expect(await getPayment(a)).toMatchObject({ due_date: "2031-05-10", REQ_ADMIN: "N" });
    // 여러 건: 바뀐 건만 건너뛰고 번호와 지금 날짜를 알린다
    const many = await call(savePayDues, admin, { pick: [String(a), String(b)], due_date: "2031-05-20", back: "/payments", [`_due_seen_${a}`]: seenA, [`_due_seen_${b}`]: seenB });
    expect(many).toMatch(new RegExp(`msg=지급예정일을 2031\\.05\\.20으로 1건 저장했습니다.*P\\.NO ${a}\\(지금 2031\\.05\\.10\\)`));
    expect([(await getPayment(a))!.due_date, (await getPayment(b))!.due_date]).toEqual(["2031-05-10", "2031-05-20"]);
    // 지금 날짜를 본 화면이면 저장된다. 같은 날짜로 바뀌어 있었으면 막지 않는다
    expect(await call(savePayDue, admin, { ...old, _due_seen: dueSeenOf((await getPayment(a))!) })).toMatch(/msg=지급예정일을 저장/);
    expect(await call(savePayDue, admin, old)).toMatch(/msg=지급예정일이 그대로/);
  });
  it("지급예정일: 요청이 취소되었다가 다시 올라오면, 둘 다 빈 날짜여도 옛 화면의 날짜는 들어가지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePayDue, savePayDues } = await actions();
    const a = await pay(staff), b = await pay(staff);
    const seen = dueSeenOf((await getPayment(a))!), seenB = dueSeenOf((await getPayment(b))!);
    await act(a, "requestCancel", staff);
    await applyRequestAgain(a);
    expect(dueSeenOf((await getPayment(a))!)).not.toBe(seen);
    expect(await call(savePayDue, admin, { num: String(a), back: "/payments", due_date: "2031-05-20", _due_seen: seen, _due_shown: "" })).toMatch(/error=.*취소되었다가 다시 올라왔습니다/);
    const many = await call(savePayDues, admin, { pick: [String(a), String(b)], due_date: "2031-05-20", back: "/payments", [`_due_seen_${a}`]: seen, [`_due_seen_${b}`]: seenB });
    expect(many).toMatch(new RegExp(`1건 저장했습니다.*취소되었다가 다시 올라옴: P\\.NO ${a}`));
    expect([(await getPayment(a))!.due_date ?? "", (await getPayment(b))!.due_date]).toEqual(["", "2031-05-20"]);
  });
  it("여러 건 저장: 하나도 저장하지 못하면 오류로 알리고, 삭제된 건도 적는다. 중간에 오류가 나면 하나도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePayDues } = await actions();
    const a = await pay(staff), b = await pay(staff), draft = await pay(staff, "100,000", false), gone = await pay(staff);
    await delPayment(gone, staff);
    const none = await call(savePayDues, admin, { pick: [String(draft), String(gone)], due_date: "2031-06-01", back: "/payments" });
    expect(none).toMatch(new RegExp(`error=.*승인요청 전이거나 반려됨: P\\.NO ${draft} .*삭제됨: P\\.NO ${gone}`));
    // b 의 지급예정일 줄을 다른 연결이 잡고 있어 b 저장이 실패한다: 앞서 적은 a 도 되돌려진다
    await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, '2031-01-01', 'x', '2026-12-28 00:00:00')", [b]);
    const hold = await pool().getConnection();
    try {
      await hold.beginTransaction();
      await hold.query("SELECT * FROM app_payment_due WHERE pay_num = ? FOR UPDATE", [b]);
      expect(await call(savePayDues, admin, { pick: [String(b), String(a)], due_date: "2031-06-01", back: "/payments", [`_due_seen_${a}`]: dueSeenOf((await getPayment(a))!), [`_due_seen_${b}`]: dueSeenOf((await getPayment(b))!) })).toMatch(/error=/);
    } finally {
      await hold.rollback();
      hold.release();
    }
    expect((await getPayment(a))!.due_date).toBeNull();
    expect(await dueLogs(a)).toEqual([]); // 기록도 함께 되돌려진다
  }, 40000);
  it("지급예정일 기록: 처음 날짜와 지금만 견주고, 반려로 지운 것도 기록하며 다시 적으면 한 번 바뀐 것으로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff);
    const moved = async () => (await dueChanges([(await getPayment(n))!])).get(n)?.before;
    const [d1, d2, d3] = ["2031-07-01", "2031-07-05", "2031-07-09"];
    await putDue(n, d1);
    await putDue(n, d2);
    await putDue(n, d3);
    expect(await moved()).toBe(showDate(d1)); // 바로 앞(d2)이 아니라 처음 날짜
    await putDue(n, d1);
    expect(await moved()).toBeUndefined(); // 되돌아왔다
    await act(n, "adminReject", admin, "확인");
    expect((await dueLogs(n)).at(-1)).toEqual([showDate(d1), ""]);
    expect(await moved()).toBeUndefined(); // 반려되면 보이지 않는다
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y' WHERE num = ?", [n]);
    await putDue(n, d3);
    expect(await moved()).toBe(showDate(d1));
    // 요청 취소도 지운 날짜를 기록한다
    await act(n, "requestCancel", staff);
    expect((await dueLogs(n)).at(-1)).toEqual([showDate(d3), ""]);
  });
  it("누른 결재를 할 수 없으면 지금 상태를 까닭으로 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const { decidePayment } = await actions();
    const press = async (m: Member, n: number, action: string) =>
      call(decidePayment, m, { num: String(n), action, back: `/payments/request?num=${n}`, _seen: await seenOf(n), reason_pick: REASON_ETC, reason: "확인" });
    const n = await pay(staff);
    await act(n, "requestCancel", staff);
    expect(await press(admin, n, "adminApprove")).toMatch(/error=등록자가 승인요청을 취소한/);
    const r = await pay(staff);
    await act(r, "adminReject", admin, "확인");
    expect(await press(admin, r, "adminApprove")).toMatch(/error=이미 반려된/);
    expect(await press(staff, r, "requestCancel")).toMatch(/error=이미 반려된/);
    const w = await pay(staff);
    expect(await press(ceo, w, "ceoApprove")).toMatch(/error=지금은 팀장·관리팀 승인을 기다리는/);
    await act(w, "leaderApprove", lead);
    expect(await press(staff, w, "requestCancel")).toMatch(/error=이미 승인되어/);
    await act(w, "adminApprove", admin);
    await act(w, "ceoApprove", ceo);
    expect(await press(admin, w, "adminReject")).toMatch(/error=이미 대표 승인까지 끝난/);
    expect(await press(ceo, w, "ceoApprove")).toMatch(/msg=이미 대표 승인까지 끝난/); // 두 번 누른 것은 오류가 아니라 안내
  });
  it("등록자가 팀을 옮긴 건도 결재한 팀장은 승인 뒤 보던 요청서 그대로 처리 결과를 본다", async (ctx) => {
    if (!up) return ctx.skip();
    const { decidePayment } = await actions();
    const n = await pay(staff);
    await exec("UPDATE fone_member SET neo_subteam = '__q다른팀' WHERE neo_id = ?", [staff.neo_id]);
    try {
      expect((await getPayment(n))!.leader_now).toBe(lead.neo_id); // 등록자가 팀을 옮겨 프로젝트 담당 팀 팀장이 결재한다
      await act(n, "adminApprove", admin);
      expect(await call(decidePayment, lead, { num: String(n), action: "leaderApprove", back: `/payments/request?num=${n}`, _seen: await seenOf(n), _round: await roundOf(n) })).toMatch(new RegExp(`^/payments/request\\?num=${n}&msg=팀장 승인`));
    } finally {
      await exec("UPDATE fone_member SET neo_subteam = ? WHERE neo_id = ?", [staff.neo_subteam, staff.neo_id]);
    }
    // 계속 볼 수 있으면 보던 요청서 그대로
    const s = await pay(staff);
    expect(await call(decidePayment, lead, { num: String(s), action: "leaderApprove", back: `/payments/request?num=${s}`, _seen: await seenOf(s), _round: await roundOf(s) })).toMatch(new RegExp(`^/payments/request\\?num=${s}&msg=팀장 승인`));
  });
  it("잠그는 사이 묶인 줄이 바뀌면 페이먼트를 잡은 채 다시 잠그지 않고, 새 트랜잭션으로 처음부터 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff);
    const [first] = (await getPayment(n))!.line_nums;
    const other = await insertLine(pro, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO } as never, staff.neo_id, pool());
    /** 프로젝트를 잡고 있는 동안 run 이 줄 목록을 먼저 읽고 기다리게 한 뒤, 줄을 바꾸고 놓는다 */
    const during = async <R,>(to: number, run: () => Promise<R>): Promise<R> => {
      let out!: Promise<R>;
      await tx(async (c) => {
        await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro], c);
        out = run();
        out.catch((e) => e);
        await new Promise((ok) => setTimeout(ok, 400));
        await setPaymentLines(n, [to], c);
      });
      return out;
    };
    await expect(during(other, () => tx((c) => lockPaymentWithLines(n, admin, c), undefined, PAYMENT_LOCK_TX))).rejects.toBeInstanceOf(LinesMoved);
    expect(await during(first, () => applyPaymentAction(n, "leaderReject", lead, "확인", ""))).toMatchObject({ line_nums: [first] });
  });
  it("이미 있는 페이먼트 안내에 올린 사람과 번호가 나온다. 계정이 없어졌으면 페이먼트에 적힌 이름으로", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff), p = (await getPayment(n))!;
    expect(await madeBy(p)).toBe(`큐직원 님이 올린 P.NO ${n}`);
    expect(await madeBy({ ...p, pay_wirteid: "__q없음" })).toBe(`큐직원 님이 올린 P.NO ${n}`);
    expect(await madeBy({ ...p, pay_wirteid: null, paywrite_name: null })).toBe(`P.NO ${n}`);
    // 여러 줄을 묶어 저장하는 순간 하나가 이미 올라가 있던 때
    const free = await insertLine(pro, { ...cat, price: 1, qty: 1, days: 1, execute: 1, company: CO } as never, staff.neo_id, pool());
    await expect(savePayment({
      existing: undefined, proNum: pro, lineNums: [free, ...p.line_nums], writer: lead, leaderId: lead.neo_id, actor: lead, payeeCompany: CO,
      input: { pay_money: "1", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "x" },
    })).rejects.toThrow(`이미 페이먼트가 있습니다(큐직원 님이 올린 P.NO ${n})`);
  });
  it("삭제: 화면을 연 뒤 내용이 바뀌었으면 지우지 않고, 목록이 보낸 지문으로는 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const { removePayment } = await actions();
    const n = await pay(staff), seen = await seenOf(n), old = verOf(await getPayment(n), PAYMENT_DELETE_VER);
    await exec("UPDATE QUOTATION_PAYMENT SET remark = '그사이 고침' WHERE num = ?", [n]);
    expect(await call(removePayment, staff, { num: String(n), back: "/payments", _ver: old })).toContain(`error=${STALE_DELETE}`);
    expect(await call(removePayment, staff, { num: String(n), back: "/payments" })).toContain(`error=${STALE_DELETE}`);
    await expect(act(n, "leaderApprove", lead).then(() => applyPaymentAction(n, "adminApprove", admin, "", seen))).rejects.toThrow(/페이먼트나 묶인 항목의 내용이 바뀌었습니다/);
    const row = (await listPayments({ gyear: "all", pro_num: String(pro), search: String(n) }, admin, 0, 10)).list[0];
    expect(await call(removePayment, admin, { num: String(n), back: "/payments", _ver: verOf(row, PAYMENT_DELETE_VER) })).toMatch(/msg=페이먼트를 삭제/);
    expect(await getPayment(n)).toBeUndefined();
    expect(await rows("SELECT id FROM app_audit_log WHERE kind = 'payment' AND action = '삭제' AND target_num = ?", [n])).toHaveLength(1);
    await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [n]);
  });
  it("거둬졌다가 다시 올라온 요청에는 옛 화면의 승인·반려·요청 취소가 들어가지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { decidePayment } = await actions();
    const n = await pay(staff);
    const old = (await getPayment(n))!;
    expect(old.round).toBeGreaterThan(0);
    expect((await listPayments({ gyear: "all", search: String(n) }, admin, 0, 1)).list[0].round).toBe(old.round);
    const again = async () => applyRequestAgain(n);
    await act(n, "requestCancel", staff);
    await again();
    const press = async (m: Member, action: string, round: string) =>
      call(decidePayment, m, { num: String(n), action, back: "/payments", _seen: await seenOf(n), _round: round, reason_pick: REASON_ETC, reason: "확인" });
    for (const [m, a] of [[lead, "leaderApprove"], [admin, "adminApprove"], [admin, "adminReject"], [staff, "requestCancel"]] as const)
      for (const r of [String(old.round), ""]) expect(await press(m, a, r), a).toMatch(/error=그사이 요청이 취소되었다가 다시 올라왔습니다/);
    const now = (await getPayment(n))!;
    expect([now.round > old.round, now.REQ_MANAGER, now.REQ_ADMIN, now.PAY_STATUS]).toEqual([true, "N", "N", "Y"]);
    expect(await press(admin, "adminApprove", String(now.round))).toMatch(/msg=관리팀 승인/);
    // 승인은 차례를 바꾸지 않는다: 다른 단계의 화면은 그대로 쓸 수 있다
    expect(await press(lead, "leaderApprove", String(now.round))).toMatch(/msg=팀장 승인/);
    // 대표 승인까지 끝난 뒤의 승인 취소(반려)도 같다. 날짜가 비어 있으면 까닭을 알리고, 관리팀이 날짜를 적으면 된다
    expect(await press(ceo, "ceoApprove", String(now.round))).toMatch(/msg=대표 승인/);
    expect(await press(ceo, "ceoReset", String(now.round))).toMatch(/error=지급예정일이 비어 있어 반려할 수 없습니다\. 관리팀이 지급예정일을 먼저/);
    expect(await putDue(n, "2031-02-01")).toMatchObject({ before: "", kept: false });
    expect(await press(ceo, "ceoReset", String(old.round))).toMatch(/error=그사이 요청이/);
    expect(await press(ceo, "ceoReset", String(now.round))).toMatch(/msg=반려했습니다/);
  });
  it("승인요청할 때의 팀장은 잠근 뒤에 읽고, 저장하는 사람의 자격은 끝날 때까지 못 바꾼다: 저장을 기다리는 사이 팀장이 바뀌면 옛 팀장의 건이 저절로 통과하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await actions();
    const l = await insertLine(pro, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO } as never, lead.neo_id, pool());
    const conn = await pool().getConnection();
    // 화면처럼 직원 번호로 고친다(아이디로 고르면 색인이 없어 남의 줄까지 기다린다)
    const noOf = async (id: string) => (await one<{ neo_no: number }>("SELECT neo_no FROM fone_member WHERE neo_id = ?", [id]))!.neo_no;
    const nos = { [lead.neo_id]: await noOf(lead.neo_id), [staff.neo_id]: await noOf(staff.neo_id) };
    const setRole = (id: string, role: string) => exec("UPDATE fone_member SET neo_manager = ? WHERE neo_no = ?", [role, nos[id]]);
    try {
      await conn.beginTransaction();
      await conn.query("SELECT 1 FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro]);
      const going = call(savePaymentAction, lead, {
        pro_num: String(pro), line: String(l), pay_money: "100,000", supply: "100,000", tax_amount: "0", tax: TAX_NONE, pay_remark: "시험", bank: "KB국민은행", account_no: "111-22-444", holder: "큐업체",
        _line_sum: "100000", _payee_company: CO, _payee_seen: payeesVer((await payeesOf(CO)).payees), intent: "request", _once: newOnceToken(),
      });
      await new Promise((r) => setTimeout(r, 700)); // 저장이 프로젝트 잠금을 기다리는 동안
      await setRole(staff.neo_id, T); // 결재가 가는 팀장(번호가 빠른 사람)이 바뀐다
      let taken = false;
      const take = setRole(lead.neo_id, "").then(() => { taken = true; });
      await new Promise((r) => setTimeout(r, 300));
      expect(taken).toBe(false); // 저장하는 사람의 줄은 저장이 끝날 때까지 잡혀 있다
      await conn.commit();
      const url = await going;
      await take;
      expect(url).toMatch(/msg=저장하고 승인요청했습니다/);
      expect(decodeURIComponent(url)).toContain(`&own=${ownBound(await getLines(pro, [l]))}`); // 올린 항목이라고 알린다: 체크해 둔 원래 화면이 「없어졌다」고 하지 않는다
      expect(await getPayment(Number(/num=(\d+)/.exec(url)![1]))).toMatchObject({ PAY_STATUS: "Y", REQ_MANAGER: "N", leader_now: staff.neo_id });
    } finally {
      await conn.rollback();
      conn.release();
      await setRole(lead.neo_id, T);
      await setRole(staff.neo_id, "");
    }
  });
  it("세금 식 바꾸기와 페이먼트 저장은 서로 기다린다: 다시 저장한 건에 옛 구분의 금액이 붙지 않고, 옛 식으로 확인한 저장은 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "100,000", false);
    const p = (await getPayment(n))!;
    const rules = await tx((c) => lockTaxRules(c, "SHARE"), undefined, { readCommitted: true });
    const save = (taxRules: typeof rules) => savePayment({
      existing: p, proNum: pro, lineNums: p.line_nums, writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: CO, ver: verOf(p, PAYMENT_VER), taxRules,
      input: { pay_money: "100,000", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "다시" }, alsoSave: (id, c) => dropFrozenCalc(id, c).then(() => undefined),
    });
    const conn = await pool().getConnection();
    let done = false;
    try {
      await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.beginTransaction();
      await freezePayCalcs(rules, conn);
      // 읽은 페이먼트는 설정 저장이 끝날 때까지 잠겨 있다
      await expect(tx((c) => one("SELECT num FROM QUOTATION_PAYMENT WHERE num = ? FOR UPDATE NOWAIT", [n], c))).rejects.toThrow(/NOWAIT/);
      const going = save(rules).then(() => (done = true));
      await new Promise((r) => setTimeout(r, 500));
      expect(done).toBe(false);
      await conn.rollback();
      await going;
    } finally {
      await conn.rollback();
      conn.release();
    }
    const other = [{ id: 1, name: TAX_NONE, mode: "add", formula: "실행가*0.5" }] as never;
    await expect(save(other)).rejects.toThrow(/세금 구분의 계산이 바뀌었습니다/);
  });
  it("지급예정일 기간: 읽을 수 없는 날짜면 모두 보이는 대신 아무것도 찾지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const f of [{ due_from: "2026-02-31" }, { due_to: "내일" }, { due_from: "2026-01-01", due_to: "2026-13-01" }])
      expect((await listPayments({ gyear: "all", ...f }, admin, 0, 1)).total).toBe(0);
  });
  it("변경 기록: 저장된 칸만 이름표와 함께 남고, 「저장하고 승인요청」은 결재 상태를 두 번 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "100,000", false);
    const p = (await getPayment(n))!;
    await savePayment({
      existing: p, proNum: pro, lineNums: p.line_nums, writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: CO, ver: verOf(p, PAYMENT_VER), request: () => requestTransition(staff, lead.neo_id),
      input: { pay_money: "100,000", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "고침" },
    });
    await delPayment(n, staff);
    const log = await rows<{ action: string; detail: string | null; title: string }>("SELECT action, detail, title FROM app_audit_log WHERE kind = 'payment' AND target_num = ? ORDER BY id", [n]);
    expect(log.map((x) => x.action)).toEqual(["추가", "수정", "승인요청", "삭제"]);
    expect(parseDetail(log[1].detail).changes).toEqual({ remark: ["처음", "고침"] });
    expect(log[0].title).toMatch(new RegExp(`^P\\.NO ${n} · ${CO} · .*__큐행사$`));
    // 값이 있든 없든 적을 수 있는 칸 모두에 이름표가 있고, 저장된 칸은 빠지지 않는다
    const keys = Object.keys(payRecord(p));
    // app_date(등록일)는 변경 기록이 늘 빼는 칸이다(audit.NOISE)
    expect(keys.filter((k) => k !== "app_date").filter((k) => fieldLabel("payment", k) === k)).toEqual([]);
    const cols = (await rows<{ c: string }>("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'QUOTATION_PAYMENT'")).map((x) => x.c);
    expect(keys.sort()).toEqual([...cols, "pay_supply", "pay_tax_amount", "pay_date_reason", "pay_due"].sort());
    await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [n]);
  });
  it("변경 기록: 45자를 넘는 계좌의 뒤쪽(예금주)만 고쳐도 남고, 계좌번호는 끝 4자리만 보인다. 삭제 기록도 잘리지 않은 계좌를 적는다(점검 16)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "100,000", false), long = "아주긴이름의주식회사한국행사기획제작연출운영지원센터";
    const acc = { bank: "KB국민은행", account: "123456-78-901234", holder: `${long}서울` };
    const joined = (x: typeof acc) => `${x.bank} ${x.account} ${x.holder}`;
    await exec("UPDATE QUOTATION_PAYMENT SET pay_account = ? WHERE num = ?", [joined(acc).slice(0, 45), n]);
    await savePaymentAccount(n, acc);
    const p = (await getPayment(n))!, to = { ...acc, holder: `${long}부산` };
    expect(joined(to).slice(0, 45)).toBe(p.pay_account); // 옛 칸만 보면 바뀐 것이 없다
    await savePayment({
      existing: p, proNum: pro, lineNums: p.line_nums, writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: CO, ver: verOf(p, PAYMENT_VER), alsoSave: (id, c) => savePaymentAccount(id, to, c),
      input: { pay_money: p.pay_money!, tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: p.pay_account!, remark: p.remark! },
    });
    await delPayment(n, staff);
    const log = await rows<{ action: string; detail: string }>("SELECT action, detail FROM app_audit_log WHERE kind = 'payment' AND target_num = ? ORDER BY id", [n]);
    const masked = (x: typeof acc) => `KB국민은행 ******-**-**1234 ${x.holder}`;
    expect(parseDetail(log.find((x) => x.action === "수정")!.detail).changes).toEqual({ pay_account: [masked(acc), masked(to)] });
    expect(parseDetail(log.find((x) => x.action === "삭제")!.detail).values!.pay_account).toBe(masked(to));
    expect(JSON.stringify(log)).not.toContain("123456");
    await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [n]);
  });
  it("마지막 저장: 반려·승인에 딸려 바뀐 지급예정일은 세지 않고, 날짜만 따로 저장한 것은 센다(점검 23)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff), who = async () => (await lastEdit("payment", n))!.who;
    await act(n, "leaderApprove", lead);
    const p = (await getPayment(n))!;
    await applyPaymentAction(n, "adminApprove", admin, "", verOf(p, PAYMENT_BODY), { iso: "2031-07-01", seen: dueSeenOf(p), shown: "" });
    expect((await getPayment(n))!.due_date).toBe("2031-07-01");
    expect(await who()).toBe("큐직원");
    await act(n, "ceoReset", ceo, "확인");
    expect((await getPayment(n))!.due_date).toBeNull();
    expect(await who()).toBe("큐직원");
    await applyRequestAgain(n);
    await saveDueChecked(n, { iso: "2031-07-02", seen: dueSeenOf((await getPayment(n))!), shown: "" }, admin);
    expect(await who()).toBe("큐관리");
    // 되살리기로 사라진 저장은 「바뀐 지급예정일」로도 보이지 않는다(점검 24)
    await saveDueChecked(n, { iso: "2031-07-09", seen: dueSeenOf((await getPayment(n))!), shown: "" }, admin);
    const now = (await getPayment(n))!;
    expect((await dueChanges([now])).size).toBe(1);
    await exec("UPDATE app_audit_log SET title = CONCAT(?, title) WHERE kind = 'payment' AND target_num = ?", [RESTORE_LOST_MARK, n]);
    expect((await dueChanges([now])).size).toBe(0);
  });
  it("처음 화면: 승인이 끝났는데 지급예정일도 결재 기록도 없는 건은 등록일로 60일 동안 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "100,000", false);
    const shown = async (days: number, more = "") => {
      await exec(`UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER='Y', REQ_ADMIN='Y', REQ_CEO='Y', app_date = ?${more} WHERE num = ?`, [`${addDaysIso(kstTodayIso(), -days)} 09:00:00`, n]);
      const sql = (await listPayments({ gyear: "2099+", search: "" }, admin, 0, 100000)).list.some((p) => p.num === n);
      const js = paymentUnfinished((await listPayments({ gyear: "all", search: String(n) }, admin, 0, 1)).list[0]);
      expect(js).toBe(sql);
      return sql;
    };
    const log = (action: string, at: string) =>
      exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, created_at) VALUES ('payment', ?, ?, ?, 'x', 'x', ?)", [n, pro, action, at]);
    expect(await shown(10)).toBe(true);
    expect(await shown(61)).toBe(false);
    // 예전 인트라넷에서 승인한 기록이 있으면 등록일이 아니라 그 기록으로 60일을 센다
    await log("oldIntranet", "2026-01-05 10:00:00");
    expect(await shown(10)).toBe(false);
    // 새 인트라넷에서 승인한 건은 오래되어도 지급예정일을 적을 때까지 보인다
    await log("ceoApprove", "2026-01-06 10:00:00");
    expect(await shown(400)).toBe(true);
    // 지급예정일이 있으면 그것으로만 본다
    await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, ?, 'x', '2026-12-28 00:00:00')", [n, kstTodayIso()]);
    expect(await shown(100)).toBe(true);
    await exec("UPDATE app_payment_due SET due_date = ? WHERE pay_num = ?", [addDaysIso(kstTodayIso(), -1), n]);
    expect(await shown(10)).toBe(false);
    await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [n]);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [n]); // 등록일을 옛날로 바꾼 건: 다른 시험이 「전부터 거래」로 보지 않게
  });
  it("같은 업체·금액: 볼 수 없는 건은 번호 대신 수만", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await pay(staff, "777,000"), b = await pay(staff, "777000"), l = await pay(lead, "777,000");
    const of = async (m: Member) => sameMoneyOf(m, (await getPayment(a))!);
    expect((await of(admin)).list.map((x) => x.num).sort()).toEqual([b, l].sort());
    const s = await of(staff);
    expect([s.list.map((x) => x.num), s.hidden]).toEqual([[b], 1]);
    expect((await sameMoneyOf(admin, (await getPayment(await pay(staff, "778,000")))!)).list).toEqual([]);
    // 내가 올린 건은 프로젝트를 볼 수 없게 된 뒤에도 보인다(불편-29). 남의 건은 수로만
    const target = (await getPayment(a))!;
    await exec("UPDATE fone_project SET subteam = '__q다른팀' WHERE pro_num = ?", [pro]);
    try {
      const h = await sameMoneyOf(staff, target);
      expect([h.list.map((x) => x.num), h.hidden]).toEqual([[b], 1]);
    } finally {
      await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [T, pro]);
    }
  });
  it("업체 계좌를 바꾼 사람과 날을 30일 동안 보인다. 계좌번호는 가려진 채로", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await accountEdited(CO)).toBeNull();
    await audit(staff, { kind: "partner", action: "수정", num: partner, title: CO, before: { account: "111-22-444" }, after: { account: "999-88-7777" } } as never);
    const e = await accountEdited(CO);
    expect(e?.who).toBe("큐직원");
    expect(e?.after).toMatch(/7777$/);
    expect(e?.after).not.toContain("999");
    expect(await accountEdited(CO, addDaysIso(kstTodayIso(), 40))).toBeNull();
    // DB 되살리기로 사라진 변경은 지금 계좌에 없으므로 알리지 않는다(점검 24)
    const mark = (sql: string, ...v: unknown[]) => exec(`UPDATE app_audit_log SET title = ${sql} WHERE kind = 'partner' AND target_num = ?`, [...v, partner]);
    await mark("CONCAT(?, title)", RESTORE_LOST_MARK);
    expect(await accountEdited(CO)).toBeNull();
    await mark("?", CO);
    expect((await accountEdited(CO))?.who).toBe("큐직원");
    // 다른 업체의 이름을 이 업체명으로 바꾸거나 지우고 새로 등록한 것도 보인다. 처음 거래하는 업체의 등록은 보이지 않는다
    await exec("UPDATE QUOTATION_PAYMENT SET app_date = '2099-01-01' WHERE com_name = ?", [CO]); // 앞 시험들의 건: 기록보다 먼저 만든 거래가 없는 것으로
    await audit(staff, { kind: "partner", action: "수정", num: partner, title: CO, before: { company: "__q옛업체" }, after: { company: CO } } as never);
    expect(await accountEdited(CO)).toMatchObject({ kind: "account" });
    await pay(staff, "333,000");
    await exec("UPDATE QUOTATION_PAYMENT SET app_date = '2026-01-05' WHERE com_name = ? AND pay_money = '333,000'", [CO]);
    expect(await accountEdited(CO)).toMatchObject({ kind: "renamed", before: "__q옛업체" });
    await audit(staff, { kind: "partner", action: "추가", num: partner, title: CO, after: { company: CO } } as never);
    expect(await accountEdited(CO)).toMatchObject({ kind: "added" });
  });
  it("프로젝트 반려는 잠근 뒤 지금 담당 팀의 팀장인지 다시 본다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET subteam = '__q다른팀', confirm_manager = 'Y' WHERE pro_num = ?", [pro]);
    try {
      await expect(rejectProject(pro, "leaderReject", lead, "견적 확인")).rejects.toThrow(/담당 팀이나 공통 여부가 바뀌어/);
    } finally {
      await exec("UPDATE fone_project SET subteam = ?, confirm_manager = 'N' WHERE pro_num = ?", [T, pro]);
    }
  });
  it("화면을 연 뒤 담당 팀이 바뀌면 새 페이먼트와 결재를 막고, 본인이 올린 페이먼트는 본인이 고치고 요청·요청 취소·삭제한다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "555,000"), draft = await pay(staff, "556,000", false);
    await exec("UPDATE fone_project SET subteam = '__q다른팀' WHERE pro_num = ?", [pro]);
    try {
      const gone = /담당 팀이나 공통 여부가 바뀌어/;
      await expect(pay(staff, "557,000")).rejects.toThrow(gone);
      await expect(act(n, "leaderApprove", lead)).rejects.toThrow(gone);
      await expect(delPayment(draft, lead)).rejects.toThrow(gone); // 등록자가 아니면 막는다
      expect(await getPayment(draft)).toBeTruthy();
      // 본인 것은 열리는 만큼 다룰 수도 있다 (guards.projectOfPayment 와 같은 판단, repo/payments.canHandlePayment)
      expect(await act(n, "requestCancel", staff)).toBeTruthy();
      await applyRequestAgain(n);
      expect(await getPayment(n)).toMatchObject({ PAY_STATUS: "Y", REQ_MANAGER: "N" });
      await delPayment(draft, staff);
      expect(await getPayment(draft)).toBeUndefined();
      expect(await act(n, "adminApprove", admin)).toBeTruthy(); // 관리팀은 팀과 상관없이 볼 수 있다
    } finally {
      await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [T, pro]);
    }
  });
  it("팀을 옮긴 직원도 본인이 올린 페이먼트를 고치고 요청·요청 취소·삭제한다. 새 페이먼트는 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "558,000"), movedStaff = { ...staff, neo_subteam: "__q다른팀" };
    const no = (await one<{ n: number }>("SELECT neo_no n FROM fone_member WHERE neo_id = ?", [staff.neo_id]))!.n;
    await exec("UPDATE fone_member SET neo_subteam = '__q다른팀' WHERE neo_no = ?", [no]);
    try {
      expect(await act(n, "requestCancel", movedStaff)).toBeTruthy();
      await applyRequestAgain(n, movedStaff);
      expect((await getPayment(n))!.PAY_STATUS).toBe("Y");
      await act(n, "requestCancel", movedStaff);
      await delPayment(n, movedStaff);
      expect(await getPayment(n)).toBeUndefined();
      await expect(pay(movedStaff, "559,000")).rejects.toThrow(/담당 팀이나 공통 여부가 바뀌어/);
    } finally {
      await exec("UPDATE fone_member SET neo_subteam = ? WHERE neo_no = ?", [T, no]);
    }
  });
  it("프로젝트 반려: 승인 칸이 모두 풀리고 사유가 목록에 남으며, 차례가 바뀌었으면 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await rejectProject(pro, "leaderReject", lead, "견적 확인")).toBe(false); // 요청 전
    await exec("UPDATE fone_project SET confirm_manager='Y', confirm_kuckjang='Y' WHERE pro_num = ?", [pro]);
    expect(await rejectProject(pro, "leaderReject", lead, "늦음")).toBe(false); // 팀장은 이미 승인함
    expect(await rejectProject(pro, "adminReject", admin, "정산 자료 없음")).toBe(true);
    const p = (await listProjects({ gyear: "all", confirm: "R" } as never, staff, 0, 1000)).list.find((x) => x.pro_num === pro)!;
    expect(p).toMatchObject({ confirm_manager: "N", confirm_admin: "N", last_action: "adminReject", last_reason: "정산 자료 없음", last_actor: "큐관리" });
  });
  /** 관리팀이 직원 줄을 바꾸는 중(아직 확정 전)에 저장을 누른다: 그 줄을 기다렸다가 바뀐 자격으로 봐야 한다. 직원 줄은 화면처럼 번호로 고친다 */
  const noOf = async (m: Member) => (await one<{ n: number }>("SELECT neo_no n FROM fone_member WHERE neo_id = ?", [m.neo_id]))!.n;
  const setMember = async (m: Member, to: Partial<Member>, c?: Parameters<Parameters<typeof tx>[0]>[0]) => {
    const v = { ...m, ...to };
    return exec("UPDATE fone_member SET neo_team = ?, neo_subteam = ?, neo_manager = ?, neo_auth = ? WHERE neo_no = ?", [v.neo_team, v.neo_subteam, v.neo_manager, v.neo_auth, await noOf(m)], c);
  };
  const whileChanging = async (m: Member, to: Partial<Member>, start: (me: Member) => Promise<unknown>): Promise<unknown> => {
    const me = { ...m, neo_no: await noOf(m) }; // 화면을 열 때 읽은 자격
    let out!: Promise<unknown>, settled = false;
    try {
      await tx(async (c) => {
        await setMember(m, to, c);
        out = start(me).then((r) => ({ saved: r }), (e: Error) => e.message).finally(() => (settled = true));
        await new Promise((ok) => setTimeout(ok, 300));
        expect(settled).toBe(false); // 옛 자격으로 먼저 저장하지 않고 기다린다
      });
      return await out;
    } finally {
      await out; // 막힌 까닭은 위에서 글로 바꿔 돌려주므로 던지지 않는다
      await setMember(m, {});
    }
  };
  it("잠금을 기다리는 사이 역할이 바뀌거나 로그인이 막힌 사람의 결재·지급예정일·삭제는 들어가지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const demoted = { neo_team: "기획실", neo_subteam: T, neo_manager: "" }, blocked = { neo_auth: 0 }, moved = { neo_subteam: "__q다른팀", neo_manager: "" };
    const n = await pay(staff, "777,000");
    const due = async (me: Member) => saveDueChecked(n, { iso: "2031-05-05", seen: dueSeenOf((await getPayment(n))!), shown: "" }, me);
    const dues = async (me: Member) => saveDuesChecked([{ num: n, seen: dueSeenOf((await getPayment(n))!) }], "2031-05-05", me);
    const cases: [string, Member, Partial<Member>, (me: Member) => Promise<unknown>][] = [
      ["관리팀 승인", admin, demoted, (me) => act(n, "adminApprove", me)],
      ["관리팀 반려", admin, demoted, (me) => act(n, "adminReject", me, "확인")],
      ["지급예정일 한 건", admin, demoted, due],
      ["지급예정일 여러 건", admin, demoted, dues],
      ["삭제", admin, demoted, (me) => delPayment(n, me)],
      // 등록자의 요청 취소·승인요청, 팀장의 승인
      ["요청 취소", staff, moved, (me) => act(n, "requestCancel", me)],
      ["승인요청", staff, moved, (me) => pay(me, "778,000")],
      ["팀장 승인", lead, moved, (me) => act(n, "leaderApprove", me)],
    ];
    for (const [what, m, to, go] of cases) for (const x of [to, blocked]) expect(await whileChanging(m, x, go), what).toBe(ACTOR_CHANGED);
    expect(await getPayment(n)).toMatchObject({ PAY_STATUS: "Y", REQ_MANAGER: "N", REQ_ADMIN: "N", due_date: null });
    // 대표 승인
    await act(n, "leaderApprove", lead);
    await act(n, "adminApprove", admin);
    expect(await whileChanging(ceo, { neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" }, (me) => act(n, "ceoApprove", me))).toBe(ACTOR_CHANGED);
    expect((await getPayment(n))!.REQ_CEO).toBe("N");
  }, 40000);
  it("프로젝트 승인·반려도 잠근 뒤의 역할로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET confirm_manager='Y', confirm_kuckjang='Y', confirm_admin='N', confirm_ceo='N' WHERE pro_num = ?", [pro]);
    const seen = (await projectSeen([(await getProject(pro))!])).get(pro)!;
    try {
      const out = { neo_team: "기획실", neo_subteam: T, neo_manager: "" };
      expect(await whileChanging(admin, out, (me) => setProjectFlag(pro, "admin", me, seen))).toBe(ACTOR_CHANGED);
      expect(await whileChanging(admin, out, (me) => rejectProject(pro, "adminReject", me, "확인"))).toBe(ACTOR_CHANGED);
      await expect(rejectProject(pro, "adminReject", { ...admin, neo_no: 2147483647 }, "확인")).rejects.toThrow(ACTOR_GONE);
      expect(await getProject(pro)).toMatchObject({ confirm_manager: "Y", confirm_admin: "N" });
    } finally {
      await exec("UPDATE fone_project SET confirm_manager='N', confirm_kuckjang='N' WHERE pro_num = ?", [pro]);
    }
  });
  it("목록·건수·합계는 같은 시점의 것이다: 읽는 사이 처리된 건이 있어도 어긋나지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await cleanPays(pro);
    const a = await pay(staff, "100,000");
    await pay(staff, "200,000");
    // 목록을 읽은 바로 뒤, 건수를 읽기 전에 다른 연결이 한 건을 지운다
    const conn = await pool().getConnection();
    const proto = Object.getPrototypeOf(conn) as typeof conn;
    const real = proto.query;
    let hit = false;
    const spy = vi.spyOn(proto, "query").mockImplementation(async function (this: unknown, ...args: unknown[]) {
      const sql = (args[0] as { sql?: string }).sql ?? "";
      if (!hit && sql.includes("COUNT(*) n, COALESCE(SUM(")) {
        hit = true;
        await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'N' WHERE num = ?", [a], conn); // 묶음으로 부르면 읽고 있는 그 연결(db.snapshot)로 간다
      }
      return (real as (...x: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      const r = await listPayments({ confirm: "O", pro_num: String(pro) }, admin, 0, 10);
      expect(hit).toBe(true);
      expect([r.list.length, r.total, r.sum]).toEqual([2, 2, 300000]);
    } finally {
      spy.mockRestore();
      conn.release();
    }
    expect((await listPayments({ confirm: "O", pro_num: String(pro) }, admin, 0, 10)).total).toBe(1);
  });
  it("프로젝트가 없는 페이먼트는 열 수 없으므로 목록·건수·다음 건 어디에도 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await countPayments({ awaitsMe: true, gyear: "all" }, admin);
    const none = Number((await one<{ n: number }>("SELECT MAX(pro_num) + 100000 n FROM fone_project"))!.n);
    const { insertId: n } = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, com_name, pay_money, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO, app_date) VALUES (?, ?, ?, '1,000', 'Y', 'Y', 'N', 'N', '2020-01-01 00:00:00')", [none, staff.neo_id, CO]);
    try {
      expect(await countPayments({ awaitsMe: true, gyear: "all" }, admin)).toBe(before);
      expect(await listPayments({ search: String(n) }, admin, 0, 10)).toMatchObject({ list: [], total: 0, sum: 0 });
      expect((await nextAwaiting(0, admin))?.num).not.toBe(n);
    } finally {
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [n]);
    }
  });
  it("승인요청 기록이 없는 옛 건은 등록일을 요청한 날로 내보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "300,000");
    const row = async () => (await listPayments({ search: String(n) }, admin, 0, 1)).list[0];
    expect(requestedAt(await row())).toMatch(/^\d{4}-/);
    await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [n]);
    expect(requestedAt(await row())).toBeNull();
    expect(turnText(await row(), new Map([[lead.neo_id, lead.neo_name]]))).toBe("큐팀장 팀장 차례");
  });
  it("변경 기록: 대표 본인 승인요청은 한 번만, 1000자 반려 사유는 끝까지 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const logs = (n: number, action: string) => rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'payment' AND target_num = ? AND action = ?", [n, action]);
    const c = await pay(ceo, "400,000");
    expect(await getPayment(c)).toMatchObject({ last_action: "ceoOwn" });
    expect(await logs(c, "승인요청")).toHaveLength(1);
    const reason = "가".repeat(999) + "끝";
    const n = await pay(staff, "500,000");
    expect(await act(n, "leaderReject", lead, reason)).toBeTruthy();
    const [x] = await logs(n, "반려");
    expect(parseDetail(x.detail).note).toContain(reason);
  });
});
