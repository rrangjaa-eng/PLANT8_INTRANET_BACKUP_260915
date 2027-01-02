/**
 * 완료 승인으로 잠긴 프로젝트의 페이먼트가 실행가와 다른 금액으로 최종 승인될 때의 조정 항목(repo/paymentAdjust.ts).
 * 결재 함수를 그대로 불러 본다. 기대하는 금액은 손으로 적었다. 만든 자료는 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import type { Member } from "@/lib/roles";
import { requestTransition, type PaymentAction } from "@/lib/rules";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { copyLines, getLine, insertLine, updateLineCells } from "@/lib/repo/lines";
import { applyPaymentAction, deletePayment, getPayment, PAYMENT_BODY, PAYMENT_DELETE_VER, PAYMENT_VER, savePayment, savePaymentAmount } from "@/lib/repo/payments";
import { verOf } from "@/lib/ver";

const RUN = `${process.pid}`, T = `__a팀${RUN}`, CO = `__a업체${RUN}`;
const staff = { neo_no: 0, neo_id: `__a${RUN}s`, neo_name: "조정직원", neo_team: "기획실", neo_subteam: T, neo_manager: "", neo_auth: 1, neo_mail: null } as Member;
const lead = { ...staff, neo_id: `__a${RUN}l`, neo_name: "조정팀장", neo_manager: T } as Member;
const admin = { ...staff, neo_id: `__a${RUN}a`, neo_name: "조정관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as Member;
const ceo = { ...staff, neo_id: `__a${RUN}c`, neo_name: "조정대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" } as Member;

let up = false;
const pros: number[] = [];
async function project(locked = true) {
  const n = (await exec("INSERT INTO fone_project (project_name, writeid, team, subteam, project_date, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo) VALUES (?, ?, '기획실', ?, '2026.12.01', ?, ?, ?, ?)",
    [`__a${RUN}`, staff.neo_id, T, ...Array(4).fill(locked ? "Y" : "N")])).insertId;
  pros.push(n);
  return n;
}
const line = (pro: number, execute: number) =>
  insertLine(pro, { cate1: 43, cate2: 1000, cate1_text: "__a분류", cate2_text: "__a항목", price: 2000000, qty: 1, days: 1, execute, company: CO } as never, staff.neo_id, pool());
/** 승인요청까지 한 페이먼트. 공급가·세액은 지급요청서에서 확정한 값 */
async function pay(pro: number, lines: number[], a: { supply: number; taxAmount: number; pay: string; tax: string }, writer = staff, existing?: number) {
  const ex = existing ? await getPayment(existing) : undefined;
  return savePayment({
    existing: ex, ver: ex && verOf(ex, PAYMENT_VER), proNum: pro, lineNums: lines, writer, leaderId: lead.neo_id, actor: writer, payeeCompany: CO, request: () => requestTransition(writer, lead.neo_id),
    input: { pay_money: a.pay, tax: a.tax, pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "시험" },
    alsoSave: (id: number, c: never) => savePaymentAmount(id, a.supply, a.taxAmount, null, c),
  } as never);
}
const none = (supply: number) => ({ supply, taxAmount: 0, pay: supply.toLocaleString("en-US"), tax: "없음" });
const act = async (n: number, a: Exclude<PaymentAction, "delete">, m: Member, reason = "") => applyPaymentAction(n, a, m, reason, verOf(await getPayment(n), PAYMENT_BODY));
const finish = async (n: number) => { await act(n, "leaderApprove", lead); await act(n, "adminApprove", admin); return act(n, "ceoApprove", ceo); };
/** 승인 취소: 지급예정일이 아직 오지 않아야 한다 */
async function undo(n: number) {
  await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE due_date = VALUES(due_date)", [n, addDaysIso(kstTodayIso(), 30)]);
  expect(await act(n, "ceoReset", ceo, "금액 정정")).not.toBeNull();
}
const adjusts = (pro: number) => rows<{ num: number; e: number; r: string; c: string; x: number; b: number }>(
  "SELECT num, quo_execute e, quo_remark r, quo_company c, quo_expect x, quo_benefit b FROM QUOTATION_LINE WHERE pro_num = ? AND pay_status = '조정' ORDER BY num", [pro]);
