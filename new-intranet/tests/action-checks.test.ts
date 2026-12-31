/**
 * 저장 서버 동작의 검사를 화면이 아니라 서버 동작 그대로 불러 본다.
 * 예전 시험은 저장소 함수(savePayment 등)만 불러, 서버 동작에만 있는 검사(팀장 없음·세금·예금주·세금 설정·조정 줄)는 시험되지 않았다.
 * 로그인은 시험 직원으로 바꿔 끼우고(session), 화면 이동(redirect)은 주소를 담은 오류로 받는다. 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const who = vi.hoisted(() => ({ me: null as unknown, over: {} as Record<string, unknown> }));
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
vi.mock("@/lib/session", () => ({
  requireUser: async () => who.me,
  requireMgmt: async () => who.me,
  requireAdminTeam: async () => who.me,
  currentUser: async () => who.me,
}));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const { DEFAULTS } = await import("@/lib/settingsRules");
  // 시험은 기본 세금 구분으로 한다(로컬 DB 설정값에 따라 답이 바뀌지 않게). over 로 한 칸씩 바꾼다
  return { ...real, getSettings: async () => ({ ...DEFAULTS, ...who.over }) };
});

import { exec, one, pool, rows } from "@/lib/db";
import { gate } from "@/lib/once";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { dropClient, makeClient } from "./clientFixture";
import type { Member } from "@/lib/roles";
import { deleteProject, getProject, insertProject, projectDeleteSeen } from "@/lib/repo/projects";
import { getLine, insertLine, LINE_DELETE_VER } from "@/lib/repo/lines";
import { verOf } from "@/lib/ver";
import { dueSeenOf } from "@/lib/round";
import { getPayment, PAYMENT_VER } from "@/lib/repo/payments";
import { editLineCells } from "./lineEdit";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { filesSeen } from "@/lib/fileKinds";
import { payeesOf, payeesVer, savePartnerAccount } from "@/lib/repo/accounts";
import { LINE_STATUS } from "@/lib/rules";

const staff: Member = { neo_no: 0, neo_id: "__a_staff", neo_name: "검사직원", neo_team: "기획실", neo_subteam: "__a검사팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const admin: Member = { ...staff, neo_id: "__a_admin", neo_name: "검사관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };
const CO = "__a업체";
const cat = { cate1: 43, cate2: 1000, cate1_text: "검사대분류", cate2_text: "검사소분류" };

let up = false;
let proNum = 0;
/** 화면이 본 업체 등록 계좌의 지문 */
let seen = "";
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  // 결재·저장은 잠근 뒤 직원 표의 지금 역할로 다시 본다(projects.actingMember): 누르는 사람이 직원 표에 있어야 한다
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [admin.neo_id, admin.neo_name, admin.neo_team, admin.neo_subteam, admin.neo_manager]);
  // 팀장이 없는 시험 팀(__a검사팀). 받을 업체는 확인된 계좌를 등록해 둔다
  await exec("DELETE FROM fone_member WHERE neo_id = '__a_staff'");
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES ('__a_staff', '검사직원', '기획실', '__a검사팀', '', 1)");
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
  await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
  const r = await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [CO]);
  await savePartnerAccount(Number((r as { insertId: number }).insertId), { bank: "KB국민은행", account: "111-22-444", holder: "검사업체" });
  seen = payeesVer((await payeesOf(CO)).payees);
  await makeClient("__a", "검사고객");
  proNum = (await insertProject(
    { client: "__a", client_kor: "검사고객", client_name: "", team: "기획실", subteam: "__a검사팀", project_quotation: 0, start_date: "2026.12.20", end_date: "",
      project_place: "", project_target: "", project_name: "__서버검사", po_gbn: "N", po_number: "", description: "", common_project: "team" },
    staff.neo_id, [], "2026-12-17 10:00:00",
  )).id;
});
afterAll(async () => {
  if (up) await dropClient("__a");
  if (up && proNum) {
    await dropPayments("pro_num = ?", [proNum]);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum]);
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [proNum]);
    await deleteProject(proNum);
  }
  if (up) {
    await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
    await exec("DELETE FROM fone_member WHERE neo_id = '__a_staff'");
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
  }
  await pool().end();
});
beforeEach(() => {
  who.me = staff;
  who.over = {};
});

/** 서버 동작이 화면을 옮긴 주소의 안내(error/msg)를 읽는다 */
async function moved(p: Promise<unknown>): Promise<{ error?: string; msg?: string; showline?: string }> {
  const { error, msg, showline } = await movedTo(p);
  return { error, msg, showline };
}
async function movedTo(p: Promise<unknown>): Promise<{ error?: string; msg?: string; showline?: string; to: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined, showline: q.get("showline") ?? undefined, to: e.url.split(/[?&](?:msg|error)=/)[0] };
  }
  throw new Error("화면을 옮기지 않았다");
}

const payForm = (line: number, o: Record<string, string> = {}) => {
  const fd = new FormData();
  const v: Record<string, string> = {
    pro_num: String(proNum), line: String(line), bank: "KB국민은행", account_no: "111-22-444", holder: "검사업체",
    pay_money: "100,000", supply: "100,000", tax_amount: "0", tax: "없음", pay_remark: "무대 설치", intent: "save", _payee_company: CO, _payee_seen: seen, _line_sum: "100000", _files: filesSeen([]), _once: crypto.randomUUID(), ...o,
  };
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  return fd;
};

describe("페이먼트 저장 서버 검사", () => {
  it("예금주가 비면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    expect((await moved(savePaymentAction(payForm(l, { holder: "" })))).error).toMatch(/예금주/);
  });
  it("세액이 없는 세금 구분에 세액을 적으면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    expect((await moved(savePaymentAction(payForm(l, { tax_amount: "10,000", pay_money: "110,000" })))).error).toMatch(/세액이 없어/);
  });
  it("세금 설정을 읽지 못한 동안은 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    who.over = { taxRulesBroken: "시험으로 깨뜨림" };
    expect((await moved(savePaymentAction(payForm(l))))).toEqual({ error: expect.stringMatching(/저장할 수 없습니다/) });
  });
  it("지급 금액이 마이너스면 저장하지 않는다 (돌려받는 돈은 조정 줄로 적는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    expect((await moved(savePaymentAction(payForm(l, { pay_money: "-100,000", supply: "-100,000" })))).error).toMatch(/지급 금액.*0 이상/);
  });
  it("결재할 팀장이 없으면 승인요청하지 않고, 페이먼트도 만들지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    expect((await moved(savePaymentAction(payForm(l, { intent: "request" })))).error).toMatch(/「__a검사팀」에 팀장이 없어/);
    expect(await one("SELECT pay_num FROM app_payment_line WHERE line_num = ?", [l])).toBeUndefined();
  });
});

