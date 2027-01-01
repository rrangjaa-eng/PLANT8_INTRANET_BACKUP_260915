/**
 * 프로젝트 이월·지급예정일·회계 원장 대조표.
 * 앞쪽은 계산 규칙(DB 없음), 뒤쪽은 로컬 DB로 저장·목록·정리를 끝까지 돌려 본다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { dropClient, makeClient } from "./clientFixture";

import { advanceFlags, advanceOf, carryGap, issuedThrough, ledgerCalc, salesByBasis, toInvoices, yearOfDate } from "@/lib/carryRules";
import { leadingAmount } from "@/lib/money";
import { signedAmount } from "@/lib/money";
import { listCode } from "@/lib/projectCode";
import { exec, one, pool } from "@/lib/db";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import type { Member } from "@/lib/roles";
import { deleteProject, insertProject, listProjects, projectYears } from "@/lib/repo/projects";
import { getCarry, listCarry, projectYearOf, setCarry, setKept, withCarry } from "@/lib/repo/carry";
import { issuedOutside, deleteLedger, findForLedger, GAP_SORT, getLedger, listBasis, listLedger, MISMATCH_SORT, saveLedger } from "@/lib/repo/ledger";
import { sortList } from "@/lib/sort";
import { dueOf, saveDue } from "@/lib/repo/paymentDue";
import { applyPaymentAction, getPayment as getPay, PAYMENT_BODY, deletePayment, PAYMENT_DELETE_VER, listPayments, saveDueChecked } from "@/lib/repo/payments";
import { ACTOR_CHANGED } from "@/lib/audit";
import { dueSeenOf } from "@/lib/round";
import { verOf } from "@/lib/ver";
/** 화면을 막 새로 연 사람이 이 날짜를 골라 보낸 것 */
const askDue = async (iso: string) => {
  const p = (await getPay(pay))!;
  return { iso, seen: dueSeenOf(p), shown: p.due_date ?? "" };
};
/** 화면에서 삭제 단추를 누른 것처럼, 지금 내용의 지문(_ver)과 함께 지운다 */
const delPayment = async (n: number, me: Member) => deletePayment(n, me, verOf(await getPay(n), PAYMENT_DELETE_VER), "0:0");
/** 결재자가 화면에서 본 내용의 지문(승인 단추가 보내는 _seen 과 같은 값) */
const seenOf = async (n: number) => verOf(await getPay(n), PAYMENT_BODY);