const amounts = async (pro: number) => (await adjusts(pro)).map((l) => Number(l.e));
const total = async (pro: number) => Number((await one<{ s: number }>("SELECT SUM(quo_execute) s FROM QUOTATION_LINE WHERE pro_num = ?", [pro]))!.s);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  for (const m of [staff, lead, admin, ceo])
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  await savePartnerAccount((await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [CO])).insertId, { bank: "KB국민은행", account: "111-22-4444", holder: "조정업체" });
});
afterAll(async () => {
  if (up) {
    for (const pro of pros) {
      for (const { table } of PAYMENT_TABLES) await exec(`DELETE FROM ${table} WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)`, [pro]);
      await exec("DELETE A FROM app_line_auto A JOIN QUOTATION_LINE L ON L.num = A.num WHERE L.pro_num = ?", [pro]);
      for (const t of ["QUOTATION_PAYMENT", "QUOTATION_LINE", "app_approval_log", "app_project_carry", "app_audit_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
    }
    await exec("DELETE FROM fone_member WHERE LEFT(neo_id, ?) = ?", [`__a${RUN}`.length, `__a${RUN}`]);
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
  }
  await pool().end();
});

describe("잠긴 프로젝트의 실행가를 지급하는 금액에 맞춘다", () => {
  it("공급가와 실행가의 차이를 조정 항목 하나로 넣는다. 세금 구분과 상관없이 지급 금액이 아니라 공급가와 견준다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const a of [
      { supply: 1200000, taxAmount: 26400, pay: "1,173,600", tax: "원천세 적용 (2.2%)" },
      { supply: 1200000, taxAmount: 120000, pay: "1,320,000", tax: "부가세 포함" },
      none(1200000),
    ]) {
      const pro = await project(), l = await line(pro, 1234567), n = await pay(pro, [l], a);
      await act(n, "leaderApprove", lead); await act(n, "adminApprove", admin);
      expect(await amounts(pro), a.tax).toEqual([]);
      await act(n, "ceoApprove", ceo);
      const [x, ...more] = await adjusts(pro);
      expect(more).toEqual([]);
      expect({ ...x, num: 0 }, a.tax).toEqual({ num: 0, e: -34567, r: `P.NO ${n} 금액 정정`, c: CO, x: 0, b: 34567 });
      expect(await total(pro)).toBe(1200000);
      expect(await one("SELECT action, actor_id FROM app_audit_log WHERE kind = 'line' AND target_num = ?", [x.num])).toEqual({ action: "추가", actor_id: ceo.neo_id });
    }
  });
  it("같은 금액이거나 1원 차이면 넣지 않고, 아직 잠기지 않은 프로젝트에도 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [locked, supply] of [[true, 1000000], [true, 1000001], [false, 900000]] as const) {
      const pro = await project(locked);
      await finish(await pay(pro, [await line(pro, 1000000)], none(supply)));
      expect(await amounts(pro), `${locked} ${supply}`).toEqual([]);
    }
  });
  it("승인 취소 뒤 금액을 고쳐 다시 승인하면 차이만 더 넣고, 그대로 다시 승인하면 넣지 않는다. 대표가 두 번 눌러도 한 번이다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1234567), n = await pay(pro, [l], none(1200000));
    await act(n, "leaderApprove", lead); await act(n, "adminApprove", admin);
    const twice = await Promise.all([act(n, "ceoApprove", ceo), act(n, "ceoApprove", ceo)]);
    expect(twice.filter(Boolean)).toHaveLength(1);
    expect(await amounts(pro)).toEqual([-34567]);
    await undo(n);
    expect(await amounts(pro)).toEqual([-34567]);
    await pay(pro, [l], none(1200000), staff, n);
    await finish(n);
    expect(await amounts(pro)).toEqual([-34567]);
    await undo(n);
    await pay(pro, [l], none(1250000), staff, n);
    await finish(n);
    expect(await amounts(pro)).toEqual([-34567, 50000]);
    expect(await total(pro)).toBe(1250000);
  });
  it("관리팀이 직접 넣은 환불·정정은 비고에 P.NO가 있어도 세지 않고, 차이를 그대로 넣는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(900000));
    const by = (remark: string, e: number) => exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_remark, pay_status) VALUES (?, ?, ?, '조정')", [pro, e, remark]);
    await by(`P.NO ${n} 지급액이 줄어 조정`, -80000);
    await by(`P.NO ${n}1 금액 정정`, -5);
    await by("다른 환불", -7);
    await finish(n);
    expect(await amounts(pro)).toEqual([-80000, -5, -7, -100000]);
  });
  it("잠긴 프로젝트에 넣은 환불은 같은 금액으로 다시 승인해도 상쇄되지 않고, 시스템이 넣은 조정만 겹치지 않게 센다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [supply, auto] of [[1000000, []], [950000, [-50000]]] as const) {
      const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(supply));
      await finish(n);
      await by(pro, `P.NO ${n} 일부 환불`, -100000);
      await undo(n);
      await pay(pro, [l], none(supply), staff, n);
      await finish(n);
      expect(await amounts(pro), String(supply)).toEqual([...auto, -100000]);
      expect(await total(pro)).toBe(supply - 100000);
    }
  });
  it("그룹페이먼트는 묶은 항목의 합계와 견주어 하나만 넣는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), ls = [await line(pro, 500000), await line(pro, 300000)];
    await finish(await pay(pro, ls, none(790000)));
    expect(await amounts(pro)).toEqual([-10000]);
  });
  it("한 항목을 여러 페이먼트로 나눠 지급하면(예전 자료) 모두 승인된 뒤에 합쳐서 견준다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), l2 = await line(pro, 1), a = await pay(pro, [l], none(600000)), b = await pay(pro, [l2], none(300000));
    await exec("UPDATE app_payment_line SET line_num = ? WHERE pay_num = ?", [l, b]);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [l2]);
    await finish(a);
    expect(await amounts(pro)).toEqual([]);
    await finish(b);
    expect(await amounts(pro)).toEqual([-100000]);
    expect(await total(pro)).toBe(900000);
  });
  it("대표가 직접 올린 페이먼트는 관리팀 승인으로 끝날 때, 이월한 프로젝트도 같게 넣는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000);
    await exec("INSERT INTO app_project_carry (pro_num, to_year, updated_at) VALUES (?, 2027, NOW())", [pro]);
    const n = await pay(pro, [l], none(950000), ceo);
    expect(await amounts(pro)).toEqual([]);
    expect((await act(n, "adminApprove", admin))?.ceoPassed).toBe(true);
    expect(await amounts(pro)).toEqual([-50000]);
  });
  it("페이먼트를 삭제하면 넣었던 조정을 되돌린다. 공급가를 모르는 예전 페이먼트는 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(950000));
    await finish(n);
    await undo(n);
    expect(await deletePayment(n, staff, verOf(await getPayment(n), PAYMENT_DELETE_VER), "0:0")).not.toBeNull();
    expect(await amounts(pro)).toEqual([-50000, 50000]);
    const old = await project(), m = await pay(old, [await line(old, 1000000)], none(950000));
    await exec("DELETE FROM app_payment_amount WHERE pay_num = ?", [m]);
    await finish(m);
    expect(await amounts(old)).toEqual([]);
  });
  const by = (pro: number, remark: string, e: number) => exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_remark, pay_status) VALUES (?, ?, ?, '조정')", [pro, e, remark]);
  const drop = async (n: number) => {
    const done = await deletePayment(n, staff, verOf(await getPayment(n), PAYMENT_DELETE_VER), "0:0");
    expect(done).not.toBeNull();
    return done!;
  };
  const unlock = (pro: number) => exec("UPDATE fone_project SET confirm_manager = 'N', confirm_kuckjang = 'N', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pro]);
  it("잠기지 않은 프로젝트에 사람이 P.NO를 적어 넣은 환불은 승인도 삭제도 건드리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(false), n = await pay(pro, [await line(pro, 1000000)], none(1000000));
    await by(pro, `P.NO ${n} 일부 환불`, -100000);
    await finish(n);
    expect(await amounts(pro)).toEqual([-100000]);
    await undo(n);
    await drop(n);
    expect(await amounts(pro)).toEqual([-100000]);
  });
  it("삭제하면 시스템이 넣은 것만 되돌리고 사람이 넣은 것은 남긴다. 기록에는 삭제로 되돌렸다고 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), n = await pay(pro, [await line(pro, 1000000)], none(900000));
    await by(pro, `P.NO ${n} 일부 조정`, -80000);
    await finish(n);
    expect(await amounts(pro)).toEqual([-80000, -100000]);
    await undo(n);
    await drop(n);
    expect(await amounts(pro)).toEqual([-80000, -100000, 100000]);
    const last = (await adjusts(pro)).at(-1)!;
    expect(last.r).toBe(`P.NO ${n} 금액 정정`);
    expect((await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = 'line' AND target_num = ?", [last.num]))?.detail).toContain(`P.NO ${n} 삭제로 되돌린 조정 항목`);
  });
  it("완료 승인이 취소된 뒤에도 시스템이 넣은 조정이 남아 있으면 다시 승인할 때 맞춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(950000));
    await finish(n);
    await undo(n);
    await unlock(pro);
    await pay(pro, [l], none(1000000), staff, n);
    await finish(n);
    expect(await amounts(pro)).toEqual([-50000, 50000]);
  });
  it("완료 승인이 취소된 뒤 시스템이 넣은 조정이 상쇄돼 0이면 사람이 넣은 환불을 건드리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(950000));
    await finish(n); await undo(n);
    await pay(pro, [l], none(1000000), staff, n);
    await finish(n);
    await unlock(pro);
    await by(pro, `P.NO ${n} 일부 환불`, -200000);
    await undo(n);
    await pay(pro, [l], none(1000000), staff, n);
    await finish(n);
    expect(await amounts(pro)).toEqual([-50000, 50000, -200000]);
  });
  /** 자동 조정 −50,000 이 든, 승인이 취소된 프로젝트에서 그 항목을 사람이 고친다 */
  async function edited(over: { price?: number; execute?: number; company?: string; remark?: string; adjust?: boolean }) {
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(950000));
    await finish(n); await undo(n); await unlock(pro);
    const old = (await getLine((await adjusts(pro))[0].num))!;
    await updateLineCells(old as never, { price: 0, qty: 1, days: 1, execute: -50000, company: "", remark: old.quo_remark!, adjust: true, ...over }, staff.neo_id, pool());
    return { pro, l, n };
  }
  it("시스템이 넣은 조정을 사람이 고치면 시스템이 넣은 금액까지만 시스템 것이다: 다시 승인하고 삭제해도 사람이 적은 것만 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    // [고친 것, 같은 금액으로 다시 승인한 뒤의 실행금액, 삭제한 뒤의 실행금액]
    for (const [over, again, dropped] of [
      [{ company: CO }, 950000, 1000000],
      [{ remark: "환율 차이" }, 950000, 1000000],
      [{ execute: -250000, remark: "현장 환불 20만 포함" }, 750000, 800000],
      [{ execute: -30000, remark: "일부만" }, 950000, 1000000],
      [{ execute: 0, remark: "취소" }, 1000000, 1000000],
    ] as const) {
      const a = await edited(over);
      await pay(a.pro, [a.l], none(950000), staff, a.n);
      await finish(a.n);
      expect(await total(a.pro), JSON.stringify(over)).toBe(again);
      const b = await edited(over), before = await total(b.pro);
      expect((await drop(b.n)).undone).toBe(dropped - before);
      expect(await total(b.pro), JSON.stringify(over)).toBe(dropped);
    }
  });
  it("상쇄된 자동 조정 한쪽의 비고만 고치고 삭제해도 실행금액이 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l = await line(pro, 1000000), n = await pay(pro, [l], none(950000));
    await finish(n); await undo(n);
    await pay(pro, [l], none(1000000), staff, n);
    await finish(n); await undo(n); await unlock(pro);
    const old = (await getLine((await adjusts(pro))[0].num))!;
    await updateLineCells(old as never, { price: 0, qty: 1, days: 1, execute: -50000, company: "", remark: "환율 차이", adjust: true }, staff.neo_id, pool());
    expect((await drop(n)).undone).toBe(0);
    expect(await total(pro)).toBe(1000000);
  });
  it("복사할 때 그대로인 자동 조정은 빼고, 사람이 실행가나 견적가를 적었거나 보통 항목으로 바꾼 것은 가져간다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [over, took] of [[{ remark: "환율 차이" }, 0], [{ execute: -250000 }, 1], [{ price: 30000 }, 1], [{ execute: 50000, adjust: false }, 1]] as const) {
      const { pro } = await edited(over), to = await project(false);
      const base = await one<{ n: number }>("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
      expect((await copyLines({ pro }, to, staff.neo_id, "2027-01-01 00:00:00", pool())).count, JSON.stringify(over)).toBe(Number(base!.n) - 1 + took);
    }
  });
  it("자동 조정의 「조정」을 풀었다가 다시 켜도 시스템 것으로 세어, 다시 승인할 때 겹치지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await edited({ execute: 50000, adjust: false });
    const off = (await one<{ num: number }>("SELECT MAX(num) num FROM QUOTATION_LINE WHERE pro_num = ?", [a.pro]))!;
    await updateLineCells((await getLine(off.num)) as never, { price: 0, qty: 1, days: 1, execute: -50000, company: "", remark: "도로", adjust: true }, staff.neo_id, pool());
    await pay(a.pro, [a.l], none(950000), staff, a.n);
    await finish(a.n);
    expect(await amounts(a.pro)).toEqual([-50000]);
    expect(await total(a.pro)).toBe(950000);
  });
  it("한 프로젝트에 자동 조정 페이먼트가 둘이면 서로의 조정을 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), l1 = await line(pro, 1000000), l2 = await line(pro, 500000), a = await pay(pro, [l1], none(900000)), b = await pay(pro, [l2], none(450000));
    await finish(a); await finish(b);
    expect(await amounts(pro)).toEqual([-100000, -50000]);
    await undo(b); await pay(pro, [l2], none(450000), staff, b); await finish(b);
    expect(await amounts(pro)).toEqual([-100000, -50000]);
    await undo(a);
    expect((await drop(a)).undone).toBe(100000);
    expect(await amounts(pro)).toEqual([-100000, -50000, 100000]);
  });
  it("승인하면 넣은 금액과, 사람이 넣은 조정이 따로 있는지를 돌려준다(승인한 사람에게 알린다)", async (ctx) => {
    if (!up) return ctx.skip();
    for (const own of [false, true]) {
      const pro = await project(), n = await pay(pro, [await line(pro, 1000000)], none(900000));
      if (own) await by(pro, `P.NO ${n} 금액 정정`, -100000);
      expect((await finish(n))!.auto).toEqual({ amount: -100000, own });
    }
    const pro = await project();
    expect((await finish(await pay(pro, [await line(pro, 1000000)], none(1000000))))!.auto).toBeUndefined();
    // 시스템이 넣은 −50,000을 사람이 −100,000으로 고쳤으면 더한 몫은 사람 것이다. 비고만 고친 것은 아니다
    for (const [over, own] of [[{ execute: -100000 }, true], [{ remark: "환율 차이" }, false]] as const) {
      const x = await edited(over);
      await pay(x.pro, [x.l], none(900000), staff, x.n);
      expect((await finish(x.n))!.auto, JSON.stringify(over)).toEqual({ amount: -50000, own });
    }
  });
  it("한 항목을 나눠 지급한 건은 어느 쪽을 삭제해도 함께 넣은 조정이 되돌아간다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const which of [0, 1]) {
      const pro = await project(), l = await line(pro, 1000000), l2 = await line(pro, 1), a = await pay(pro, [l], none(600000)), b = await pay(pro, [l2], none(300000));
      await exec("UPDATE app_payment_line SET line_num = ? WHERE pay_num = ?", [l, b]);
      await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [l2]);
      await finish(a); await finish(b);
      const n = [a, b][which];
      await undo(n);
      await drop(n);
      expect(await amounts(pro), String(which)).toEqual([-100000, 100000]);
      expect((await adjusts(pro)).map((x) => x.r)).toEqual(Array(2).fill(`P.NO ${b} 금액 정정`));
    }
  });
  it("프로젝트를 복사할 때 시스템이 넣은 조정은 빼고 사람이 넣은 조정은 가져간다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(), to = await project(false), n = await pay(pro, [await line(pro, 1000000)], none(900000));
    await by(pro, "현장 할인", -30000);
    await finish(n);
    expect(await amounts(pro)).toEqual([-30000, -100000]);
    await copyLines({ pro }, to, staff.neo_id, "2027-01-01 00:00:00", pool());
    expect(await amounts(to)).toEqual([-30000]);
  });
});