describe("페이먼트를 두 사람이 다룰 때 (5차 검토)", () => {
  const act = () => import("@/app/(app)/payments/actions");
  const newLine = (execute = 100000) => insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute, company: CO }, staff.neo_id, pool());
  const payOf = async (l: number) => Number((await one<{ n: number }>("SELECT pay_num n FROM app_payment_line WHERE line_num = ?", [l]))?.n ?? 0);
  /** 승인요청이 올라와 관리팀 결재를 기다리는 페이먼트 */
  const waiting = async (due = "") => {
    const { savePaymentAction } = await act();
    const l = await newLine();
    who.me = staff;
    await moved(savePaymentAction(payForm(l)));
    const n = await payOf(l);
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y', REQ_MANAGER = 'Y' WHERE num = ?", [n]);
    if (due) await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, ?, 'x', NOW())", [n, due]);
    who.me = admin;
    return n;
  };
  const decide = async (n: number, o: Record<string, string>) => {
    const { decidePayment } = await act();
    const { getPayment, PAYMENT_BODY } = await import("@/lib/repo/payments");
    const { verOf } = await import("@/lib/ver");
    const { ROUND_FIELD } = await import("@/lib/round");
    const p = await getPayment(n);
    const fd = new FormData();
    for (const [k, v] of Object.entries({ num: String(n), action: "adminApprove", back: "/payments", _seen: verOf(p, PAYMENT_BODY), [ROUND_FIELD]: String(p?.round), ...o })) fd.set(k, v);
    return moved(decidePayment(fd));
  };
  const dueNow = async (n: number) => (await import("@/lib/repo/paymentDue")).dueOf(n);
  /** 화면이 그 날짜를 보고 있었을 때 보내는 값(차례/날짜) */
  const seenAt = async (n: number, due: string) => dueSeenOf({ round: (await getPayment(n))!.round, due_date: due });
  const admOf = async (n: number) => (await one<{ a: string }>("SELECT REQ_ADMIN a FROM QUOTATION_PAYMENT WHERE num = ?", [n]))?.a;

  it("다른 사람이 먼저 반려했으면 내가 적은 사유는 저장되지 않았다고 오류로 알리고, 내가 두 번 보낸 같은 반려는 이미 처리됐다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const { DEFAULT_REJECT_REASONS: R } = await import("@/lib/reasons");
    who.over = { mailOn: false };
    const n = await waiting();
    const { getPayment, PAYMENT_BODY } = await import("@/lib/repo/payments");
    const { verOf } = await import("@/lib/ver");
    const _seen = verOf(await getPayment(n), PAYMENT_BODY);
    const mine = { action: "adminReject", reason_pick: R[0], _seen };
    expect((await decide(n, mine)).error).toBeUndefined();
    const twice = await decide(n, mine);
    expect(twice.error).toBeUndefined();
    expect(twice.msg).toMatch(/^이미 반려된 페이먼트입니다/);
    who.me = { ...admin, neo_id: "__a_admin2", neo_name: "검사관리2" };
    const late = await decide(n, { ...mine, reason_pick: R[1] });
    expect(late.msg).toBeUndefined();
    expect(late.error).toMatch(/이미 반려된 건입니다.*방금 선택한 반려 사유는 저장하지 않았습니다/);
  });
  it("줄의 실행가·업체가 바뀌어 저장하지 않았으면 완료 안내가 아니라 오류로 돌려보낸다(완료로 보내면 적던 칸을 모두 버린다)", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const l = await newLine();
    const a = await moved(savePaymentAction(payForm(l, { _line_sum: "90000" })));
    expect(a).toEqual({ error: expect.stringMatching(/실행가가 바뀌었습니다/), msg: undefined });
    const b = await moved(savePaymentAction(payForm(l, { _payee_company: "__a옛업체" })));
    expect(b).toEqual({ error: expect.stringMatching(/업체가 바뀌었습니다/), msg: undefined });
    expect(b.error).not.toMatch(/채웠/); // 계좌가 여럿이면 채우지 않는다
    expect(await payOf(l)).toBe(0);
  });
  it("저장된 페이먼트를 고칠 때도 실행가·업체가 바뀐 것은 그대로 알리고, 남이 세금 구분을 고쳤으면 고르지 않은 칸을 탓하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const { getPayment, PAYMENT_VER } = await import("@/lib/repo/payments");
    const { verOf } = await import("@/lib/ver");
    const { STALE_SAVE } = await import("@/lib/ver");
    const l = await newLine();
    await moved(savePaymentAction(payForm(l)));
    const num = Number(await payOf(l));
    expect(num).toBeGreaterThan(0);
    const tax = async (v: string) => void (await exec("UPDATE QUOTATION_PAYMENT SET tax = ? WHERE num = ?", [v, num]));
    const edit = async (ver: string, o: Record<string, string> = {}) => (await moved(savePaymentAction(payForm(l, { num: String(num), _ver: ver, ...o })))).error;
    await tax("없앤 구분");
    const old = verOf(await getPayment(num), PAYMENT_VER);
    await tax("없음");
    expect(await edit(old, { tax: "없앤 구분" })).toBe(STALE_SAVE);
    const now = verOf(await getPayment(num), PAYMENT_VER);
    expect(await edit(now, { tax: "없앤 구분" })).toMatch(/세금 구분을 다시 선택/);
    await exec("UPDATE QUOTATION_LINE SET quo_company = '__a다른업체' WHERE num = ?", [l]);
    expect(await edit(now)).toMatch(/업체가 바뀌었습니다/);
    await exec("UPDATE QUOTATION_LINE SET quo_company = ?, quo_execute = 90000 WHERE num = ?", [CO, l]);
    expect(await edit(now)).toMatch(/실행가가 바뀌었습니다/);
  });
  it("오래 열어 둔 화면의 옛 등록 계좌는 저장하지 않는다. 새 화면에서 사람이 다른 계좌를 적는 것은 막지 않는다(사-03)", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const l = await newLine();
    const no = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [CO]))!.num;
    const reg = (account: string) => savePartnerAccount(Number(no), { bank: "KB국민은행", account, holder: "검사업체" });
    try {
      await reg("999-88-777");
      for (const v of [seen, ""]) expect((await moved(savePaymentAction(payForm(l, { _payee_seen: v })))).error).toMatch(/등록 계좌가 바뀌었습니다/);
      expect(await payOf(l)).toBe(0);
      const fresh = payeesVer((await payeesOf(CO)).payees);
      expect((await moved(savePaymentAction(payForm(l, { _payee_seen: fresh, account_no: "555-66-777" })))).error).toBeUndefined();
      const num = await payOf(l);
      expect((await getPayment(num))!.pay_account).toContain("555-66-777");
      // 이미 저장한 페이먼트를 고칠 때는 등록 계좌를 보지 않는다
      expect((await moved(savePaymentAction(payForm(l, { num: String(num), _ver: verOf(await getPayment(num), PAYMENT_VER), _payee_seen: "", pay_remark: "고침" })))).error).toBeUndefined();
    } finally {
      await reg("111-22-444");
    }
  });
  it("등록 계좌가 둘인 업체: 고른 뒤 목록이 바뀌었으면 묶음도, 업체가 바뀐 페이먼트도 저장하지 않는다. 새 목록에서 고르면 저장된다(오-01)", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const other = Number((await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '둘째')", [CO])).insertId);
    const reg = (account: string) => savePartnerAccount(other, { bank: "KB국민은행", account, holder: "검사업체" });
    const now = async () => payeesVer((await payeesOf(CO)).payees);
    try {
      await reg("333-44-555");
      const was = await now(), pick = { account_no: "333-44-555", _payee_seen: was };
      const [a, b] = [await newLine(), await newLine()];
      const group = (o: Record<string, string>) => { const fd = payForm(a, { _line_sum: "200000", pay_money: "200,000", supply: "200,000", ...o }); fd.append("line", String(b)); return fd; };
      await reg("666-77-888");
      expect((await moved(savePaymentAction(group(pick)))).error).toMatch(/등록 계좌가 바뀌었습니다/);
      expect([await payOf(a), await payOf(b)]).toEqual([0, 0]);
      expect((await moved(savePaymentAction(group({ account_no: "666-77-888", _payee_seen: await now() })))).error).toBeUndefined();
      const n = await payOf(a);
      expect([await payOf(b), (await getPayment(n))!.pay_account]).toEqual([n, expect.stringContaining("666-77-888")]);
      // 항목의 업체가 이 업체로 바뀐 페이먼트
      await exec("UPDATE QUOTATION_PAYMENT SET com_name = '__a옛업체' WHERE num = ?", [n]);
      const edit = async (o: Record<string, string>) => moved(savePaymentAction(group({ num: String(n), _ver: verOf(await getPayment(n), PAYMENT_VER), ...o })));
      expect((await edit(pick)).error).toMatch(/등록 계좌가 바뀌었습니다/);
      expect((await edit({ account_no: "666-77-888", _payee_seen: await now() })).error).toBeUndefined();
      expect((await getPayment(n))!.com_name).toBe(CO);
    } finally {
      await exec("DELETE FROM fone_partners WHERE num = ?", [other]);
    }
  });
  it("같은 등록이 다시 오면 그사이 실행가가 바뀌었어도 먼저 저장된 페이먼트로 보낸다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const l = await newLine();
    const fd = payForm(l);
    await moved(savePaymentAction(fd));
    await exec("UPDATE QUOTATION_LINE SET quo_execute = 70000 WHERE num = ?", [l]);
    const again = await movedTo(savePaymentAction(fd));
    expect(again.msg).toMatch(/이미 저장되었습니다/);
    expect(again.to).toBe(`/payments/request?num=${await payOf(l)}`);
  });
  it("다른 사람이 먼저 만들었으면 저장하지 않고 오류로 돌려보낸다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const l = await newLine();
    await moved(savePaymentAction(payForm(l)));
    expect((await moved(savePaymentAction(payForm(l, { pay_remark: "내가 적던 것" })))).error).toMatch(/이미 만든 페이먼트.*저장하지 않았습니다/);
  });
  it("화면이 본 날짜를 보내지 않는 옛 화면의 지급예정일은 저장도 승인도 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePayDue } = await act();
    const n = await waiting();
    for (const o of [{}, { _due_seen: "" }, { _due_shown: "2099-12-30" }, { _due_seen: "2099-12-28", _due_shown: "2099-12-28" }] as Record<string, string>[]) {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ num: String(n), back: "/payments", due_date: "2099-12-30", ...o })) fd.set(k, v);
      expect((await moved(savePayDue(fd))).error).toMatch(/열어 둔 화면/);
      expect((await decide(n, { due_date: "2099-12-30", ...o })).error).toMatch(/열어 둔 화면/);
    }
    expect([await dueNow(n), await admOf(n)]).toEqual(["", "N"]);
  });
  it("남이 지우거나 바꾼 지급예정일을 그대로 두고 승인했으면 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = async (n: number) => ({ due_date: "2099-12-28", _due_seen: await seenAt(n, "2099-12-28"), _due_shown: "2099-12-28" });
    const a = await waiting();
    expect((await decide(a, await old(a))).msg).toMatch(/관리팀 승인했습니다.*그사이 지급예정일이 삭제되어/);
    expect(await dueNow(a)).toBe("");
    const b = await waiting("2099-12-30");
    expect((await decide(b, await old(b))).msg).toMatch(/관리팀 승인했습니다.*2099\.12\.30로 바뀌어/);
    expect(await dueNow(b)).toBe("2099-12-30");
  });
  it("남이 먼저 승인했으면 내가 고친 지급예정일은 오류로 알리고, 고치지 않았으면 이미 처리됐다고만 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await waiting("2099-12-29");
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_ADMIN = 'Y' WHERE num = ?", [n]);
    expect((await decide(n, { due_date: "2099-12-31", _due_seen: await seenAt(n, ""), _due_shown: "2099-12-20" })).error).toMatch(/2099\.12\.31.*저장하지 않았습니다.*2099\.12\.29/);
    expect(await decide(n, { due_date: "2099-12-20", _due_seen: await seenAt(n, ""), _due_shown: "2099-12-20" })).toEqual({ msg: expect.stringMatching(/이미 처리된 결재/), error: undefined });
    expect(await dueNow(n)).toBe("2099-12-29");
  });
  it("화면을 연 뒤 설정에서 빠진 사유는 적으라고 하지 않고 다시 고르라고 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await act();
    const l = await newLine();
    expect((await moved(savePaymentAction(payForm(l, { pay_date: "2099-12-30", date_reason_pick: "없앤 사유" })))).error).toMatch(/「없앤 사유」는 그사이 설정에서 제외되었습니다/);
    const n = await waiting();
    expect((await decide(n, { action: "adminReject", reason_pick: "없앤 사유" })).error).toMatch(/반려 사유 「없앤 사유」.*다시 선택해/);
  });
});