describe("이월 규칙", () => {
  it("계산서 금액은 맨 앞 숫자만, 발행일의 해는 날짜 꼴일 때만 읽는다", () => {
    expect(leadingAmount("28,999,000 (카걸)")).toBe(28999000);
    expect(leadingAmount("-12,210,000")).toBe(-12210000);
    expect(leadingAmount("메모만")).toBe(0);
    expect(yearOfDate("2025-12-24")).toBe(2025);
    expect(yearOfDate("2026.1.5")).toBe(2026);
    expect(yearOfDate("")).toBeNull();
    expect(yearOfDate("12월 말")).toBeNull();
    expect(toInvoices([{ money: "", date: "2026-01-01" }, { money: "1,000", date: " 2026-01-02 " }])).toEqual([{ amount: 1000, date: "2026-01-02", year: 2026 }]);
  });

  it("선수금 = 이월된 해보다 앞서 발행한 계산서. 발행일이 없으면 행사한 해에 발행한 것으로 본다", () => {
    const inv = [{ money: "70,000,000", date: "2026-12-20" }, { money: "30,000,000", date: "2027-02-10" }, { money: "5,000,000", date: "" }];
    expect(advanceOf(inv, 2027, 2026)).toBe(75000000);
    expect(advanceOf(inv, 2027, 2027)).toBe(70000000);
    expect(advanceOf([], 2027, 2026)).toBe(0);
  });

  it("줄마다 선수금 표시와 선수금 합이 같은 판단이다", () => {
    // 2027년으로 이월된 2026년 행사: 발행일 없는 줄도 행사한 해 발행이라 선수금. 금액 0 줄은 아니다
    const inv = [{ money: "5,000,000", date: "2026-11-02" }, { money: "3,000,000", date: "" }, { money: "0", date: "2026-10-01" }, { money: "2,000,000", date: "2027-01-05" }, { money: "메모만", date: "" }];
    expect(advanceFlags(inv, 2027, 2026)).toEqual([true, true, false, false, false]);
    expect(advanceOf(inv, 2027, 2026)).toBe(8_000_000);
    // 여러 모양에서 합 = 표시된 줄 금액 합
    const shapes = [inv, [], [{ money: "-1,000", date: "2025.12.31" }, { money: "1,000(메모)", date: "2026-1-2" }], [{ money: "7", date: "12월 말" }]];
    for (const raw of shapes)
      for (const [to, ev] of [[2027, 2026], [2027, 2027], [2028, 2026], [2027, null]] as [number, number | null][]) {
        const f = advanceFlags(raw, to, ev);
        expect(f.length).toBe(raw.length);
        expect(advanceOf(raw, to, ev)).toBe(raw.reduce((s, r, i) => (f[i] ? s + leadingAmount(r.money) : s), 0));
      }
  });

  it("덜 발행된 금액과 까닭은 그 해 말까지 발행 기준 하나", () => {
    const one = (expect: number, money: string, year: number | null) => carryGap(expect, money ? [{ money, date: "2026-05-01" }] : [], year, 2026, []);
    expect(one(100, "", 2026)).toEqual({ issued: 0, left: 100, reason: "계산서 미발행" });
    expect(one(100, "40", 2026)).toEqual({ issued: 40, left: 60, reason: "계산서 일부 미발행" });
    expect(one(100, "100", 2026).reason).toBe("");
    expect(one(100, "120", 2026)).toEqual({ issued: 120, left: -20, reason: "" });
    expect(one(0, "", 2026).reason).toBe("");
    // 보고서 예: 견적 10,000,000, 2026.12 6,000,000 · 2027.01 4,000,000 인 2026년 행사 → 수정 화면도 이월 후보도 「남음 4,000,000」
    const inv = [{ money: "6,000,000", date: "2026-12-10" }, { money: "4,000,000", date: "2027-01-10" }];
    expect(carryGap(10_000_000, inv, 2026, 2026, [])).toEqual({ issued: 6_000_000, left: 4_000_000, reason: "계산서 일부 미발행" });
    // 2027년으로 이월했으면 2027년 말까지 센다
    expect(carryGap(10_000_000, inv, 2027, 2026, [])).toEqual({ issued: 10_000_000, left: 0, reason: "" });
    // 해를 모르는 프로젝트는 전체
    expect(carryGap(10_000_000, inv, null, null, []).issued).toBe(10_000_000);
  });

  it("차이 표기", () => {
    expect(signedAmount(0)).toBe("0");
    expect(signedAmount(-12210000)).toBe("−12,210,000");
    expect(signedAmount(70000000)).toBe("+70,000,000");
  });

  it("목록 번호: 행사명 앞 [번호]", () => {
    expect(listCode("[26003] 행사")).toEqual({ code: "26003", rest: "행사" });
    expect(listCode("[089]행사").code).toBe("089");
    expect(listCode("행사").code).toBe("");
  });
});

