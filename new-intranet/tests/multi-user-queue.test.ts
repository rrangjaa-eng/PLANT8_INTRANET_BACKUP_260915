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

import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { exec, pool, rows } from "@/lib/db";
import { addDaysIso, eventEndIso, kstTodayIso, showDate } from "@/lib/dates";
import { eventEndSql } from "@/lib/sort";
import type { Member } from "@/lib/roles";
import {
  canCancelRequest, isProjectReject, paymentActions, paymentStage, paymentStepNow, payoutPassed, projectActions, projectReturned, requestTransition, type PaymentAction, type PaymentFlags,
} from "@/lib/rules";
import { applyPaymentAction, deletePayment, countPayments, getPayment, listPayments, nextAwaiting, PAYMENT_BODY, paymentUnfinished, QUEUE_ORDER, saveDueChecked, savePayment } from "@/lib/repo/payments";
import { accountEdited, auditDue, dueChanges, sameMoneyOf } from "@/lib/repo/paymentSigns";
import { changedSinceReject } from "@/lib/repo/paymentReject";
import { awaitingCount } from "@/lib/repo/awaiting";
import { countProjects, deleteProject, insertProject, listProjects, rejectProject } from "@/lib/repo/projects";
import { insertLine } from "@/lib/repo/lines";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { audit } from "@/lib/audit";
import { verOf } from "@/lib/ver";

const T = "__q결재팀", P = "__q_", CO = "__q업체";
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
    expect(paymentActions(ceo, flags({ ...done, due_date: null }), today)).toEqual(["ceoReset"]);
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
const dropMembers = () => exec("DELETE FROM fone_member WHERE neo_id LIKE '\\_\\_q\\_%'");
const cleanPays = async (pro: number) => {
  const nums = (await rows<{ num: number }>("SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?", [pro])).map((x) => x.num);
  for (const n of nums) {
    for (const t of ["app_payment_due", "app_payment_reject", "app_payment_line"]) await exec(`DELETE FROM ${t} WHERE pay_num = ?`, [n]);
    await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [n]);
  }
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE pro_num = ?", [pro]);
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
  await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [pro]);
};
const dropPartner = async () => {
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
  await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await dropMembers();
  // 앞서 중간에 멈춘 시험이 남긴 프로젝트
  const left = "SELECT pro_num FROM fone_project WHERE project_name = '__큐행사' UNION SELECT pro_num FROM QUOTATION_PAYMENT WHERE pay_wirteid LIKE '\\_\\_q\\_%'";
  for (const x of await rows<{ pro_num: number }>(left)) {
    await cleanPays(x.pro_num);
    await deleteProject(x.pro_num);
  }
  for (const m of [staff, lead, admin, ceo])
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  await dropPartner();
  partner = Number(((await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [CO])) as { insertId: number }).insertId);
  await savePartnerAccount(partner, { bank: "KB국민은행", account: "111-22-444", holder: "큐업체" });
  await makeClient("__q", "큐고객");
  pro = (await insertProject(
    { client: "__q", client_kor: "큐고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: "2026.01.05", end_date: "", project_place: "", project_target: "", project_name: "__큐행사",
      po_gbn: "N", po_number: "", description: "", common_project: "team" }, staff.neo_id, [], "2026-01-01 10:00:00")).id;
});
afterAll(async () => {
  if (!up) return;
  await cleanPays(pro);
  await deleteProject(pro);
  await exec("DELETE FROM app_audit_log WHERE kind = 'partner' AND target_num = ?", [partner]);
  await dropPartner();
  await dropMembers();
  await dropClient("__q");
});