const rowIn = (o: Record<string, string> = {}) => ({
  pro_num: proNum, once: crypto.randomUUID(), cate1: "43", cate1_text: "검사대분류", cate2_text: "검사소분류", price: "0", qty: "1", days: "1", execute: "0", company: CO, remark: "", adjust: "", ...o,
});
const statusOf = async (remark: string) => (await one<{ s: string }>("SELECT pay_status s FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = ? ORDER BY num DESC LIMIT 1", [proNum, remark]))?.s;

describe("조정 줄 서버 검사", () => {
  it("조정 줄은 비고에 사유가 있어야 등록된다. 마이너스 실행가는 고르지 않아도 조정 줄", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    expect(await addLineRow(rowIn({ execute: "-5000" }))).toMatchObject({ ok: false, msg: expect.stringMatching(/사유/) });
    expect(await addLineRow(rowIn({ execute: "3000", adjust: "Y" }))).toMatchObject({ ok: false, msg: expect.stringMatching(/사유/) });
    expect(await addLineRow(rowIn({ execute: "-5000", remark: "__환불" }))).toMatchObject({ ok: true });
    expect(await statusOf("__환불")).toBe(LINE_STATUS.adjust);
    expect(await addLineRow(rowIn({ execute: "3000", adjust: "Y", remark: "__덜적음" }))).toMatchObject({ ok: true });
    expect(await statusOf("__덜적음")).toBe(LINE_STATUS.adjust);
    expect(await addLineRow(rowIn({ execute: "3000", remark: "__보통" }))).toMatchObject({ ok: true });
    expect(await statusOf("__보통")).toBe(LINE_STATUS.registered);
  });
  it("페이먼트에 묶인 줄은 조정 줄로 바꾸지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveLineRow } = await import("@/app/(app)/projects/lineActions");
    const { verOf } = await import("@/lib/ver");
    const { getLine, LINE_VER } = await import("@/lib/repo/lines");
    const l = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark: "__묶임" }, staff.neo_id, pool());
    await exec("UPDATE QUOTATION_LINE SET pay_status = ? WHERE num = ?", [LINE_STATUS.draft, l]);
    await setPaymentLines((await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid) VALUES (?, '1,000', ?)", [proNum, staff.neo_id])).insertId, [l], pool());
    const line = (await getLine(l))!;
    const r = await saveLineRow({ pro_num: proNum, num: l, ver: verOf(line, LINE_VER), cate1: "43", cate1_text: line.cate1_name ?? "", cate2_text: line.cate2_name ?? "", price: "1000", qty: "1", days: "1", execute: "1000", company: CO, remark: "__묶임 고침", adjust: "Y" });
    expect(r).toMatchObject({ ok: false, msg: expect.stringMatching(/조정 항목으로 바꾸거나/) });
    expect((await getLine(l))?.pay_status).toBe(LINE_STATUS.draft);
  });
  it("상태 칸이 '페이먼트등록'으로 남은 옛 묶인 줄도 묶인 줄로 본다: 조정으로 못 바꾸고, 승인 난 페이먼트의 줄은 못 고친다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveLineRow } = await import("@/app/(app)/projects/lineActions");
    const { verOf } = await import("@/lib/ver");
    const { getLine, LINE_VER } = await import("@/lib/repo/lines");
    // 예전 인트라넷 자료 모양: 페이먼트에 묶였는데 줄 상태는 '페이먼트등록'
    const l = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark: "__옛묶임" }, staff.neo_id, pool());
    const r0 = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid) VALUES (?, '1,000', ?)", [proNum, staff.neo_id]);
    await setPaymentLines(r0.insertId, [l], pool());
    const send = async (o: Record<string, string>) => {
      const line = (await getLine(l))!;
      return saveLineRow({ pro_num: proNum, num: l, ver: verOf(line, LINE_VER), cate1: "43", cate1_text: line.cate1_name ?? "", cate2_text: line.cate2_name ?? "", price: "1000", qty: "1", days: "1", execute: "1000", company: CO, remark: "__옛묶임", adjust: "", ...o });
    };
    expect(await send({ adjust: "Y", remark: "__옛묶임 조정" })).toMatchObject({ ok: false, msg: expect.stringMatching(/조정 항목으로 바꾸거나/) });
    expect(await send({ execute: "-1000", price: "-1000", remark: "__옛묶임 환불" })).toMatchObject({ ok: false, msg: expect.stringMatching(/조정 항목으로 바꾸거나/) });
    // 실행가만 고치는 건 된다(임시저장 페이먼트), 상태 칸은 결재가 정하므로 그대로
    expect(await send({ execute: "900" })).toMatchObject({ ok: true });
    expect((await getLine(l))?.pay_status).toBe(LINE_STATUS.registered);
    // 저장 함수도 묶인 줄의 상태를 조정으로 바꾸지 않는다(마이너스 실행가여도)
    await editLineCells(l, { price: 1000, qty: 1, days: 1, execute: -1, company: CO, remark: "__옛묶임", adjust: true }, staff.neo_id);
    expect((await getLine(l))?.pay_status).toBe(LINE_STATUS.registered);
    await editLineCells(l, { price: 1000, qty: 1, days: 1, execute: 900, company: CO, remark: "__옛묶임", adjust: false }, staff.neo_id);
    // 그 페이먼트에 팀장 승인이 났으면 줄 상태 칸과 상관없이 고칠 수 없다
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER='Y' WHERE num = ?", [r0.insertId]);
    expect(await send({ execute: "800" })).toMatchObject({ ok: false, msg: expect.stringMatching(/결재가 진행되어/) });
    expect(Number((await getLine(l))?.quo_execute)).toBe(900);
  });
  it("관리팀·대표 승인으로 잠긴 프로젝트: 관리팀만 조정 줄을 더한다. 일반 줄·다른 직원은 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    try {
      expect(await addLineRow(rowIn({ execute: "-100", remark: "__잠김직원" }))).toMatchObject({ ok: false, msg: expect.stringMatching(/관리팀이 추가할 수/) });
      who.me = admin;
      expect(await addLineRow(rowIn({ execute: "100", remark: "__잠김보통" }))).toMatchObject({ ok: false });
      expect(await addLineRow(rowIn({ execute: "100", adjust: "Y", remark: "__잠김조정" }))).toMatchObject({ ok: true });
      expect(await statusOf("__잠김조정")).toBe(LINE_STATUS.adjust);
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
  });
});