describe("회계 원장 대조표 한 줄", () => {
  const base = { year: 2026, projYear: 2026, eventYear: 2026, carried: false, execute: 60000000 };

  it("회계 원장 칸이 비면 차이도 비고, 같으면 이유가 없다", () => {
    const inv = [{ money: "100,000,000", date: "2026-03-02" }];
    const a = ledgerCalc({ ...base, invoices: inv, sales: null, cost: null });
    expect([a.sysSales, a.sysCost, a.salesDiff, a.costDiff, a.reasons.length]).toEqual([100000000, 60000000, null, null, 0]);
    const b = ledgerCalc({ ...base, invoices: inv, sales: 100000000, cost: 58000000 });
    expect([b.salesDiff, b.costDiff, b.reasons.length]).toEqual([0, -2000000, 0]);
  });

  it("[26003] 꼴: 올해 프로젝트인데 일부를 작년에 먼저 발행 → 「작년 선발행」으로 다 설명된다", () => {
    const inv = [{ money: "12,210,000", date: "2025-12-24" }, { money: "20,000,000", date: "2026-02-10" }];
    const c = ledgerCalc({ ...base, invoices: inv, sales: 20000000, cost: null });
    expect(c.salesDiff).toBe(-12210000);
    expect(c.reasons).toEqual([{ label: "작년 선발행", detail: "2025.12.24 12,210,000" }]);
  });

  it("[089] 꼴: 작년 프로젝트의 계산서를 올해 발행 → 시스템 0, 「작년 행사, 올해 발행」", () => {
    const inv = [{ money: "8,800,000", date: "2026-01-15" }];
    const c = ledgerCalc({ ...base, projYear: 2025, eventYear: 2025, invoices: inv, sales: 8800000, cost: null });
    expect([c.own, c.sysSales, c.sysCost, c.salesDiff]).toEqual([false, 0, 0, 8800000]);
    expect(c.reasons).toEqual([{ label: "작년 행사, 올해 발행", detail: "2026.01.15 8,800,000" }]);
  });

  it("이월된 프로젝트(2026 행사 → 2027): 2026 대조표에서는 「이월한 프로젝트, 올해 발행(선수금)」, 2027 대조표에서는 선수금만큼 차이", () => {
    const inv = [{ money: "70,000,000", date: "2026-12-20" }, { money: "30,000,000", date: "2027-02-10" }];
    const y26 = ledgerCalc({ ...base, projYear: 2027, carried: true, invoices: inv, sales: 70000000, cost: null });
    expect([y26.sysSales, y26.salesDiff]).toEqual([0, 70000000]);
    expect(y26.reasons).toEqual([{ label: "이월한 프로젝트, 올해 발행(선수금)", detail: "2026.12.20 70,000,000" }]);
    // 이월이 아니라 행사 자체가 내년인 프로젝트의 선발행
    const pre = ledgerCalc({ ...base, projYear: 2027, eventYear: 2027, invoices: inv, sales: 70000000, cost: null });
    expect(pre.reasons[0].label).toBe("내년 행사, 올해 선발행");
    // 2027: 회계 원장이 선수금을 매출로 돌려 1억을 잡으면 차이 0
    const same = ledgerCalc({ ...base, year: 2027, projYear: 2027, carried: true, invoices: inv, sales: 100000000, cost: null });
    expect([same.sysSales, same.salesDiff, same.reasons.length]).toEqual([100000000, 0, 0]);
    // 2027: 회계 원장에 올해 발행분 3천만만 있으면 선수금 7천만이 원인 미확인 차이로 남는다
    const part = ledgerCalc({ ...base, year: 2027, projYear: 2027, carried: true, invoices: inv, sales: 30000000, cost: null });
    expect(part.salesDiff).toBe(-70000000);
    expect(part.reasons).toEqual([{ label: "이월 전 발행(선수금) 미반영", detail: "2026.12.20 70,000,000" }]);
  });

  it("합계 차이가 0이어도 발행 연도별로 맞지 않으면 이유를 보여 준다", () => {
    const inv = [{ money: "12,210,000", date: "2025-12-24" }, { money: "20,000,000", date: "2026-02-10" }];
    const c = ledgerCalc({ ...base, invoices: inv, sales: 32210000, cost: null });
    expect(c.salesDiff).toBe(0);
    expect(c.reasons).toEqual([{ label: "작년 선발행", detail: "2025.12.24 12,210,000" }, { label: "원인 미확인 차이", detail: "+12,210,000" }]);
  });

  it("그 해 말까지 발행한 계산서만 센다", () => {
    const inv = [{ money: "70,000,000", date: "2026-12-20" }, { money: "30,000,000", date: "2027-01-10" }, { money: "1,000,000", date: "" }];
    expect(issuedThrough(inv, 2026, 2026)).toBe(71000000);
    expect(issuedThrough(inv, 2027, 2026)).toBe(101000000);
  });

  it("다음 해 발행, 발행일 없음, 원인 미확인 차이", () => {
    const next = ledgerCalc({ ...base, invoices: [{ money: "10,000,000", date: "2026-11-01" }, { money: "5,000,000", date: "2027-01-05" }], sales: 10000000, cost: null });
    expect(next.reasons).toEqual([{ label: "다음 해 발행", detail: "2027.01.05 5,000,000" }]);
    const odd = ledgerCalc({ ...base, invoices: [{ money: "10,000,000", date: "" }], sales: 7000000, cost: null });
    expect(odd.reasons.map((r) => r.label)).toEqual(["발행일 없음", "원인 미확인 차이"]);
    expect(odd.reasons[1].detail).toBe("−3,000,000");
  });
});