describe("화면 규칙과 SQL 짝", () => {
  it("행사 끝나는 날: eventEndSql 은 eventEndIso 와 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const real = (await rows<{ d: string | null }>("SELECT DISTINCT project_date d FROM fone_project")).map((x) => x.d);
    const all = [...new Set([...real, null, "", "미정", "2026.12.24", "2026-12-20 ~ 2026-12-23", "2026/12/20-2026/12/24", " 2026.1.5 ", "2026.02.30", "2026.12.31-2027.01.02", "2026.02.10-2026.02.31", "2026.02.31-2026.03.02", "2026.12.24 오후"])];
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
  it("결재 내용(지문 칸)은 승인할 수 있는 줄만 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [mine] = (await listPayments({ awaitsMe: true, gyear: "all" }, lead, 0, 1)).list;
    expect(mine.body_lines).toBeTruthy();
    // 목록에서 만든 지문이 결재 때 다시 읽은 지문과 같아야 목록 승인이 받아들여진다
    expect(verOf(mine, PAYMENT_BODY)).toBe(verOf(await getPayment(mine.num), PAYMENT_BODY));
    const seen = (await listPayments({ gyear: "all", pro_num: String(pro) }, staff, 0, 10)).list;
    expect(seen.length).toBeGreaterThan(0);
    for (const p of seen) expect(p.body_lines).toBeNull();
  });
  it("요청 취소: 승인요청 전으로 돌아가고 지급예정일도 지워지며, 승인이 난 뒤엔 안 된다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff);
    expect(await saveDueChecked(n, "2031-01-10", admin)).toEqual({ before: "" });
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
    for (const [a, m] of [["leaderApprove", lead], ["adminApprove", admin], ["ceoApprove", ceo]] as const) expect(await act(n, a, m), a).toBeTruthy();
    expect(await changedSinceReject((await getPayment(n))!)).toBeNull();
  });
  it("대표가 올린 건은 관리팀이 확인하는 순간 대표 단계까지 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(ceo);
    expect(paymentStepNow((await getPayment(n))!)).toBe("admin");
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
    const { savePayDues } = await import("@/app/(app)/payments/actions");
    const send = async (m: Member, due: string, ...nums: number[]) => {
      who.me = m;
      const fd = new FormData();
      nums.forEach((n) => fd.append("pick", String(n)));
      fd.set("due_date", due);
      fd.set("back", "/payments");
      try {
        return JSON.stringify((await savePayDues(fd)) ?? null);
      } catch (e) {
        if (e instanceof Moved) return decodeURIComponent(e.url.replaceAll("+", " "));
        throw e;
      }
    };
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
  it("같은 업체·금액: 볼 수 없는 건은 번호 대신 수만", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await pay(staff, "777,000"), b = await pay(staff, "777000"), l = await pay(lead, "777,000");
    const of = async (m: Member) => sameMoneyOf(m, (await getPayment(a))!);
    expect((await of(admin)).list.map((x) => x.num).sort()).toEqual([b, l].sort());
    const s = await of(staff);
    expect([s.list.map((x) => x.num), s.hidden]).toEqual([[b], 1]);
    expect((await sameMoneyOf(admin, (await getPayment(await pay(staff, "778,000")))!)).list).toEqual([]);
    // 내가 올린 건이라도 볼 수 없게 된 프로젝트의 것은 수로만
    const target = (await getPayment(a))!;
    await exec("UPDATE fone_project SET subteam = '__q다른팀' WHERE pro_num = ?", [pro]);
    try {
      const h = await sameMoneyOf(staff, target);
      expect([h.list.length, h.hidden]).toEqual([0, 2]);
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
    // 다른 업체의 이름을 이 업체명으로 바꾸거나 지우고 새로 등록한 것도 보인다. 처음 거래하는 업체의 등록은 보이지 않는다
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
  it("화면을 연 뒤 담당 팀이 바뀌면 저장·결재·요청 취소·삭제를 모두 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(staff, "555,000"), draft = await pay(staff, "556,000", false);
    await exec("UPDATE fone_project SET subteam = '__q다른팀' WHERE pro_num = ?", [pro]);
    try {
      const gone = /담당 팀이나 공통 여부가 바뀌어/;
      await expect(pay(staff, "557,000")).rejects.toThrow(gone);
      await expect(act(n, "leaderApprove", lead)).rejects.toThrow(gone);
      await expect(act(n, "requestCancel", staff)).rejects.toThrow(gone);
      await expect(deletePayment(draft, staff)).rejects.toThrow(gone);
      expect(await getPayment(draft)).toBeTruthy();
      expect(await act(n, "adminApprove", admin)).toBeTruthy(); // 관리팀은 팀과 상관없이 볼 수 있다
    } finally {
      await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [T, pro]);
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
});