describe("프로젝트 화면에서 클라이언트 등록", () => {
  const send = async (name: string, code: string, once: string) => {
    const { registerClient } = await import("@/app/(app)/clients/actions");
    const fd = new FormData();
    for (const [k, v] of Object.entries({ partner_name: name, partner_id: code, _once: once })) fd.set(k, v);
    return registerClient(fd);
  };
  it("겹치는 코드·이름은 거절하고 그 표로 고쳐 다시 보내면 등록된다. 같은 표가 또 오면 한 번만 등록된다", async (ctx) => {
    if (!up) return ctx.skip();
    const once = crypto.randomUUID();
    try {
      expect(await send("새고객", "__a", once)).toMatchObject({ ok: false });
      expect(await send("검사고객", "__a2", once)).toMatchObject({ ok: false });
      expect(await send("새고객", "__a2", once)).toMatchObject({ ok: true, msg: "등록했습니다." });
      expect(await send("새고객", "__a2", once)).toMatchObject({ ok: true, msg: expect.stringMatching(/이미 저장되었습니다.*등록했습니다/) });
      expect(await one("SELECT COUNT(*) n FROM fone_client WHERE partner_id = '__a2'")).toEqual({ n: 1 });
    } finally {
      await dropClient("__a2");
    }
  });
  it("이름과 코드가 같은 클라이언트가 이미 있으면 그것을 골라 주고 등록을 마친 것으로 답한다. 거절은 마친 것이 아니다", async (ctx) => {
    if (!up) return ctx.skip();
    try {
      expect(await send("있던고객", "__f1", crypto.randomUUID())).toMatchObject({ ok: true, settled: true });
      expect(await send("있던고객", "__f1", crypto.randomUUID())).toMatchObject({ ok: true, settled: true, pick: { code: "__f1" } });
      expect((await send("다른고객", "__f1", crypto.randomUUID())).settled).toBeUndefined();
    } finally {
      await dropClient("__f1");
    }
  });
  it("두 사람이 같은 이름을 동시에 등록하면 한 건만 들어간다", async (ctx) => {
    if (!up) return ctx.skip();
    try {
      const got = await Promise.all(["__b1", "__b2", "__b3"].map((code) => send("동시고객", code, crypto.randomUUID())));
      expect(got.filter((r) => r.ok)).toHaveLength(1);
      expect(got.filter((r) => !r.ok).every((r) => r.msg.includes("이미 등록된 클라이언트"))).toBe(true);
    } finally {
      for (const c of ["__b1", "__b2", "__b3"]) await dropClient(c);
    }
  });
  it("전각 빈칸이 든 이름도 같은 이름으로 알아본다", async (ctx) => {
    if (!up) return ctx.skip();
    try {
      expect(await send("전각\u3000고객", "__d1", crypto.randomUUID())).toMatchObject({ ok: true });
      for (const n of ["전각\u3000고객", "전각 고객", "전각고객"]) expect(await send(n, "__d2", crypto.randomUUID())).toMatchObject({ ok: false });
    } finally {
      for (const c of ["__d1", "__d2"]) await dropClient(c);
    }
  });
  it("얇은 빈칸처럼 드문 공백이 든 이름도 같은 이름으로 알아본다", async (ctx) => {
    if (!up) return ctx.skip();
    try {
      expect(await send("얇은고객", "__e1", crypto.randomUUID())).toMatchObject({ ok: true });
      for (const sp of ["\u2009", "\u202f", "\v"]) expect(await send(`얇은${sp}고객`, "__e2", crypto.randomUUID())).toMatchObject({ ok: false });
    } finally {
      for (const c of ["__e1", "__e2"]) await dropClient(c);
    }
  });
  it("모양이 틀린 표는 저장하지 않고 알린다(없는 것으로 치면 두 번 저장이 뚫린다)", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await send("표고객", "__c1", `${Date.now()}-0.123456789`);
    expect(r).toMatchObject({ ok: false });
    expect(await one("SELECT COUNT(*) n FROM fone_client WHERE partner_id = '__c1'")).toEqual({ n: 0 });
  });
});

describe("같은 전송이 다시 왔을 때", () => {
  const COPY = { start_date: "2032.03.02", end_date: "" };
  it("프로젝트 복사: 첫 복사 뒤 원본이 다른 팀 것이 돼도 만들어 둔 복사본의 주소를 돌려준다. 새 복사는 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { copyProjectAction } = await import("@/app/(app)/projects/actions");
    const send = (once: string) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ pro_num: String(proNum), _once: once, ...COPY })) fd.set(k, v);
      return copyProjectAction(fd);
    };
    const seq = await one<{ last_no: number }>("SELECT last_no FROM app_project_code_seq WHERE prefix = '32'");
    const once = crypto.randomUUID();
    // 제외한 번호의 목록이 1,000자를 훌쩍 넘게
    await exec(`INSERT INTO QUOTATION_LINE (pro_num, cate2_name, quo_execute, pay_status) VALUES ${Array(400).fill("(?, '사유없음', -10, '페이먼트등록')").join(",")}`, Array(400).fill(proNum));
    const bad = (await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND cate2_name = '사유없음' ORDER BY num", [proNum])).map((r) => r.num);
    const first = await send(once);
    await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?)", [bad]);
    const id = Number(first.href?.match(/projects\/(\d+)\/edit/)?.[1]);
    try {
      expect(first).toMatchObject({ ok: true, msg: expect.stringContaining("조정 항목 400건은 제외했습니다") });
      const log = await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'project' AND action = '복사' AND target_num = ?", [id]);
      const { note } = JSON.parse(log!.detail) as { note: string };
      expect(note).toContain((await getProject(proNum))!.project_name!);
      expect(note.length).toBeGreaterThan(1000);
      expect(note).toContain(`400건 제외 (항목 번호 ${bad.join(", ")})`);
      await exec("UPDATE fone_project SET subteam = '__a남의팀' WHERE pro_num = ?", [proNum]);
      const again = await send(once);
      expect(again).toMatchObject({ ok: true });
      expect(again.href).toContain(`/projects/${id}/edit`);
      // 응답을 못 받고 다시 누른 사람도 빠진 항목을 안다(그사이 원본에서 그 항목이 없어졌어도)
      expect(decodeURIComponent(again.href!)).toContain("조정 항목 400건은 제외했습니다");
      expect((await moved(send(crypto.randomUUID()))).error).toMatch(/권한이 없습니다/);
    } finally {
      await exec("UPDATE fone_project SET subteam = '__a검사팀' WHERE pro_num = ?", [proNum]);
      if (id) {
        await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [id]);
        await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [id]);
        await exec("DELETE FROM fone_project WHERE pro_num = ?", [id]);
      }
      if (seq) await exec("UPDATE app_project_code_seq SET last_no = ? WHERE prefix = '32'", [seq.last_no]);
      else await exec("DELETE FROM app_project_code_seq WHERE prefix = '32'");
    }
  });
  it("견적 항목 등록·복사: 첫 저장 뒤 프로젝트가 잠겨도 「이미 등록」으로 답한다. 사유 없는 조정 항목은 복사하지 않고 사유를 적으라고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow, copyLine } = await import("@/app/(app)/projects/lineActions");
    const row = { ...rowIn({ execute: "100", remark: "__다시옴" }), once: crypto.randomUUID() };
    expect(await addLineRow(row)).toMatchObject({ ok: true });
    const l = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__다시옴'", [proNum]))!.num;
    const cp = { pro_num: proNum, num: l, once: crypto.randomUUID() };
    const made = await copyLine(cp);
    expect(made).toMatchObject({ ok: true, num: expect.any(Number), settled: true });
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    try {
      expect(await addLineRow(row)).toMatchObject({ ok: true, msg: expect.stringMatching(/이미 등록되었습니다/) });
      // 다시 온 전송에도 복사한 항목의 번호를 돌려준다(「복사한 항목 보기」)
      expect(await copyLine(cp)).toMatchObject({ ok: true, num: made.num, settled: true, msg: expect.stringMatching(/이미 저장되었습니다.*복사했습니다/) });
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
    expect(await one("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__다시옴'", [proNum])).toEqual({ n: 2 });
    await exec("UPDATE QUOTATION_LINE SET quo_execute = -100, quo_remark = '' WHERE num = ?", [l]);
    const refused = await copyLine({ ...cp, once: crypto.randomUUID() });
    expect(refused).toMatchObject({ ok: false, msg: expect.stringMatching(/사유를 입력해/) });
    expect(refused.settled).toBeUndefined();
    // 복사한 항목이 그 뒤 지워졌으면 없는 줄로 가는 링크를 주지 않는다
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [made.num]);
    const gone = await copyLine(cp);
    expect(gone).toMatchObject({ ok: true, msg: expect.stringMatching(/그 뒤 삭제되었습니다/) });
    expect(gone.num).toBeUndefined();
  });
});

describe("사전견적 표와 항목 순서의 안내", () => {
  it("빈 줄을 건너뛰어도 안내의 줄 번호는 화면에서 본 차례다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addQuoteLines } = await import("@/app/(app)/projects/lineActions");
    const fd = new FormData();
    fd.set("pro_num", String(proNum));
    fd.set("_once", crypto.randomUUID());
    for (const [c1, price] of [["", ""], ["", ""], ["999999", "1000"]])
      for (const [k, v] of Object.entries({ cate1: c1, cate2: "0", cate1_text: "", cate2_text: "", price, qty: "1", days: "1", remark: "" })) fd.append(k, v);
    expect((await moved(addQuoteLines(fd))).error).toMatch(/^3번째 항목: /);
  });
  it("같은 이동이 두 번 와도 한 칸만 옮기고, 옆 항목이 그사이 지워졌으면 옮기지 않고 새 화면을 받게 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const { moveLine } = await import("@/app/(app)/projects/lineActions");
    const { listLines } = await import("@/lib/repo/lines");
    const add = (remark: string) => insertLine(proNum, { ...cat, price: 1, qty: 1, days: 1, execute: 1, company: CO, remark }, staff.neo_id, pool());
    const [a, b, c] = [await add("__옮김1"), await add("__옮김2"), await add("__옮김3")];
    const order = async () => (await listLines(proNum)).map((l) => l.num).filter((n) => [a, b, c].includes(n));
    const nth = async (n: number) => (await listLines(proNum)).findIndex((l) => l.num === n) + 1;
    const go = { pro_num: proNum, num: c, by: -1, beside: b, to: await nth(b) };
    const first = await moveLine(go), second = await moveLine(go);
    for (const r of [first, second]) expect(r).toMatchObject({ ok: true, msg: "" });
    expect(await order()).toEqual([a, c, b]);
    // 실제 자리를 답한다: 두 번째는 옮기지 않았으므로 앞뒤가 같다
    const at = (await listLines(proNum)).findIndex((l) => l.num === c) + 1;
    expect(first.moved).toEqual({ from: at + 1, to: at });
    expect(second.moved).toEqual({ from: at, to: at });
    // 끌기: 여러 칸을 한 번에 옮긴다. 화면이 보던 자리에 놓였으면 따로 알리지 않고, 그사이 순서가 바뀌었으면 놓인 자리를 알린다
    expect(await moveLine({ pro_num: proNum, num: a, by: 1, beside: b, to: await nth(b) })).toMatchObject({ ok: true, msg: "" });
    expect(await order()).toEqual([c, b, a]);
    expect((await moveLine({ pro_num: proNum, num: a, by: -1, beside: c, to: (await nth(c)) + 1 })).msg).toMatch(/^그사이 순서가 바뀌어 있어/);
    expect(await order()).toEqual([a, c, b]);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [a]);
    expect(await moveLine({ ...go, beside: a })).toMatchObject({ ok: false, stale: true });
    await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?)", [[b, c]]);
  });
});