const admin: Member = { neo_no: 0, neo_id: "__t_admin", neo_name: "테스트관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const TAG = "__이월테스트";
let up = false;
let pro = 0;
let pay = 0;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  // 결재·저장은 잠근 뒤 직원 표의 지금 역할로 다시 본다(projects.actingMember): 누르는 사람이 직원 표에 있어야 한다
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [admin.neo_id, admin.neo_name, admin.neo_team, admin.neo_subteam, admin.neo_manager]);
});
afterAll(async () => {
  if (up) await dropClient("__tc");
  if (up) {
    if (pay) await delPayment(pay, admin);
    await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
    if (pro) {
      await dropPayments("pro_num = ?", [pro]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
      await deleteProject(pro);
    }
  }
  await pool().end();
});

describe("이월·대조표·지급예정일 저장 (로컬 DB)", () => {
  it("이월하면 다음 해 목록으로 옮겨지고, 되돌리면 돌아온다. 번호와 행사일은 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    await makeClient("__tc", "테스트고객");
    const made = await insertProject(
      { client: "__tc", client_kor: "테스트고객", client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 0, start_date: "2026.11.10", end_date: "", project_place: "", project_target: "", project_name: TAG, po_gbn: "N", po_number: "", description: "", common_project: "team" },
      admin.neo_id, null, "2026-11-01 09:00:00",
    );
    pro = made.id;
    // 준비가 실패하면 시험도 실패한다(실패를 삼키면 다른 까닭으로 통과할 수 있다)
    await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_expect, quo_execute) VALUES (?, 1000000, 600000)", [pro]);
    const inList = async (y: number) => (await listProjects({ gyear: String(y), search: TAG }, admin, 0, 50)).list.find((r) => r.pro_num === pro);

    expect(await projectYearOf(pro)).toBe(2026);
    expect((await inList(2026))?.carry_year ?? null).toBeNull();
    expect(await inList(2027)).toBeUndefined();

    await setKept(pro, 2026, admin);
    expect((await getCarry(pro))?.kept_year).toBe(2026);

    await setCarry(pro, 2027, admin);
    const c = await getCarry(pro);
    expect([c?.to_year, c?.kept_year]).toEqual([2027, null]);
    expect(await projectYearOf(pro)).toBe(2027);
    expect(await inList(2026)).toBeUndefined();
    const moved = await inList(2027);
    expect(moved?.carry_year).toBe(2027);
    expect(moved?.project_name).toContain(made.code); // 번호 그대로
    expect(String(moved?.project_edate)).toContain("2026"); // 행사일 그대로
    expect((await listCarry(2026)).find((r) => r.pro_num === pro)?.to_year).toBe(2027);
    expect(await projectYears(2026)).toContain("2027");

    await setCarry(pro, null, admin);
    expect(await projectYearOf(pro)).toBe(2026);
    expect((await inList(2026))?.pro_num).toBe(pro);
  });

  it("이월은 프로젝트를 잠근 뒤 읽는다: 앞 사람이 확정하는 동안 기다렸다가 그 결과를 본다 (1차 검토 13)", async (ctx) => {
    if (!up || !pro) return ctx.skip();
    let go!: () => void, inside!: () => void;
    const gate = new Promise<void>((r) => (go = r)), entered = new Promise<void>((r) => (inside = r));
    const first = withCarry(pro, async (c, now) => {
      inside();
      await gate;
      await setCarry(pro, (now.year ?? 0) + 1, admin, c);
      return now.year;
    });
    await entered;
    let settled = false;
    const second = withCarry(pro, async (_c, now) => now.year).then((y) => ((settled = true), y));
    await new Promise((r) => setTimeout(r, 200));
    expect(settled).toBe(false);
    go();
    expect([await first, await second]).toEqual([2026, 2027]);
    await setCarry(pro, null, admin);
    await expect(withCarry(999999999, async () => 1)).rejects.toThrow(/삭제된 프로젝트/);
  });

  it("대조표는 그 해 프로젝트를 모두 내고(입력 전에는 빈 줄), 찾기에는 다른 연도 프로젝트만 나온다", async (ctx) => {
    if (!up || !pro) return ctx.skip();
    const at = async (y: number) => (await listLedger(y, TAG)).find((r) => r.pro_num === pro);
    const found = async (y: number) => (await findForLedger(y, TAG)).some((r) => r.pro_num === pro);
    expect(await at(2026)).toMatchObject({ entered: 0, sales: null, cost: null, memo: "" });
    expect(await found(2026)).toBe(false);
    await saveLedger(2026, pro, { sales: 1500000, cost: null, memo: "" }, admin);
    const row = await at(2026);
    expect([row?.entered, Number(row?.sales), row?.cost]).toEqual([1, 1500000, null]);
    // 다른 해 대조표에는 추가했을 때만 나온다
    expect(await at(2027)).toBeUndefined();
    expect(await found(2027)).toBe(true);
    await saveLedger(2027, pro, { sales: 1, cost: null, memo: "" }, admin);
    expect((await at(2027))?.entered).toBe(1);
    expect(await found(2027)).toBe(false);
    await deleteLedger(2027, pro);
    await saveLedger(2026, pro, { sales: -200000, cost: 0, memo: "메모" }, admin);
    const v = await getLedger(2026, pro);
    expect([Number(v?.sales), Number(v?.cost), v?.memo]).toEqual([-200000, 0, "메모"]);
    await deleteLedger(2026, pro);
    expect(await getLedger(2026, pro)).toBeUndefined();
  });

  it("지급예정일 저장·비우기·정렬, 지급요청서를 지우면 함께 지워진다", async (ctx) => {
    if (!up || !pro) return ctx.skip();
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid, REQ_ADMIN) VALUES (?, '0', ?, '1000', ?, 'Y')", [pro, TAG, admin.neo_id]);
    pay = Number((r as { insertId: number }).insertId);
    expect(await dueOf(pay)).toBe("");
    await saveDue(pay, "2099-12-31", admin);
    expect(await dueOf(pay)).toBe("2099-12-31");
    const top = (await listPayments({}, admin, 0, 5, { key: "due", dir: "desc" })).list[0];
    expect([top.num, top.due_date]).toEqual([pay, "2099-12-31"]);
    await saveDue(pay, "", admin);
    expect(await dueOf(pay)).toBe("");
    // 이월하면 지급요청도 이월된 해의 목록으로 옮겨지고, 되돌리면 돌아온다
    const has = async (y: number) => (await listPayments({ gyear: String(y), pro_num: String(pro) }, admin, 0, 50)).list.some((x) => x.num === pay);
    expect([await has(2026), await has(2027)]).toEqual([true, false]);
    await setCarry(pro, 2027, admin);
    expect([await has(2026), await has(2027)]).toEqual([false, true]);
    await setCarry(pro, null, admin);
    expect([await has(2026), await has(2027)]).toEqual([true, false]);
    await saveDue(pay, "2099-12-31", admin);
    await delPayment(pay, admin);
    expect(await one("SELECT pay_num FROM app_payment_due WHERE pay_num = ?", [pay])).toBeUndefined();
    pay = 0;
  });

  it("지급예정일만 따로 저장: 승인요청 뒤부터, 반려되면 지워지고 그 뒤로는 저장되지 않는다 (사용자 요청 2026-11-26)", async (ctx) => {
    if (!up || !pro) return ctx.skip();
    // 임시저장(승인요청 전): 저장할 수 없다
    // 등록자는 다른 사람 (관리팀은 자기 건을 승인하지 못함)
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '0', ?, '1000', ?, 'N', 'N', 'N', 'N')", [pro, TAG, "__t_other"]);
    pay = Number((r as { insertId: number }).insertId);
    await setPaymentLines(pay, [(await exec("INSERT INTO QUOTATION_LINE (pro_num) VALUES (?)", [pro])).insertId], pool());
    expect(await saveDueChecked(pay, await askDue("2099-12-01"), admin)).toBeNull();
    expect(await dueOf(pay)).toBe("");
    // 승인요청이 올라오면 관리팀 승인 전에도 저장·고치기·비우기
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y' WHERE num = ?", [pay]);
    expect(await saveDueChecked(pay, await askDue("2099-12-01"), admin)).toMatchObject({ before: "" });
    expect(await saveDueChecked(pay, await askDue("2099-12-05"), admin)).toMatchObject({ before: "2099-12-01" });
    expect(await dueOf(pay)).toBe("2099-12-05");
    // 관리팀이 아니면 저장되지 않는다. 화면을 연 뒤 관리팀이 아니게 된 사람도 막는다
    expect(await saveDueChecked(pay, await askDue("2099-12-09"), { ...admin, neo_team: "기획", neo_subteam: "기획1팀" })).toBeNull();
    const me = { ...admin, neo_no: (await one<{ n: number }>("SELECT neo_no n FROM fone_member WHERE neo_id = ?", [admin.neo_id]))!.n };
    const team = (t: string, s: string) => exec("UPDATE fone_member SET neo_team = ?, neo_subteam = ? WHERE neo_id = ?", [t, s, admin.neo_id]);
    await team("기획실", "기획1팀");
    try {
      await expect(saveDueChecked(pay, await askDue("2099-12-09"), me)).rejects.toThrow(ACTOR_CHANGED);
    } finally {
      await team("경영관리", "관리팀");
    }
    expect(await dueOf(pay)).toBe("2099-12-05");
    // 반려되면 미리 저장한 날짜도 지워지고, 반려 상태에서는 다시 저장되지 않는다
    expect(await applyPaymentAction(pay, "adminReject", admin, "테스트", "")).not.toBeNull();
    expect(await dueOf(pay)).toBe("");
    expect(await saveDueChecked(pay, await askDue("2099-12-05"), admin)).toBeNull();
    // 다시 올라와 관리팀이 승인한 뒤에도 고칠 수 있다
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'Y' WHERE num = ?", [pay]);
    expect(await saveDueChecked(pay, await askDue("2099-12-07"), admin)).toMatchObject({ before: "" });
    expect(await applyPaymentAction(pay, "adminApprove", admin, "", await seenOf(pay))).not.toBeNull();
    expect(await dueOf(pay)).toBe("2099-12-07");
    expect(await saveDueChecked(pay, await askDue(""), admin)).toMatchObject({ before: "2099-12-07" });
    expect(await dueOf(pay)).toBe("");
    // 승인과 함께 보낸 지급예정일은 승인과 같은 트랜잭션에서 저장된다
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_ADMIN = 'N' WHERE num = ?", [pay]);
    const withDue = await applyPaymentAction(pay, "adminApprove", admin, "", await seenOf(pay), await askDue("2099-12-11"));
    expect(withDue?.dueBefore).toBe("");
    expect(await dueOf(pay)).toBe("2099-12-11");
    const old = dueSeenOf({ round: (await getPay(pay))!.round, due_date: "2099-12-07" });
    // 옛 화면(저장된 날짜 12-07)에서 칸을 안 고치고 누르면 새 날짜를 두고, 고쳤으면 저장하지 않는다 (1차 검토 6)
    expect(await saveDueChecked(pay, { iso: "2099-12-07", seen: old, shown: "2099-12-07" }, admin)).toEqual({ before: "2099-12-11", after: "2099-12-11", kept: true });
    await expect(saveDueChecked(pay, { iso: "2099-12-20", seen: old, shown: "2099-12-07" }, admin)).rejects.toThrow(/그사이 지급예정일이 .*바뀌었습니다/);
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_ADMIN = 'N' WHERE num = ?", [pay]);
    await expect(applyPaymentAction(pay, "adminApprove", admin, "", await seenOf(pay), { iso: "2099-12-20", seen: old, shown: "2099-12-07" })).rejects.toThrow(/그사이 지급예정일이 .*바뀌었습니다/);
    expect((await getPay(pay))?.REQ_ADMIN).toBe("N"); // 승인도 함께 되돌려진다
    expect((await applyPaymentAction(pay, "adminApprove", admin, "", await seenOf(pay), { iso: "2099-12-07", seen: old, shown: "2099-12-07" }))?.dueAfter).toBe("2099-12-11");
    expect(await dueOf(pay)).toBe("2099-12-11");
    await delPayment(pay, admin);
    pay = 0;
  });

  it("프로젝트를 지우면 이월·대조표 기록도 함께 지워진다", async (ctx) => {
    if (!up || !pro) return ctx.skip();
    await setCarry(pro, 2027, admin);
    await saveLedger(2027, pro, { sales: 1, cost: 1, memo: "" }, admin);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    await deleteProject(pro);
    expect(await getCarry(pro)).toBeUndefined();
    expect(await getLedger(2027, pro)).toBeUndefined();
    pro = 0;
  });
});

