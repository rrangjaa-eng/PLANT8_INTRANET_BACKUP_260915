/**
 * 빠뜨린 값과 이상한 값의 기준(src/lib/oddValues.ts)과, 저장이 그 기준을 쓰는가. 기대하는 금액은 손으로 셈해 적었다.
 * 저장은 서버 동작을 그대로 불러 본다. 만든 자료는 끝에 지운다. DB 에 닿지 않으면 그 시험만 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ me: null as unknown }));
class Moved extends Error { constructor(public url: string) { super(`redirect ${url}`); } }
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me, requireAdminTeam: async () => who.me }));

import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { registerClient, saveClient } from "@/app/(app)/clients/actions";
import { decidePayment, savePaymentAction } from "@/app/(app)/payments/actions";
import { saveProject } from "@/app/(app)/projects/actions";
import { saveSettingsAction } from "@/app/(app)/settings/actions";
import { exec, one, pool } from "@/lib/db";
import { kstYear } from "@/lib/dates";
import {
  askEventYear, askNoDue, askOdd, askTaxRules, clientCodeOwner, clientCodeProblem, cutSplit, invoiceDateMissing, nowFormulaPay, nowFormulaText, ODD_OK, oddLeft, oddMark, taxPickProblem,
} from "@/lib/oddValues";
import { newOnceToken } from "@/lib/onceToken";
import type { Member } from "@/lib/roles";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { CLIENT_VER, getClient } from "@/lib/repo/masters";
import { getProject, NO_LINES, PROJECT_VER, requestSums, setProjectFlag } from "@/lib/repo/projects";
import type { TaxRule } from "@/lib/taxFormula";
import { getPayment, PAYMENT_BODY } from "@/lib/repo/payments";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { ROUND_FIELD } from "@/lib/round";
import { getSettings, settingsVer } from "@/lib/settings";
import { SECTION_KEYS } from "@/lib/settingsRules";
import { verOf } from "@/lib/ver";
import { dropPayments } from "./dropPayments";

const rule = (id: string, mode: TaxRule["mode"], formula: string, name = id): TaxRule => ({ id, name, mode, formula });

describe("한 번 묻기", () => {
  it("본 글만 확인한 것이다. 글이 달라지면 다시 묻고, 묻는 칸이 없는 화면은 그대로 받는다", () => {
    expect(oddLeft(["가", "나"], oddMark(["가"]))).toEqual(["나"]);
    expect(oddLeft(["가"], "깨진 값")).toEqual(["가"]);
    const fd = new FormData();
    expect(() => askOdd(fd, ["가"])).not.toThrow();
    fd.set(ODD_OK, "");
    expect(() => askOdd(fd, [])).not.toThrow();
    expect(() => askOdd(fd, ["가"])).toThrow("가\n확인한 뒤");
    fd.set(ODD_OK, oddMark(["가"]));
    expect(() => askOdd(fd, ["가"])).not.toThrow();
  });
  it("세금 계산식: 지급액이 공급가의 절반보다 작거나 1.5배보다 클 때만, 바꾼 식만 묻는다", () => {
    expect(askTaxRules([rule("사업소득", "pay", "공급가 * 97.8")])).toEqual(["「사업소득」: 공급가 1,000,000원이면 지급액 97,800,000원입니다."]);
    expect(askTaxRules([rule("a", "pay", "공급가 * 0.978"), rule("b", "add", "반올림(공급가 * 10%)"), rule("c", "none", ""), rule("d", "pay", "공급가 * 0.5"), rule("e", "add", "공급가 * 0.5")])).toEqual([]);
    expect(askTaxRules([rule("a", "sub", "공급가 * 0.6")])).toEqual(["「a」: 공급가 1,000,000원이면 지급액 400,000원입니다."]);
    const odd = rule("a", "pay", "공급가 * 97.8");
    expect(askTaxRules([{ ...odd, name: "새 이름" }], [odd])).toEqual([]);
    expect(askTaxRules([{ ...odd, off: true }])).toEqual([]);
  });
  it("행사일: 올해와 2년 넘게 차이 날 때, 바꾼 날짜만 묻는다", () => {
    expect(askEventYear("2060.05.01", "", 2027)).toEqual(["행사일이 2060년입니다. 맞습니까?"]);
    expect(askEventYear("2029-01-01", "2029-12-31", 2027)).toEqual([]);
    expect(askEventYear("2025.01.01", "", 2027)).toEqual([]);
    expect(askEventYear("2024.12.31", "2024.12.31", 2027)).toEqual(["행사일이 2024년입니다. 맞습니까?"]);
    expect(askEventYear("2027.01.01", "2037.01.02", 2027)).toEqual(["행사 종료일이 2037년입니다. 맞습니까?"]);
    expect(askEventYear("2020.03.02", "", 2027, { start: "2020-03-01", end: "" })).toEqual([]);
    expect(askEventYear("", "", 2027)).toEqual([]);
  });
  it("지급예정일: 관리팀 승인 때 비어 있으면 묻는다", () => {
    expect(askNoDue("adminApprove", "")).toEqual(["지급예정일이 비어 있습니다."]);
    expect([askNoDue("adminApprove", "2027-02-01"), askNoDue("leaderApprove", null), askNoDue("ceoApprove", null)]).toEqual([[], [], []]);
  });
});

describe("막는 것과 보이는 것", () => {
  it("세금 구분을 고르지 않으면 알린다", () => expect([taxPickProblem(" "), taxPickProblem("없음")]).toEqual(["세금 구분을 선택해 주세요.", ""]));
  it("발행일이 빈 계산서: 새로 적은 것만. 이미 빈 채 저장된 금액은 그 개수만큼 둔다", () => {
    const saved = [{ money: "1,000", date: "" }, { money: "2,000", date: "2026.01.01" }];
    expect(invoiceDateMissing([{ money: "1000", date: "" }, { money: "2,000", date: "" }, { money: "1,000", date: "" }, { money: "", date: "" }, { money: "5", date: "2026-01-01" }, { money: "6", date: "", raw: "6월말" }], saved)).toEqual([1, 2]);
  });
  it("리저브로 전환할 금액이 어떻게 나뉘는지와 넘침", () => {
    expect(cutSplit(30000000, 5000000)).toEqual({ left: 25000000, text: "프로젝트 25,000,000원 · 리저브 5,000,000원", problem: "" });
    expect(cutSplit(30000000, 30000000).problem).toBe("");
    expect(cutSplit(30000000, 30000001)).toMatchObject({ text: "", problem: "리저브로 전환할 금액(30,000,001원)이 계산서 금액(30,000,000원)보다 큽니다." });
  });
  it("클라이언트 코드: 새 코드는 영문·숫자·_·-, 저장된 코드는 그대로. 겹침은 대소문자를 가리지 않는다", () => {
    expect(["EXE_1-a", "한글", "A B", "A%"].map((c) => !!clientCodeProblem(c))).toEqual([false, true, true, true]);
    expect([clientCodeProblem("한글 코드 %", "한글 코드 %"), !!clientCodeProblem("한글2", "한글")]).toEqual(["", true]);
    const list = [{ code: "EXE", name: "예시전자" }];
    expect([clientCodeOwner(" exe", list)?.name, clientCodeOwner("EX", list), clientCodeOwner("", list), clientCodeOwner("exe", list, "EXE")]).toEqual(["예시전자", undefined, undefined, undefined]);
  });
  it("결재 중인 페이먼트의 금액이 지금 계산식과 다르면 지금 금액을 알린다", () => {
    const rules = [rule("biz", "pay", "공급가 * 0.978", "사업소득"), rule("vat", "add", "공급가 * 0.1", "부가세")];
    const at = (o: object) => nowFormulaPay({ rules, tax: "사업소득", supply: 4000000, pay: 3868000, done: false, ...o });
    expect(at({})).toBe(3912000);
    expect(nowFormulaText(3912000)).toBe("지금 계산식이면 3,912,000원");
    expect([at({ pay: 3912000 }), at({ pay: 3912001 }), at({ done: true }), at({ supply: null }), at({ tax: "모르는 구분" }), at({ tax: null, pay: 4000000 })]).toEqual([null, null, null, null, null, null]);
    expect(at({ tax: "부가세", pay: 4000000 })).toBe(4400000);
  });
});

const ID = `__o${process.pid}`, TEAM = `__o팀${process.pid}`;
const me = { neo_no: 0, neo_id: ID, neo_name: "기준관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null } as Member;
const lead = { ...me, neo_id: `${ID}l`, neo_name: "기준팀장", neo_team: "기획실", neo_subteam: TEAM, neo_manager: TEAM } as Member;
let up = false, pro = 0;
const run = async (f: () => Promise<unknown>) => {
  try { return JSON.stringify(await f()); } catch (e) { if (e instanceof Moved) return decodeURIComponent(e.url.replaceAll("+", " ")); throw e; }
};
const form = (v: Record<string, string>) => { const fd = new FormData(); for (const [k, x] of Object.entries({ _once: newOnceToken(), ...v })) fd.set(k, x); return fd; };
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  who.me = me;
  for (const m of [me, lead])
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  await makeClient(ID, "기준고객");
  pro = (await exec("INSERT INTO fone_project (project_name, writeid, client, client_kor, team, subteam, project_date, po_gbn, po_number, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo) VALUES (?, ?, ?, '기준고객', '기획실', ?, '2026.12.01', 'Y', 'PO-1', 'N', 'N', 'N', 'N')", [ID, ID, ID, TEAM])).insertId;
});
afterAll(async () => {
  if (up) {
    await dropPayments("pro_num = ?", [pro]);
    for (const t of ["QUOTATION_LINE", "app_approval_log", "app_invoice_extra", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
    await exec("DELETE FROM fone_client WHERE LEFT(partner_name, ?) = ?", [ID.length, ID]);
    await dropClient(ID);
    await exec("DELETE FROM fone_member WHERE neo_id IN (?, ?)", [me.neo_id, lead.neo_id]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ID]);
  }
  await pool().end();
});

describe("저장이 이 기준을 쓴다", () => {
  const save = async (v: Record<string, string>) => run(async () => saveProject(form({
    pro_num: String(pro), _ver: verOf(await getProject(pro), PROJECT_VER), client: ID, subteam: TEAM, projectname: ID, start_date: "2026-12-01", end_date: "", po_gbn: "Y", po_number: "PO-1", common_project: "team", ...v,
  })));
  const bill = { invoice_money: "25,300,000", invoice_date: "", invoice_raw: "", invoice_issuer: "", invoice_memo: "" };
  it("계산서 금액에 발행일이 없으면 저장하지 않는다. 이미 그렇게 저장된 것은 그대로 저장된다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await save(bill)).toContain("계산서 1번째 항목: 발행일을 선택해 주세요.");
    await exec("UPDATE fone_project SET invoice_money = '[\"25,300,000\"]', invoice_date = '[\"\"]', invoice_price = 25300000 WHERE pro_num = ?", [pro]);
    expect(await save({ ...bill, place: "바꿈" })).toContain("msg=");
  });
  it("행사일의 해가 멀면 묻고, 확인하면 저장한다", async (ctx) => {
    if (!up) return ctx.skip();
    const y = kstYear() + 3, far = { start_date: `${y}-05-01` };
    expect(await save({ ...far, [ODD_OK]: "" })).toContain(`행사일이 ${y}년입니다. 맞습니까?`);
    expect(await save({ ...far, [ODD_OK]: oddMark([`행사일이 ${y}년입니다. 맞습니까?`]) })).toContain("msg=");
    expect(await save({ start_date: "2026-12-01" })).toContain("msg=");
  });
  it("새 클라이언트 코드에 한글·빈칸이 있으면 저장하지 않는다. 예전 코드는 이름만 고칠 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = { partner_name: `${ID}새`, partner_id: "한글 코드" };
    expect(await run(() => saveClient(form(c)))).toContain("영문, 숫자, _, - 만");
    expect(await run(() => registerClient(form(c)))).toContain("영문, 숫자, _, - 만");
    const n = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${ID}옛`, `${ID} 옛`])).insertId;
    const edit = async (code: string) => run(async () => saveClient(form({ num: String(n), _ver: verOf(await getClient(n), CLIENT_VER), partner_name: `${ID}옛2`, partner_id: code })));
    expect(await edit(`${ID} 옛3`)).toContain("영문, 숫자, _, - 만");
    expect(await edit(`${ID} 옛`)).toContain("msg=저장했습니다");
    expect((await one<{ c: string }>("SELECT partner_id c FROM fone_client WHERE num = ?", [n]))!.c).toBe(`${ID} 옛`);
  });
  it("견적 항목이 없으면 승인요청을 막고, 하나라도 있으면 실행가가 비어도 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(setProjectFlag(pro, "manager", me)).rejects.toThrow(NO_LINES);
    expect((await requestSums([pro])).get(pro)).toEqual({ lines: 0, expect: 0, execute: 0, noExec: 0, noPay: 0 });
    const line = (e: number, x: number, s: string) => exec("INSERT INTO QUOTATION_LINE (pro_num, quo_expect, quo_execute, pay_status) VALUES (?, ?, ?, ?)", [pro, e, x, s]);
    await line(1000, 0, "페이먼트등록"); await line(2000, 1500, "페이먼트등록"); await line(0, -300, "조정");
    expect((await requestSums([pro])).get(pro)).toEqual({ lines: 3, expect: 3000, execute: 1200, noExec: 1, noPay: 1 });
    expect(await setProjectFlag(pro, "manager", me)).toBe(true);
  });
  it("세금 구분을 고르지 않은 페이먼트는 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const line = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_company, pay_status) VALUES (?, 1000, ?, '페이먼트등록')", [pro, `${ID}업체`])).insertId;
    const v = { num: "", pro_num: String(pro), line: String(line), bank: "신한은행", account_no: "110-111-111111", holder: "예금", supply: "1,000", tax: "", tax_amount: "", pay_money: "1,000", remark: "시험" };
    // 등록 업체가 아니면 그 앞에서 막히므로, 업체를 등록해 두고 본다
    const p = (await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, '')", [`${ID}업체`])).insertId;
    try {
      await savePartnerAccount(p, { bank: "신한은행", account: "110-111-111111", holder: "예금" });
      expect(await run(() => savePaymentAction(form(v)))).toContain("세금 구분을 선택해 주세요.");
    } finally {
      await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [p]);
      await exec("DELETE FROM fone_partners WHERE num = ?", [p]);
    }
  });
  it("관리팀 승인: 지급예정일이 비어 있으면 한 번 묻고, 「나중에 정하기」면 승인한다. 묻는 칸이 없는 지금 화면은 그대로 승인한다", async (ctx) => {
    if (!up) return ctx.skip();
    const make = async () => {
      const line = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_company, pay_status) VALUES (?, 1000, '업체', '페이먼트등록')", [pro])).insertId;
      const n = (await exec(
      `INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, paywrite_name, pay_money, pay_account, remark, com_name, tax, app_date, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
       VALUES (?, ?, 'x', '1,000', '신한은행 110-111-111111 예금', '시험', '업체', '없음', '2026-12-28 09:00:00', 'Y', 'N', 'N', 'N')`, [pro, lead.neo_id])).insertId;
      await setPaymentLines(n, [line], pool());
      return n;
    };
    const send = async (n: number, v: Record<string, string>) => {
      const p = (await getPayment(n))!;
      return run(() => decidePayment(form({ num: String(n), action: "adminApprove", back: "/payments", _seen: verOf(p, PAYMENT_BODY), [ROUND_FIELD]: String(p.round), ...v })));
    };
    const ok = async (n: number) => (await one<{ a: string }>("SELECT REQ_ADMIN a FROM QUOTATION_PAYMENT WHERE num = ?", [n]))!.a;
    const a = await make(), b = await make();
    expect(await send(a, { [ODD_OK]: "" })).toContain("지급예정일이 비어 있습니다.");
    expect(await ok(a)).toBe("N");
    expect(await send(a, { [ODD_OK]: oddMark(askNoDue("adminApprove", "")) })).toContain("msg=");
    expect(await ok(a)).toBe("Y");
    await send(b, {});
    expect(await ok(b)).toBe("Y");
  });
  it("세금 계산식 저장: 이상한 식이면 저장하지 않고 셈한 금액을 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const st = await getSettings(), rules = [...st.taxRules.filter((x) => !x.off), { id: "", name: "__o구분", mode: "pay", formula: "공급가 * 97.8" }];
    const v = { section: "payment", _ver: settingsVer(st, SECTION_KEYS.payment), taxRules: JSON.stringify(rules), payDateReasons: st.payDateReasons.join("\n"), rejectReasons: st.rejectReasons.join("\n"), [ODD_OK]: "" };
    expect(await run(() => saveSettingsAction(form(v)))).toContain("「__o구분」: 공급가 1,000,000원이면 지급액 97,800,000원입니다.");
    expect((await getSettings()).taxRules.some((x) => x.name === "__o구분")).toBe(false);
  });
});