describe("변경 기록은 잠근 뒤의 내용으로", () => {
  const logOf = async (action: string, num: number) =>
    one<{ title: string; detail: unknown }>("SELECT title, detail FROM app_audit_log WHERE kind = 'line' AND action = ? AND target_num = ? ORDER BY id DESC LIMIT 1", [action, num]);
  it("항목 순서를 옮기는 저장이 잠금을 기다리는 사이 다른 사람이 이름을 고치면, 고친 이름이 기록된다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow, moveLine } = await import("@/app/(app)/projects/lineActions");
    for (const remark of ["__순1", "__순2"]) expect(await addLineRow(rowIn({ remark }))).toMatchObject({ ok: true });
    const l = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__순2'", [proNum]))!.num;
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum]);
      const moving = moveLine({ pro_num: proNum, num: l, by: -1, beside: (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__순1'", [proNum]))!.num, to: 1 });
      await new Promise((r) => setTimeout(r, 200));
      await c.query("UPDATE QUOTATION_LINE SET cate2_name = '__고친이름' WHERE num = ?", [l]);
      await c.commit();
      expect(await moving).toMatchObject({ ok: true });
    } finally {
      await c.rollback();
      c.release();
    }
    expect((await logOf("수정", l))?.title).toContain("__고친이름");
  });
  it("승인 끝난 프로젝트의 업체명 고치기는 업체명만 바뀐 것으로 기록된다(비고 등 다른 칸이 섞이지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const { fixCompany } = await import("@/app/(app)/projects/lineActions");
    const l = (await one<{ num: number; quo_company: string }>("SELECT num, quo_company FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__순1'", [proNum]))!;
    await exec("UPDATE QUOTATION_LINE SET quo_company = '' WHERE num = ?", [l.num]);
    await exec("UPDATE fone_project SET confirm_admin = 'Y', confirm_ceo = 'Y' WHERE pro_num = ?", [proNum]);
    who.me = admin;
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ pro_num: String(proNum), num: String(l.num), was: "", company: CO })) fd.set(k, v);
      expect((await moved(fixCompany(fd))).msg).toMatch(/업체명을 저장했습니다/);
      const got = JSON.parse(String((await logOf("수정", l.num))?.detail)) as { changes: Record<string, [string, string]> };
      // 고친 사람(writeID)은 실제로 저장되는 칸이다. 화면에 보이려고 만든 글자(company_text)까지 바뀐 칸으로 세지 않는다
      const { writeID: _by, ...changed } = got.changes;
      expect(changed).toEqual({ quo_company: ["", CO] });
    } finally {
      who.me = staff;
      await exec("UPDATE fone_project SET confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [proNum]);
      await exec("UPDATE QUOTATION_LINE SET quo_company = ? WHERE num = ?", [l.quo_company, l.num]);
    }
  });
  it("항목·프로젝트 삭제의 기록은 삭제와 같은 트랜잭션에서 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { removeLine } = await import("@/app/(app)/projects/lineActions");
    const l = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__순1'", [proNum]))!.num;
    const fd = new FormData();
    fd.set("pro_num", String(proNum));
    fd.set("num", String(l));
    // 지문 없이(또는 화면을 연 뒤 남이 고친 채로) 온 삭제는 지우지 않는다
    expect((await moved(removeLine(fd))).error).toMatch(/삭제하지 않았습니다/);
    fd.set("_ver", verOf(await getLine(l), LINE_DELETE_VER));
    expect((await moved(removeLine(fd))).msg).toMatch(/삭제했습니다/);
    expect((await logOf("삭제", l))?.title).toContain("검사소분류");
    for (const action of ["추가", "삭제"]) {
      const { values } = JSON.parse(String((await logOf(action, l))?.detail)) as { values: Record<string, string> };
      expect(values).toMatchObject({ quo_remark: "__순1", quo_company: CO });
      for (const k of ["company_text", "remark_text"]) expect(values).not.toHaveProperty(k);
    }
    const { id } = await insertProject({ client: "__a", client_kor: "", client_name: "", team: "기획실", subteam: "__a검사팀", project_quotation: 0, start_date: "2026.12.20", end_date: "", project_place: "", project_target: "",
      project_name: "__지울것", po_gbn: "N", po_number: "", description: "", common_project: "team" }, staff.neo_id, []);
    const { removeProject } = await import("@/app/(app)/projects/actions");
    const del = new FormData();
    del.set("pro_num", String(id));
    await exec("INSERT INTO QUOTATION_LINE (pro_num, cate2_name, quo_execute, pay_status) VALUES (?, '__딸린항목', 10, '페이먼트등록')", [id]);
    expect((await moved(removeProject(del))).error).toMatch(/삭제하지 않았습니다/);
    del.set("_ver", (await projectDeleteSeen([(await getProject(id))!])).get(id)!.ver);
    expect((await moved(removeProject(del))).msg).toMatch(/삭제했습니다/);
    expect(await one("SELECT COUNT(*) n FROM app_audit_log WHERE kind = 'project' AND action = '삭제' AND target_num = ? AND title LIKE '%__지울것'", [id])).toEqual({ n: 1 });
    // 함께 지워진 항목도 하나씩 기록에 남는다
    expect(await one("SELECT COUNT(*) n FROM app_audit_log WHERE kind = 'line' AND action = '삭제' AND pro_num = ? AND title LIKE '%__딸린항목'", [id])).toEqual({ n: 1 });
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [id]);
  });
});