describe("두 기준 매출 합계", () => {
  const P = (pro_num: number, projYear: number | null, eventYear: number | null, inv: [string, string][], invoiceTotal?: number) => ({
    pro_num, name: `[${pro_num}] 시험`, projYear, eventYear,
    invoices: inv.map(([money, date]) => ({ money, date })),
    storedTotal: invoiceTotal ?? inv.reduce((s, [m]) => s + leadingAmount(m), 0),
  });

  it("행사일 기준은 그 해 프로젝트의 계산서 합계, 발행일 기준은 그 해에 발행한 계산서만. 차이는 묶음의 합과 같다", () => {
    const s = salesByBasis(2026, [
      P(1, 2026, 2026, [["100", "2026-03-02"]]),
      P(2, 2026, 2026, [["30", "2025-12-24"], ["70", "2026-02-10"]]), // 작년 선발행
      P(3, 2026, 2026, [["50", "2026-11-01"], ["20", "2027-01-05"]]), // 다음 해 발행
      P(4, 2025, 2025, [["8", "2026-01-15"], ["2", "2025-12-01"]]), // 작년 행사, 올해 발행
      P(5, 2027, 2026, [["40", "2026-12-20"], ["60", "2027-02-10"]]), // 2027로 이월, 올해 발행분
      P(6, 2027, 2027, [["9", "2027-03-01"]]), // 상관없는 프로젝트
    ]);
    expect([s.event, s.eventCount, s.issue, s.issueCount]).toEqual([270, 3, 268, 5]);
    expect(s.gaps.map((g) => [g.pro_num, g.label, g.effect])).toEqual([
      [5, "다른 해 프로젝트, 올해 발행", 40],
      [2, "이전 해 발행", -30],
      [3, "다음 해 발행", -20],
      [4, "다른 해 프로젝트, 올해 발행", 8],
    ]);
    expect(s.gaps.reduce((a, g) => a + g.effect, 0)).toBe(s.issue - s.event);
    expect([s.undated, s.rounding]).toEqual([0, 0]);
  });

  it("발행일이 없는 계산서는 행사한 해에 발행한 것으로 보고 건수를 알린다. 저장된 합계와 줄 합이 다르면 그 차이를 알리되 매출은 줄로 센다", () => {
    const s = salesByBasis(2026, [
      P(1, 2026, 2026, [["100", ""], ["5", "12월 말"]], 104), // 합계가 1 다르게 저장됨
      P(2, 2027, 2026, [["40", ""]]), // 이월된 프로젝트의 날짜 없는 계산서 = 행사한 2026년 발행
      P(3, 2026, 2025, [["7", ""]]), // 2025 행사가 2026으로 이월된 꼴: 2025년 발행으로 본다
    ]);
    // 행사일 기준도 발행일 기준과 같은 줄을 센다: 105 + 7 (저장된 합계 104 가 아니다)
    expect([s.event, s.issue, s.undated, s.rounding]).toEqual([112, 145, 4, 1]);
    expect(s.mismatches.map((m) => [m.pro_num, m.lines, m.total])).toEqual([[1, 105, 104]]);
    // 두 기준의 차이는 차이 묶음만으로 다 설명된다 (합계 칸 차이가 끼어들지 않는다)
    expect(s.gaps.reduce((a, g) => a + g.effect, 0)).toBe(s.issue - s.event);
  });

  it("두 표 모두 모든 칸으로 정렬한다. 빈 값은 늘 맨 뒤, 정렬이 없으면 금액이 큰 차이부터", () => {
    const named = (p: ReturnType<typeof P>, name: string) => ({ ...p, name });
    const s = salesByBasis(2026, [
      named(P(1, 2026, 2026, [["30", "2027-02-10"], ["10", "2027-01-05"]], 41), "[26010] 나 행사"),
      named(P(2, 2026, 2026, [["70", "2025-12-24"]], 60), "[26002] 다 행사"),
      named(P(3, 2027, 2026, [["50", ""]]), "가 행사"), // 번호도 발행일도 없음
    ]);
    const gaps = (key: string, dir: "asc" | "desc") => sortList(s.gaps, { key, dir }, GAP_SORT).map((g) => g.pro_num);
    expect(sortList(s.gaps, undefined, GAP_SORT).map((g) => g.pro_num)).toEqual([2, 3, 1]);
    expect(Object.fromEntries(Object.keys(GAP_SORT).map((k) => [k, [gaps(k, "asc"), gaps(k, "desc")]]))).toEqual({
      code: [[2, 1, 3], [1, 2, 3]],
      name: [[3, 1, 2], [2, 1, 3]],
      year: [[2, 1, 3], [3, 2, 1]],
      kind: [[3, 1, 2], [2, 1, 3]],
      issued: [[2, 1, 3], [1, 2, 3]],
      effect: [[2, 1, 3], [3, 1, 2]],
    });
    expect(s.gaps.find((g) => g.pro_num === 1)?.firstIssued).toBe("2027.01.05"); // 적은 차례가 아니라 가장 이른 날
    // 발행일은 글자가 아니라 날짜로 견준다: 한 자리 달·다른 구분자도 제 차례, 날짜로 읽을 수 없는 옛 글은 발행일이 없는 것과 같다
    const d = salesByBasis(2025, [
      P(1, 2026, 2025, [["1", "2025-10-01"], ["1", "2025.2.01"]]), P(2, 2026, 2025, [["3", "2025/9/5"]]), P(3, 2026, 2025, [["4", "6월 중"]]),
    ]).gaps;
    expect(Object.fromEntries(d.map((g) => [g.pro_num, g.firstIssued]))).toEqual({ 1: "2025.02.01", 2: "2025.09.05", 3: null });
    for (const [dir, want] of [["asc", [1, 2, 3]], ["desc", [2, 1, 3]]] as const) expect(sortList(d, { key: "issued", dir }, GAP_SORT).map((g) => g.pro_num)).toEqual(want);
    const mis = (key: string, dir: "asc" | "desc") => sortList(s.mismatches, { key, dir }, MISMATCH_SORT).map((m) => m.pro_num);
    expect(Object.fromEntries(Object.keys(MISMATCH_SORT).map((k) => [k, [mis(k, "asc"), mis(k, "desc")]]))).toEqual({
      m_code: [[2, 1], [1, 2]],
      m_name: [[1, 2], [2, 1]],
      m_lines: [[1, 2], [2, 1]],
      m_total: [[1, 2], [2, 1]],
      m_diff: [[1, 2], [2, 1]],
    });
    // 한 화면의 두 표라 칸 이름이 겹치면 함께 뒤섞인다
    expect(Object.keys(GAP_SORT).filter((k) => k in MISMATCH_SORT)).toEqual([]);
  });

  it("조회: 그 해 프로젝트와 그 해에 발행한 다른 해 프로젝트만 가져오고, 계산서가 없는 프로젝트는 뺀다 (로컬 DB)", async (ctx) => {
    if (!up) return ctx.skip();
    const mk = async (name: string, edate: string, money: string[], dates: string[], price: number) => {
      const r = await exec("INSERT INTO fone_project (project_name, project_date, project_edate, invoice_money, invoice_date, invoice_price) VALUES (?,?,?,?,?,?)",
        [name, edate, edate, JSON.stringify(money), JSON.stringify(dates), price]);
      return Number(r.insertId);
    };
    const a = await mk("두기준시험 올해", "2031-05-01", ["100"], ["2031-05-10"], 100);
    const b = await mk("두기준시험 작년행사", "2030-12-01", ["8"], ["2031-01-15"], 8);
    const c = await mk("두기준시험 계산서없음", "2031-06-01", [], [], 0);
    const d = await mk("두기준시험 다른해", "2030-06-01", ["5"], ["2030-06-10"], 5);
    try {
      const got = (await listBasis()).map((r) => r.pro_num);
      // 계산서가 있는 프로젝트는 해와 상관없이 모두 온다(어느 해 매출인지는 salesByBasis 가 가른다)
      expect(got).toContain(a);
      expect(got).toContain(b);
      expect(got).not.toContain(c);
      expect(got).toContain(d);
      // 그해에 발행했지만 대조표에 없는 다른 연도 프로젝트를 세고, 추가하면 빠진다
      const n = await issuedOutside(2031);
      await saveLedger(2031, b, { sales: 8, cost: null, memo: "" }, admin);
      expect([n, await issuedOutside(2031)]).toEqual([1, 0]);
    } finally {
      await deleteLedger(2031, b);
      await exec("DELETE FROM fone_project WHERE pro_num IN (?,?,?,?)", [a, b, c, d]);
    }
  });
});