describe("페이먼트 표 저장 — 여러 명이 함께 고칠 때", () => {
  const NEW = ["cate1", "cate1_text", "cate2_text", "price", "qty", "days", "execute", "company", "remark", "adjust", "once"] as const;
  const bulk = async (add: { l?: Record<string, string>[]; n?: Record<string, string>[]; once?: string }) => {
    const { saveLinesBulk } = await import("@/app/(app)/projects/lineActions");
    const fd = new FormData();
    fd.set("pro_num", String(proNum));
    fd.set("_once", add.once ?? crypto.randomUUID());
    for (const r of add.l ?? []) for (const [k, v] of Object.entries(r)) fd.append(`l_${k}`, v);
    for (const r of add.n ?? []) for (const k of NEW) fd.append(`n_${k}`, r[k] ?? "");
    return moved(saveLinesBulk(fd));
  };
  const count = async (remark: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = ?", [proNum, remark]))?.n);
  const line = async (remark: string) => {
    const { getLine, LINE_VER } = await import("@/lib/repo/lines");
    const { verOf } = await import("@/lib/ver");
    const l = (await getLine(await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark }, staff.neo_id, pool())))!;
    return { l, row: (o: Record<string, string> = {}) => ({ num: String(l.num), ver: verOf(l, LINE_VER), price: "1000", qty: "1", days: "1", execute: "1000", company: CO, remark, dirty: "Y", ...o }) };
  };

  it("같은 새 줄이 줄 「등록」과 「일괄 저장」으로 함께 와도 한 번만 등록된다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    const row = rowIn({ remark: "__한번만", execute: "100" });
    const [a, b] = await Promise.all([addLineRow(row), bulk({ n: [row as unknown as Record<string, string>] })]);
    expect(a.ok && !b.error, JSON.stringify([a, b])).toBe(true);
    expect(await count("__한번만")).toBe(1);
    expect((await bulk({ n: [row as unknown as Record<string, string>] })).msg).toMatch(/중복 등록하지 않았습니다/);
    expect(await count("__한번만")).toBe(1);
  });
  it("응답이 끊긴 뒤 고쳐서 다시 보낸 새 줄: 버리지도 두 번 넣지도 않고 어느 항목으로 등록됐는지 알린다(5차 검토 57·69)", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    const row = rowIn({ remark: "__끊긴뒤", execute: "100" });
    expect((await addLineRow(row)).ok).toBe(true);
    const num = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__끊긴뒤'", [proNum]))!.num;
    const again = { ...row, execute: "200" };
    expect(await addLineRow(again)).toMatchObject({ ok: false, stale: true, line: num, msg: expect.stringMatching(/검사소분류.*제외/) });
    const other = rowIn({ remark: "__함께온줄", execute: "100" });
    expect(await bulk({ n: [other, again] as unknown as Record<string, string>[] })).toMatchObject({ error: expect.stringMatching(/검사소분류.*제외/), showline: String(num) });
    // 고쳤다가 처음 보낸 내용으로 되돌려 보내면 이미 들어간 그 등록이다
    expect(await addLineRow(row)).toMatchObject({ ok: true, msg: expect.stringContaining("이미 등록되었습니다.") });
    // 함께 온 다른 줄도 넣지 않았으므로, 알려 준 대로 그 줄을 빼고 다시 누르면 들어간다
    expect([await count("__끊긴뒤"), await count("__함께온줄")]).toEqual([1, 0]);
    expect((await bulk({ n: [other] as unknown as Record<string, string>[] })).error).toBeFalsy();
    expect(await count("__함께온줄")).toBe(1);
  });
  it("결재가 진행된 항목은 적은 값이 잘못돼도 「고칠 수 없다」를 알린다(값을 고치라고 하지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveLineRow } = await import("@/app/(app)/projects/lineActions");
    const a = await line("__진행됨");
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid, REQ_MANAGER) VALUES (?, '1,000', ?, 'Y')", [proNum, staff.neo_id])).insertId;
    await setPaymentLines(pay, [a.l.num], pool());
    await exec("UPDATE QUOTATION_LINE SET pay_status = ? WHERE num = ?", [LINE_STATUS.requested, a.l.num]);
    const bad = a.row({ execute: "글자" });
    const b = await bulk({ l: [bad] });
    expect(b.error).toMatch(/결재가 진행되어/);
    expect(b.error).not.toMatch(/실행가/);
    expect(await saveLineRow({ ...bad, pro_num: proNum, num: a.l.num } as never)).toMatchObject({ ok: false, msg: expect.stringMatching(/결재가 진행되어/) });
  });
  it("처음 등록한 항목이 그 뒤 지워졌으면 없는 항목을 고치라고 하지 않는다(5차 검토 69)", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    const row = rowIn({ remark: "__지워진등록", execute: "100" });
    await addLineRow(row);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__지워진등록'", [proNum]);
    expect(await addLineRow({ ...row, execute: "200" })).toMatchObject({ ok: false, line: undefined, msg: expect.stringMatching(/그 뒤 삭제되었습니다/) });
  });
  it("수량만 적은 새 줄은 건너뛰지 않고 무엇이 빠졌는지 알린다(5차 검토 8)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = rowIn({ cate1: "0", cate1_text: "", cate2_text: "", price: "", execute: "", company: "", qty: "5" }) as unknown as Record<string, string>;
    expect((await bulk({ n: [n] })).error).toMatch(/새 1번째 항목: 대분류/);
    expect((await bulk({ n: [{ ...n, qty: "1" }] })).msg).toMatch(/바뀐 내용이 없습니다/);
  });
  it("묶인 줄에 「조정」만 켠 저장은 저장됐다고 하지 않고 까닭을 알린다(5차 검토 9). 요청 금액 안내는 실행가 합계가 달라졌을 때만(68)", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("__조정만"), b = await line("__조정만나");
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid) VALUES (?, '2,000', ?)", [proNum, staff.neo_id])).insertId;
    await setPaymentLines(pay, [a.l.num, b.l.num], pool());
    await exec("UPDATE QUOTATION_LINE SET pay_status = ? WHERE num IN (?, ?)", [LINE_STATUS.draft, a.l.num, b.l.num]);
    const { getLine, LINE_VER } = await import("@/lib/repo/lines");
    const { verOf } = await import("@/lib/ver");
    const now = async (x: typeof a, o: Record<string, string>) => x.row({ ver: verOf((await getLine(x.l.num))!, LINE_VER), ...o });
    expect((await bulk({ l: [await now(a, { adjust: "Y" })] })).error).toMatch(/조정 항목으로 바꾸거나/);
    const memo = await bulk({ l: [await now(a, { remark: "__조정만 메모" })] });
    expect(memo.msg).toMatch(/1건을 저장/);
    expect(memo.msg).not.toMatch(/P\.NO/);
    // 두 항목의 실행가가 엇바뀌어 합계가 같으면 요청 금액도 그대로다
    expect((await bulk({ l: [await now(a, { execute: "1500" }), await now(b, { execute: "500" })] })).msg).not.toMatch(/P\.NO/);
    expect((await bulk({ l: [await now(a, { execute: "1600" })] })).msg).toContain(`P.NO ${pay}`);
  });
  it("프로젝트 승인으로 막힌 줄은 페이먼트 결재라고 하지 않는다(5차 검토 66)", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveLineRow, removeLine } = await import("@/app/(app)/projects/lineActions");
    const { lockLinesForEdit } = await import("@/lib/repo/lineLock");
    const { lockOpenProject } = await import("@/lib/repo/projects");
    const { tx } = await import("@/lib/db");
    const a = await line("__승인막힘");
    // 안내에는 실제로 승인한 쪽만 적는다(재-17)
    for (const [adminOk, ceoOk, who] of [["Y", "N", "관리팀"], ["N", "Y", "대표"], ["Y", "Y", "관리팀·대표"]]) try {
      await exec("UPDATE fone_project SET confirm_admin = ?, confirm_ceo = ? WHERE pro_num = ?", [adminOk, ceoOk, proNum]);
      const told = new RegExp(`그사이 ${who} 승인이 끝난 프로젝트가 되어`);
      const b = await bulk({ l: [a.row({ remark: "x" })] });
      expect(b.error).toMatch(told);
      // 화면 검사를 지난 뒤 승인이 난 저장도 같은 말로 알린다
      await expect(tx((c) => lockLinesForEdit([a.l], c))).rejects.toThrow(told);
      await expect(tx((c) => lockOpenProject(proNum, staff, c))).rejects.toThrow(told);
      expect(b.error).not.toMatch(/페이먼트 결재|나머지/);
      expect(await saveLineRow({ ...a.row({ remark: "x" }), pro_num: proNum, num: a.l.num } as never)).toMatchObject({ ok: false, msg: expect.stringMatching(told) });
      const fd = new FormData();
      fd.set("pro_num", String(proNum));
      fd.set("num", String(a.l.num));
      expect((await moved(removeLine(fd))).error).toMatch(told);
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [proNum]);
    }
  });
  it("삭제하는 사이 다른 사람이 고쳤으면 「한 번 더 저장」이 아니라 삭제에 맞는 말로 알린다(5차 검토 70)", async (ctx) => {
    if (!up) return ctx.skip();
    const { tx } = await import("@/lib/db");
    const { lockLineForEdit } = await import("@/lib/repo/lineLock");
    const { STALE_DELETE, verOf } = await import("@/lib/ver");
    const { LINE_DELETE_VER } = await import("@/lib/repo/lines");
    const a = await line("__삭제겹침");
    await exec("UPDATE QUOTATION_LINE SET quo_company = '바뀜' WHERE num = ?", [a.l.num]);
    await expect(tx((c) => lockLineForEdit(a.l, c, { forDelete: true, seen: verOf(a.l, LINE_DELETE_VER) }))).rejects.toThrow(STALE_DELETE);
  });
  it("승인 뒤 업체명 고치기: 그사이 다른 사람이 바꿨으면 거절(error)로 돌아온다. 완료 안내로 오면 적던 이름을 되채우지 않는다(5차 검토 14)", async (ctx) => {
    if (!up) return ctx.skip();
    const { fixCompany } = await import("@/app/(app)/projects/lineActions");
    const a = await line("__업체명");
    await exec("UPDATE QUOTATION_LINE SET quo_company = '남이바꿈' WHERE num = ?", [a.l.num]);
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    who.me = admin;
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ pro_num: String(proNum), num: String(a.l.num), was: "", company: CO })) fd.set(k, v);
      const r = await moved(fixCompany(fd));
      expect(r.msg).toBeUndefined();
      expect(r.error).toBeTruthy();
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
  });
  it("응답이 끊겨 같은 「일괄 저장」을 다시 보내면 남이 고쳤다고 거절하지 않고 첫 결과를 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("__다시보냄");
    const n = rowIn({ remark: "__다시보냄새", execute: "100" }) as unknown as Record<string, string>;
    const sent = { l: [a.row({ remark: "__다시보냄2" })], n: [n], once: crypto.randomUUID() };
    const first = await bulk(sent);
    expect(first.msg).toMatch(/1건을 저장했습니다. 새 항목 1건을 등록/);
    // 그사이 프로젝트가 잠겨도 이미 저장된 전송의 답은 같다
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    try {
      const again = await bulk(sent);
      expect(again.error).toBeUndefined();
      expect(again.msg).toMatch(/이미 저장되었습니다.*1건을 저장했습니다. 새 항목 1건을 등록/);
      // 고쳐서 다시 보냈으면 저장된 것처럼 알리지 않는다. 줄마다 지금 고칠 수 있는지를 새로 본다
      const changed = await bulk({ ...sent, l: [a.row({ remark: "__다시보냄3" })] });
      expect(changed.msg).toBeUndefined();
      expect(changed.error).toMatch(/관리팀 승인이 끝난/);
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
    expect([await count("__다시보냄2"), await count("__다시보냄3"), await count("__다시보냄새")]).toEqual([1, 0, 1]);
  });
  it("「일괄 저장」 응답이 끊겨 「다시 시도」로 새로 연 화면에서 다시 누르면, 표의 줄이 달라졌어도 고쳐 보냈다고 거절하지 않고 두 번 넣지도 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("__새로연화면");
    const n = rowIn({ remark: "__새로연화면새", execute: "100" }) as unknown as Record<string, string>;
    const once = crypto.randomUUID();
    expect((await bulk({ l: [a.row({ remark: "__새로연화면2" })], n: [n], once })).msg).toMatch(/1건을 저장했습니다. 새 항목 1건을 등록/);
    // 새로 연 화면: 저장된 줄은 손대지 않은 줄로, 방금 등록된 줄도 표의 한 줄로 온다. 새 줄과 표는 되채워진다
    const { getLine, LINE_VER } = await import("@/lib/repo/lines");
    const { verOf } = await import("@/lib/ver");
    const made = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? AND quo_remark = '__새로연화면새'", [proNum]))!.num;
    const now = async (num: number, remark: string) => a.row({ num: String(num), ver: verOf((await getLine(num))!, LINE_VER), remark, dirty: "N" });
    const l = [await now(a.l.num, "__새로연화면2"), await now(made, "__새로연화면새")];
    const again = await bulk({ l, n: [n], once });
    expect(again.error).toBeUndefined();
    expect(again.msg).toMatch(/이미 등록되어 있어 중복 등록하지 않았습니다/);
    // 새로 적은 줄을 함께 보내면 그 줄은 등록된다
    const more = rowIn({ remark: "__새로연화면더", execute: "100" }) as unknown as Record<string, string>;
    expect((await bulk({ l, n: [n, more], once })).msg).toMatch(/새 항목 1건을 등록했습니다. 새 항목 1건은 이미 등록/);
    expect([await count("__새로연화면새"), await count("__새로연화면더")]).toEqual([1, 1]);
  });
  it("「일괄 저장」의 결과 안내(페이먼트 금액·풀린 승인)는 저장과 함께 표에 적힌다(5차 검토 56)", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("__안내함께");
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid) VALUES (?, '1,000', ?)", [proNum, staff.neo_id])).insertId;
    await setPaymentLines(pay, [a.l.num], pool());
    const once = crypto.randomUUID();
    const { withOnceSlot, holdToken, keepResult } = await import("@/lib/once");
    expect((await bulk({ l: [a.row({ execute: "1500" })], once })).msg).toContain(`P.NO ${pay}`);
    expect((await one<{ m: string }>("SELECT made_msg m FROM app_submit_token WHERE token = ?", [once]))?.m).toContain(`P.NO ${pay}`);
    // 커밋된 순간에 이미 적혀 있다: 저장 뒤 따로 적는 길(noteMade)을 거치지 않은 트랜잭션으로 본다
    const t2 = crypto.randomUUID();
    const { tx } = await import("@/lib/db");
    await withOnceSlot(async () => { holdToken(t2, "s"); await tx(async () => keepResult("안내")); });
    expect((await one<{ m: string }>("SELECT made_msg m FROM app_submit_token WHERE token = ?", [t2]))?.m).toBe("안내");
  });
  it("「등록」 응답이 끊긴 뒤 프로젝트가 잠기거나 분류가 사용 중지돼도, 다시 누른 「등록」·「일괄 저장」은 이미 등록됐다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    const row = rowIn({ remark: "__끊기고잠김", execute: "1,000", qty: "" });
    expect((await addLineRow(row)).ok).toBe(true);
    const asBulk = { ...row, execute: "1000", qty: "1" } as unknown as Record<string, string>; // 꾸밈만 다르다
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    try {
      expect(await addLineRow(row)).toMatchObject({ ok: true, msg: "이미 등록되었습니다." });
      const b = await bulk({ n: [asBulk] });
      expect(b.error).toBeUndefined();
      expect(b.msg).toMatch(/이미 등록되어 있어/);
      // 처음 온 줄은 그대로 거절하고, 화면이 새로 받게 한다
      expect(await addLineRow(rowIn({ remark: "__잠긴뒤" }))).toMatchObject({ ok: false, stale: true });
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
    expect([await count("__끊기고잠김"), await count("__잠긴뒤")]).toEqual([1, 0]);
  });
  it("화면이 옛것이라 거절한 「저장」은 모두 stale 로 답한다: 지워짐·결재 진행·프로젝트 승인", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveLineRow } = await import("@/app/(app)/projects/lineActions");
    const save = (x: Awaited<ReturnType<typeof line>>, o: Record<string, string>) => saveLineRow({ ...x.row(o), pro_num: proNum, num: x.l.num } as never);
    const a = await line("__옛화면");
    expect(await save(a, { execute: "글자" })).toMatchObject({ ok: false }); // 적은 값의 잘못은 옛 화면이 아니다
    expect((await save(a, { execute: "글자" })).stale).toBeUndefined();
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    expect(await save(a, { remark: "x" })).toMatchObject({ ok: false, stale: true });
    await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [a.l.num]);
    expect(await save(a, { remark: "x" })).toMatchObject({ ok: false, stale: true, msg: expect.stringMatching(/삭제된/) });
  });
  it("모르는 모양의 표로 온 새 줄은 등록하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { addLineRow } = await import("@/app/(app)/projects/lineActions");
    expect(await addLineRow(rowIn({ remark: "__모르는표", once: "row-1" }))).toMatchObject({ ok: false, msg: expect.stringMatching(/저장 확인 정보/) });
    expect(await count("__모르는표")).toBe(0);
  });
  it("손대지 않은 줄은 남이 고쳤거나 지웠어도 내 저장을 막지 않고, 손댄 줄은 모두 모아 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await line("__묶음가"), b = await line("__묶음나"), d = await line("__묶음다");
    await exec("UPDATE QUOTATION_LINE SET quo_company = '남이고침' WHERE num = ?", [b.l.num]);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [d.l.num]);
    const mine = a.row({ remark: "__묶음가2" });
    const both = await bulk({ l: [mine, b.row({ execute: "2000" }), d.row({ execute: "2000" })] });
    expect(both.error).toMatch(/삭제되었습니다/);
    expect(both.error).toMatch(/한 번 더 저장|다시 채/);
    expect(await count("__묶음가2")).toBe(0);
    expect((await bulk({ l: [mine, b.row({ dirty: "N" }), d.row({ dirty: "N" })] })).msg).toMatch(/1건을 저장/);
    expect(await count("__묶음가2")).toBe(1);
  });
  it("잠근 뒤에도 못 고치는 줄을 모두 모아 알리고, 고칠 수 없는 줄에는 「한 번 더 저장」이라고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { tx } = await import("@/lib/db");
    const { lockLineForEdit, lockLinesForEdit } = await import("@/lib/repo/lineLock");
    const a = await line("__잠금가"), b = await line("__잠금나");
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [a.l.num]);
    await exec("UPDATE QUOTATION_LINE SET pay_status = ?, quo_company = '바뀜' WHERE num = ?", [LINE_STATUS.requested, b.l.num]);
    const err = await tx((c) => lockLinesForEdit([a.l, b.l], c)).then(() => "", (e) => String(e.message));
    expect(err).toMatch(/삭제되었습니다.*결재가 진행되어/);
    await expect(tx((c) => lockLineForEdit(b.l, c))).rejects.toThrow(/결재가 진행/);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [b.l.num]);
  });
});

describe("승인으로 잠긴 자료는 「다시 저장」이 아니라 잠겼다고 알린다", () => {
  it("프로젝트", async (ctx) => {
    if (!up) return ctx.skip();
    const { getProject, PROJECT_VER, updateProject } = await import("@/lib/repo/projects");
    const { verOf } = await import("@/lib/ver");
    const p = (await getProject(proNum))!;
    const v = { client: "__a", client_kor: "검사고객", client_name: "", team: "기획실", subteam: "__a검사팀", project_quotation: 0, start_date: "2026.12.20", end_date: "",
      project_place: "딴곳", project_target: "", project_name: p.project_name ?? "", po_gbn: "N", po_number: "", description: "", common_project: "team" };
    await exec("UPDATE fone_project SET confirm_admin = 'Y', project_place = '남이' WHERE pro_num = ?", [proNum]);
    try {
      await expect(updateProject(proNum, verOf(p, PROJECT_VER), v, null, staff)).rejects.toThrow(/관리팀 승인이 끝난 프로젝트라 수정할 수 없습니다/);
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N', project_place = '' WHERE pro_num = ?", [proNum]);
    }
  });
});

describe("이월 단추", () => {
  it("그사이 다른 사람이 정했으면(해가 같아 보여도) 바꾸지 않고 알린다. 표시가 빠져도 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { carryDecide } = await import("@/app/(app)/projects/carryActions");
    const { carrySeen } = await import("@/lib/carryRules");
    const { getCarry } = await import("@/lib/repo/carry");
    who.me = admin;
    const press = (act: string, seen: string | null) => {
      const fd = new FormData();
      fd.set("pro_num", String(proNum));
      fd.set("carry_act", act);
      fd.set("from_year", "2026");
      if (seen !== null) fd.set("_carry_seen", seen);
      return moved(carryDecide(fd));
    };
    const none = carrySeen(null);
    try {
      expect((await press("carry", null)).error).toMatch(/화면 정보가 누락되어/);
      expect(await getCarry(proNum)).toBeFalsy();
      await press("keep", none);
      // 「이월 안 함」으로 정해진 뒤 먼저 열어 둔 화면에서 이월을 누름
      expect((await press("carry", none)).error).toMatch(/「이월 안 함」으로 정한/);
      expect((await getCarry(proNum))?.to_year ?? null).toBeNull();
      await press("unkeep", carrySeen(await getCarry(proNum)));
      expect((await press("carry", carrySeen(await getCarry(proNum)))).msg).toMatch(/2027년으로 이월했습니다/);
    } finally {
      await exec("DELETE FROM app_project_carry WHERE pro_num = ?", [proNum]);
    }
  });
});

/** 저장이 끝난 바로 뒤 DB 가 끊긴 때: 커밋한 다음부터 새 연결을 받지 못하게 한다(모은 검토 13) */
describe("저장한 뒤 안내를 만들다 DB 가 끊겼을 때", () => {
  const cutAfterSave = async <T,>(fn: () => Promise<T>): Promise<T> => {
    const p = pool(), get = p.getConnection.bind(p);
    let cut = false, saving = "";
    const spy = vi.spyOn(p, "getConnection").mockImplementation(async () => {
      saving ||= gate()?.id ?? "";
      if (cut) throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      const c = await get(), real = c.commit.bind(c);
      c.commit = async () => { await real(); cut = true; };
      return c;
    });
    try {
      const r = await fn();
      expect(cut, "저장이 끝났다").toBe(true);
      return r;
    } finally {
      spy.mockRestore();
      // 끊긴 저장은 제 「저장 중」 표시를 지우지 못한다. 남기면 전환 예약 시험이 저장이 끝나기를 기다린다
      await exec("DELETE FROM app_save_running WHERE id = ?", [saving]);
    }
  };
  const SAVED = /^저장했습니다\. 다만 저장한 뒤 처리에서 오류/;

  it("결재 뒤 돌아갈 화면을 찾다 끊겨도 결재는 저장됐다고 답한다(landing)", async (ctx) => {
    if (!up) return ctx.skip();
    const { decidePayment } = await import("@/app/(app)/payments/actions");
    const { PAYMENT_BODY } = await import("@/lib/repo/payments");
    const { ROUND_FIELD } = await import("@/lib/round");
    const n = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid, PAY_STATUS, REQ_MANAGER) VALUES (?, '1,000', ?, 'Y', 'Y')", [proNum, staff.neo_id])).insertId;
    await setPaymentLines(n, [await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO }, staff.neo_id, pool())], pool());
    who.me = admin;
    const p = (await getPayment(n))!;
    const fd = new FormData();
    for (const [k, v] of Object.entries({ num: String(n), action: "adminApprove", back: `/payments/request?num=${n}`, _seen: verOf(p, PAYMENT_BODY), [ROUND_FIELD]: String(p.round) })) fd.set(k, v);
    const r = await cutAfterSave(() => moved(decidePayment(fd)));
    expect(r.error).toBeUndefined();
    expect(r.msg).toMatch(SAVED);
    expect((await one<{ a: string }>("SELECT REQ_ADMIN a FROM QUOTATION_PAYMENT WHERE num = ?", [n]))?.a).toBe("Y");
  });
  it("프로젝트를 반려한 뒤 등록자를 찾다 끊겨도 같다(writerGone)", async (ctx) => {
    if (!up) return ctx.skip();
    const { projectApprove } = await import("@/app/(app)/projects/actions");
    const { REASON_ETC } = await import("@/lib/reasons");
    const { ROUND_FIELD } = await import("@/lib/round");
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [proNum]);
    who.me = admin;
    const fd = new FormData();
    for (const [k, v] of Object.entries({ pro_num: String(proNum), action: "adminReject", back: "/projects", reason_pick: REASON_ETC, reason: "검사", [ROUND_FIELD]: "0" })) fd.set(k, v);
    const r = await cutAfterSave(() => moved(projectApprove(fd)));
    expect(r.error).toBeUndefined();
    expect(r.msg).toMatch(SAVED);
    expect((await getProject(proNum))?.confirm_manager).toBe("N");
  });
  it("업체 수정은 계좌 안내까지 저장과 함께 만들어, 저장 뒤 끊겨도 안내가 그대로 나온다(accNoteOf)", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePartner } = await import("@/app/(app)/partners/actions");
    const { PARTNER_VER, getPartner } = await import("@/lib/repo/masters");
    const id = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [CO]))!.num;
    const fd = new FormData();
    for (const [k, v] of Object.entries({ num: String(id), _ver: verOf(await getPartner(id), PARTNER_VER), company: CO, contact_name: "담당2", contact_phone: "", contact_hphone: "", bank: "KB국민은행", account_no: "111-22-444", holder: "", no_biz: "1" })) fd.set(k, v);
    const r = await cutAfterSave(() => moved(savePartner(fd)));
    await savePartnerAccount(id, { bank: "KB국민은행", account: "111-22-444", holder: "검사업체" });
    expect(r.msg).toMatch(/^저장했습니다\. 예금주가 비어 있어/);
  });
  it("항목을 복사한 뒤 복사본이 남아 있는지 보다 끊겨도 복사 결과를 그대로 답한다(copyLine)", async (ctx) => {
    if (!up) return ctx.skip();
    const { copyLine } = await import("@/app/(app)/projects/lineActions");
    const l = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark: "__복사끊김" }, staff.neo_id, pool());
    const r = await cutAfterSave(() => copyLine({ pro_num: proNum, num: l, once: crypto.randomUUID() }));
    expect(r).toMatchObject({ ok: true, settled: true, num: expect.any(Number), msg: expect.stringMatching(/^바로 아래에 복사했습니다/) });
  });
});

describe("손대지 않은 읽을 수 없는 날짜는 원문을 지킨다(점검 21)", () => {
  it("계산서 발행일: 다른 칸만 고치면 그대로, 날짜를 고르면 바뀌고, 저장된 값이 아닌 글은 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveProject } = await import("@/app/(app)/projects/actions");
    const { PROJECT_VER } = await import("@/lib/repo/projects");
    who.me = admin;
    const send = async (rows: [string, string, string][]) => {
      const p = (await getProject(proNum))!;
      const fd = new FormData();
      const v = { pro_num: String(proNum), _ver: verOf(p, PROJECT_VER), client: "__a", subteam: p.subteam ?? "", projectname: "__서버검사", start_date: "2026-12-20", end_date: "", quotation: "0", po_gbn: "N", common_project: "team", _once: crypto.randomUUID() };
      for (const [k, x] of Object.entries(v)) fd.set(k, x);
      for (const [m, d, raw] of rows) { fd.append("invoice_money", m); fd.append("invoice_date", d); fd.append("invoice_raw", raw); fd.append("invoice_issuer", ""); fd.append("invoice_memo", ""); }
      const r = await moved(saveProject(fd));
      const n = (await getProject(proNum))!;
      return { ...r, money: n.invoice_money, date: n.invoice_date };
    };
    try {
      await exec(`UPDATE fone_project SET invoice_money = '["1,000","",""]', invoice_date = '["2026년 5월말","6월 중","2026.07.01"]', invoice_price = 1000 WHERE pro_num = ?`, [proNum]);
      const kept = await send([["2,000", "", "2026년 5월말"], ["", "", "6월 중"], ["", "2026-07-01", ""]]);
      expect(kept.error).toBeUndefined();
      expect([kept.money, kept.date]).toEqual(['["2,000","",""]', '["2026년 5월말","6월 중","2026.07.01"]']);
      expect((await send([["2,000", "", "아무 글"], ["", "", "6월 중"]])).error).toMatch(/발행일/);
      const picked = await send([["2,000", "2026-05-31", ""], ["", "", "6월 중"]]);
      expect([picked.money, picked.date]).toEqual(['["2,000",""]', '["2026.05.31","6월 중"]']);
    } finally {
      await exec("UPDATE fone_project SET invoice_money = NULL, invoice_date = NULL, invoice_price = 0 WHERE pro_num = ?", [proNum]);
    }
  });
  it("지급희망일: 다른 칸만 고치면 날짜 원문과 사유가 그대로, 날짜를 고르면 바뀌고, 저장된 값이 아닌 글은 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { savePaymentAction } = await import("@/app/(app)/payments/actions");
    const { dateReasonOf, saveDateReason } = await import("@/lib/repo/paymentNotes");
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    await moved(savePaymentAction(payForm(l)));
    const num = Number((await one<{ num: number }>("SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ? ORDER BY num DESC LIMIT 1", [proNum]))!.num);
    await exec("UPDATE QUOTATION_PAYMENT SET pay_date = '11월 말' WHERE num = ?", [num]);
    await saveDateReason(num, "업체 요청", pool());
    const send = async (o: Record<string, string>) => {
      const r = await moved(savePaymentAction(payForm(l, { num: String(num), _ver: verOf(await getPayment(num), PAYMENT_VER), ...o })));
      const n = (await getPayment(num))!;
      return { error: r.error, date: n.pay_date, reason: await dateReasonOf(num), remark: n.remark };
    };
    expect(await send({ pay_date: "", pay_date_raw: "11월 말", pay_remark: "고친 글" })).toEqual({ error: undefined, date: "11월 말", reason: "업체 요청", remark: "고친 글" });
    expect((await send({ pay_date: "", pay_date_raw: "아무 글" })).error).toMatch(/지급희망일/);
    expect(await send({ pay_date: "2026-11-30", pay_date_raw: "", date_reason_pick: "기타(직접 입력)", date_reason_text: "고름" })).toMatchObject({ date: "2026.11.30" });
  });
});
