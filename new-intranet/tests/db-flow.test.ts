/**
 * 로컬 DB(옛 9/15 덤프를 올린 MySQL)로 업무 흐름을 끝까지 돌려 본다. 만든 자료는 끝에 지운다.
 * DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { dropClient, makeClient } from "./clientFixture";

import { exec, one, pool, rows, tx } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { LINE_STATUS, lineEditable, requestTransition } from "@/lib/rules";
import { requestAmounts } from "@/lib/payAmount";
import { nextCode } from "@/lib/projectCode";
import { childCounts, codePrefixFor, deleteProject, getProject, insertProject, issuedMax, lockOpenProject, maxCodeForYear, projectSeen, PROJECT_VER, rejectProject, reopenLeaderReview, setProjectFlag, updateProject } from "@/lib/repo/projects";
import { getLines, insertLine, lineSums } from "@/lib/repo/lines";
import { editLineCells } from "./lineEdit";
import { applyPaymentAction, PAYMENT_BODY, PAYMENT_VER, PAYEE_CHANGED, deletePayment, PAYMENT_DELETE_VER, execSum, getPayment, LinesChanged, paymentAmount, paymentForLine, savePayment, savePaymentAmount } from "@/lib/repo/payments";
import { verOf } from "@/lib/ver";
/** 화면에서 삭제 단추를 누른 것처럼, 지금 내용의 지문(_ver)과 함께 지운다 */
const delPayment = async (n: number, me: Member) => deletePayment(n, me, verOf(await getPayment(n), PAYMENT_DELETE_VER), "0:0");
/** 결재자가 화면에서 본 내용의 지문(승인 단추가 보내는 _seen 과 같은 값) */
const seenOf = async (n: number) => verOf(await getPayment(n), PAYMENT_BODY);
/** 수정 화면이 보내는 지문(_ver): 프로젝트·법인카드 */
const pver = async (n: number) => verOf(await getProject(n), PROJECT_VER);
const cver = async (n: number) => verOf(await getCardUse(n), CARD_VER);
/** 삭제 단추가 보내는 지문(내역과 딸린 견적 항목) */
const cdel = async (n: number) => (await cardDeleteSeen([(await getCardUse(n))!])).get(n)!;
import { savePartnerAccount, savePaymentAccount } from "@/lib/repo/accounts";
import { saveDateReason } from "@/lib/repo/paymentNotes";
import { STALE_SAVE } from "@/lib/ver";
import { CARD_VER, cardDeleteSeen, deleteCardUse, getCardUse, insertCardUses, updateCardUse } from "@/lib/repo/cards";

const staff: Member = { neo_no: 0, neo_id: "__t_staff", neo_name: "테스트직원", neo_team: "기획실", neo_subteam: "__t결재팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const lead: Member = { ...staff, neo_id: "__t_lead", neo_name: "테스트팀장", neo_manager: "__t결재팀" };
const admin: Member = { ...staff, neo_id: "__t_admin", neo_name: "테스트관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };

let up = false;
let proNum = 0;
const extra: number[] = [];
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  // 결재·저장은 잠근 뒤 직원 표의 지금 역할로 다시 본다(projects.actingMember): 누르는 사람이 직원 표에 있어야 한다
  await exec("DELETE FROM fone_member WHERE neo_id = ?", [admin.neo_id]);
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [admin.neo_id, admin.neo_name, admin.neo_team, admin.neo_subteam, admin.neo_manager]);
  // 결재는 「지금 팀장」만 한다(작성자 팀의 팀장을 직원 표에서 찾는다). 시험용 직원·팀장을 직원 표에 넣어 둔다.
  // 팀은 시험 전용 이름이라 실제 팀장(기획1팀 등)과 섞이지 않는다.
  if (up) {
    await exec("DELETE FROM fone_member WHERE neo_id IN ('__t_staff','__t_lead')");
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES ('__t_staff', '테스트직원', '기획실', '__t결재팀', '', 1), ('__t_lead', '테스트팀장', '기획실', '__t결재팀', '__t결재팀', 1)");
    // 받을 곳: 페이먼트는 확인된 등록 계좌가 있는 업체만 만든다(accounts.payeesOf). 시험 줄의 업체를 등록해 둔다
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company IN ('__t업체','__t미등록업체')");
    await exec("DELETE FROM fone_partners WHERE company IN ('__t업체','__t미등록업체')");
    const r = await exec("INSERT INTO fone_partners (company, contact_name) VALUES ('__t업체', '담당')");
    await savePartnerAccount(Number((r as { insertId: number }).insertId), { bank: "KB국민은행", account: "111-22-333", holder: "티업체" });
  }
});
afterAll(async () => {
  if (up) await dropClient("__t");
  if (up) await exec("DELETE FROM fone_card WHERE card_num = '__t0000'");
  if (up && proNum) {
    await dropPayments("pro_num = ?", [proNum]);
    await exec("DELETE FROM CARD_USED WHERE event_num = ?", [proNum]);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum]);
    await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [proNum]);
    await deleteProject(proNum);
  }
  if (up) for (const n of extra) await deleteProject(n);
  if (up) await exec("DELETE FROM app_project_code_seq WHERE prefix IN ('98','99')");
  if (up) await exec("DELETE FROM fone_member WHERE neo_id IN ('__t_staff','__t_lead','__t_admin')");
  if (up) await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = '__t업체'");
  if (up) await exec("DELETE FROM fone_partners WHERE company = '__t업체'");
  await pool().end();
});

const base = {
  client: "__t", client_kor: "테스트고객", client_name: "", team: "기획실", subteam: "__t결재팀", project_quotation: 0,
  start_date: "2098.01.05", end_date: "", project_place: "", project_target: "", project_name: "__채번테스트",
  po_gbn: "N", po_number: "", description: "", common_project: "team",
};

describe("프로젝트 자동 채번 (로컬 DB)", () => {
  it("해가 바뀌면 YY001부터, 동시에 등록해도 겹치지 않음, 수정해도 번호 유지, 기존 번호 이어 쓰기", async (ctx) => {
    if (!up) return ctx.skip();
    await makeClient("__t", "테스트고객");
    await exec("DELETE FROM app_project_code_seq WHERE prefix IN ('98','99')");
    expect(await maxCodeForYear("98")).toBeNull();
    // 번호의 해는 등록하는 해(2026)가 아니라 행사 시작일(2098)의 해
    const a = await insertProject(base, staff.neo_id, null, "2026-12-20 09:00:00");
    extra.push(a.id);
    expect(a.code).toBe("98001");
    // 동시에 5건
    const many = await Promise.all(Array.from({ length: 5 }, () => insertProject(base, staff.neo_id, null, "2098-01-02 09:01:00")));
    many.forEach((m) => extra.push(m.id));
    expect(many.map((m) => m.code).sort()).toEqual(["98002", "98003", "98004", "98005", "98006"]);
    // 행사명에 번호를 같이 적어도 두 번 붙지 않음, 수정 때 번호 유지
    await updateProject(a.id, await pver(a.id), { ...base, project_name: "[98001] 이름 바꿈" });
    expect((await getProject(a.id))?.project_name).toBe("[98001] 이름 바꿈");
    await updateProject(a.id, await pver(a.id), { ...base, project_name: "다시 바꿈" });
    expect((await getProject(a.id))?.project_name).toBe("[98001] 다시 바꿈");
    expect(nextCode("98", await issuedMax("98"))).toBe("98007");
    // 수정으로는 번호가 바뀌지 않는다 (직접 적은 번호·행사명에 섞어 적은 번호 모두 무시)
    await updateProject(a.id, await pver(a.id), { ...base, code: "98999", project_name: "[98998] 번호 바꾸려 함" });
    expect((await getProject(a.id))?.project_name).toBe("[98001] 번호 바꾸려 함");
    // 행사일을 다른 해로 고쳐도 번호는 그대로
    await updateProject(a.id, await pver(a.id), { ...base, start_date: "2099.03.01" });
    expect((await getProject(a.id))?.project_name).toMatch(/^\[98001\]/);
    // 가장 큰 번호의 프로젝트를 지워도 그 번호는 다시 나오지 않는다
    const last = await insertProject(base, staff.neo_id, null, "2098-01-04 09:00:00");
    expect(last.code).toBe("98007");
    await deleteProject(last.id);
    expect(await maxCodeForYear("98")).toBe(98006);
    const after = await insertProject(base, staff.neo_id, null, "2098-01-05 09:00:00");
    extra.push(after.id);
    expect(after.code).toBe("98008");
    // 번호를 직접 정해 넣을 수 없다 (code 를 넘겨도 자동 번호)
    const forced = await insertProject({ ...base, code: "98001" }, staff.neo_id, null, "2098-01-06 09:00:00");
    extra.push(forced.id);
    expect(forced.code).toBe("98009");
    // 시작일이 없으면 등록하는 해
    expect(codePrefixFor(null, "2026-11-25 10:00:00")).toBe("26");
    expect(codePrefixFor("2098-01-05", "2026-11-25 10:00:00")).toBe("98");
  });
});

describe("업무 흐름 (로컬 DB)", () => {
  it("프로젝트 → 견적 줄 → 묶음 지급요청 → 결재·반려 → 법카 → 정리", async (ctx) => {
    if (!up) return ctx.skip();
    const expected = nextCode("26", await issuedMax("26"));
    const made = await insertProject(
      {
        client: "__t", client_kor: "테스트고객", client_name: "", team: "기획실", subteam: "__t결재팀", project_quotation: 1000000,
        start_date: "2026.11.20", end_date: "2026.11.21", project_place: "", project_target: "", project_name: "__자동테스트 프로젝트",
        po_gbn: "N", po_number: "", description: "", common_project: "team",
      },
      staff.neo_id,
      [{ money: "550,000(카결 600,000)", date: "2026.11.30" }, { money: "450,000", date: "" }],
      "2026-11-13 10:00:00",
    );
    proNum = made.id;
    expect(made.code).toBe(expected);
    expect(made.code).toMatch(/^26\d{3}$/);
    const p = await getProject(proNum);
    expect(p?.project_name).toBe(`[${made.code}] __자동테스트 프로젝트`);
    expect(p?.project_date).toBe("2026.11.20-2026.11.21");
    expect(p?.project_edate).toMatch(/^2026-11-20/);
    // 계산서: 금액 뒤 메모는 그대로 두고 합계에는 맨 앞 숫자만
    expect(JSON.parse(p?.invoice_money ?? "[]")).toEqual(["550,000(카결 600,000)", "450,000"]);
    expect(Number(p?.invoice_price)).toBe(1000000);
    expect(JSON.parse(p?.invoice_date ?? "[]")).toEqual(["2026.11.30", ""]);

    const cat = { cate1: 43, cate2: 1000, cate1_text: "테스트대분류", cate2_text: "테스트소분류" };
    const l1 = await insertLine(proNum, { ...cat, price: 100000, qty: 2, days: 1, execute: 150000, company: "__t업체" }, staff.neo_id, pool());
    const l2 = await insertLine(proNum, { ...cat, price: 50000, qty: 1, days: 2, execute: 80000, company: "__t업체" }, staff.neo_id, pool());
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 230000 });

    // 함께 저장할 것(계좌 등) 중 하나가 실패하면 페이먼트도 저장되지 않는다
    let halfId = 0;
    await expect(savePayment({
      existing: undefined, proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체",
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "반쪽" },
      alsoSave: async (id, c) => {
        halfId = id;
        await savePaymentAccount(id, { bank: "국민", account: "123-45", holder: "x" }, c);
        throw new Error("일부러 실패");
      },
    })).rejects.toThrow(/일부러 실패/);
    expect(halfId).toBeGreaterThan(0);
    expect(await getPayment(halfId)).toBeUndefined();
    expect(await one("SELECT pay_num FROM app_payment_account WHERE pay_num = ?", [halfId])).toBeUndefined();
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).not.toContain(LINE_STATUS.draft);

    // 묶음 지급요청: 저장 → 줄 '임시저장'
    const payNum = await savePayment({
      existing: undefined, proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체",
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "무대 설치" },
    });
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.draft, LINE_STATUS.draft]);
    expect((await paymentForLine(proNum, l2))?.num).toBe(payNum);
    expect((await getPayment(payNum))?.com_name).toBe("__t업체");

    // 화면이 받을 곳을 고른 업체와 줄의 업체가 다르면(그사이 줄 업체가 바뀜) 새 페이먼트·고치기 모두 받지 않는다
    const draftVer = verOf(await getPayment(payNum), PAYMENT_VER);
    const edit = { existing: await getPayment(payNum), proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff,
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "무대 설치" } };
    await expect(savePayment({ ...edit, payeeCompany: "__t옛업체", ver: draftVer })).rejects.toThrow(PAYEE_CHANGED);
    await expect(savePayment({ ...edit, payeeCompany: "", ver: draftVer })).rejects.toBeInstanceOf(LinesChanged);
    // 화면을 연 뒤 남이 고쳤으면(지문이 다르거나 비었으면) 받지 않는다 — 줄을 잠근 뒤 확인한다
    await expect(savePayment({ ...edit, payeeCompany: "__t업체", ver: "0000" })).rejects.toThrow(STALE_SAVE);
    await expect(savePayment({ ...edit, payeeCompany: "__t업체", ver: "" })).rejects.toThrow(STALE_SAVE);
    expect(await savePayment({ ...edit, payeeCompany: "__t업체", ver: draftVer })).toBe(payNum);
    // 확인된 등록 계좌가 없는 업체로는 새 페이먼트를 만들 수 없다 (예전엔 화면만 막고 서버는 받았다)
    const l3 = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: "__t미등록업체" }, staff.neo_id, pool());
    await expect(savePayment({ existing: undefined, proNum, lineNums: [l3], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t미등록업체",
      input: { pay_money: "1,000", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "x" } })).rejects.toThrow(/업체 등록/);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [l3]);
    // 조정 줄: 마이너스 실행가는 고르지 않아도, 플러스는 「조정」을 고르면 조정 줄로 저장된다. 페이먼트로 올리지 못하고 합계에는 들어간다
    const lineSt = async (n: number) => (await one<{ s: string }>("SELECT pay_status s FROM QUOTATION_LINE WHERE num = ?", [n]))?.s;
    const la = await insertLine(proNum, { ...cat, price: 0, qty: 1, days: 1, execute: -30000, company: "__t업체", remark: "환불 받음" }, staff.neo_id, pool());
    const lb = await insertLine(proNum, { ...cat, price: 0, qty: 1, days: 1, execute: 20000, company: "__t업체", remark: "실행가 덜 적음", adjust: true }, staff.neo_id, pool());
    expect([await lineSt(la), await lineSt(lb)]).toEqual(["조정", "조정"]);
    expect((await lineSums(proNum)).execute).toBe(230000 - 30000 + 20000);
    for (const n of [la, lb])
      await expect(savePayment({ existing: undefined, proNum, lineNums: [n], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체",
        input: { pay_money: "1", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "x" } })).rejects.toThrow(/조정 항목/);
    // 「조정」을 풀면 다시 올릴 수 있는 줄, 마이너스로 고치면 다시 조정 줄
    await editLineCells(lb, { price: 0, qty: 1, days: 1, execute: 20000, company: "__t업체", remark: "x", adjust: false }, staff.neo_id);
    expect(await lineSt(lb)).toBe("페이먼트등록");
    await editLineCells(lb, { price: 0, qty: 1, days: 1, execute: -1, company: "__t업체", remark: "x", adjust: false }, staff.neo_id);
    expect(await lineSt(lb)).toBe("조정");
    // 페이먼트에 묶인 줄(임시저장)의 상태는 결재가 정한다: 줄 저장이 조정으로 바꾸지 않는다
    const l1Row = (await getLines(proNum, [l1]))[0];
    await editLineCells(l1, { price: Number(l1Row.quo_price), qty: Number(l1Row.quo_soo), days: Number(l1Row.quo_day), execute: Number(l1Row.quo_execute), company: "__t업체", remark: l1Row.quo_remark ?? "", adjust: true }, staff.neo_id);
    expect(await lineSt(l1)).toBe(l1Row.pay_status);
    await exec("DELETE FROM QUOTATION_LINE WHERE num IN (?, ?)", [la, lb]);
    // 같은 줄로 한 번 더 저장하면(연타·동시 저장) 두 번째는 거절되어 한 장만 남는다
    await expect(savePayment({
      existing: undefined, proNum, lineNums: [l1], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체",
      input: { pay_money: "1", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "x" },
    })).rejects.toThrow(/이미 페이먼트/);

    // 직원 승인요청 → 팀장 승인 → 관리팀 반려(사유)
    // 화면과 같은 길: 저장하면서 승인요청(savePaymentAction의 intent=request)
    const asked = {
      proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체", request: () => requestTransition(staff, lead.neo_id),
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "무대 설치" },
    };
    expect(await savePayment({ ...asked, existing: await getPayment(payNum), ver: verOf(await getPayment(payNum), PAYMENT_VER) })).toBe(payNum);
    // 두 번 눌러도 요청은 한 번만 기록된다(두 번째는 거절)
    await expect(savePayment({ ...asked, existing: await getPayment(payNum), ver: verOf(await getPayment(payNum), PAYMENT_VER) })).rejects.toThrow(/이미 승인요청|수정할 수 없습니다/);
    expect((await getLines(proNum, [l1]))[0].pay_status).toBe(LINE_STATUS.requested);
    // 결재자가 본 뒤 받을 계좌·공급가·세액·지급희망일 사유가 바뀌면 승인을 받지 않는다. 지문이 비어도 받지 않는다
    const seen0 = await seenOf(payNum);
    await savePaymentAccount(payNum, { bank: "신한은행", account: "999-888-7777", holder: "남" });
    expect(await seenOf(payNum)).not.toBe(seen0);
    await expect(applyPaymentAction(payNum, "leaderApprove", lead, "", seen0)).rejects.toThrow(/바뀌었습니다/);
    await expect(applyPaymentAction(payNum, "leaderApprove", lead, "", "")).rejects.toThrow(/바뀌었습니다/);
    const seen1 = await seenOf(payNum);
    await savePaymentAmount(payNum, 230000, 23000, 230000);
    expect(await seenOf(payNum)).not.toBe(seen1);
    const seen2 = await seenOf(payNum);
    await saveDateReason(payNum, "행사 전 지급");
    expect(await seenOf(payNum)).not.toBe(seen2);
    // 반려는 사유를 적고 하므로 지문을 보지 않는다(반려는 언제든 할 수 있어야 한다)
    expect(await applyPaymentAction(payNum, "leaderApprove", lead, "", await seenOf(payNum))).not.toBeNull();
    // 이미 승인한 것을 다시 눌러도 아무 일도 일어나지 않는다
    expect(await applyPaymentAction(payNum, "leaderApprove", lead, "", await seenOf(payNum))).toBeNull();
    expect((await getPayment(payNum))?.REQ_MANAGER_NAME).toBe("테스트팀장");
    await applyPaymentAction(payNum, "adminReject", admin, "금액 확인 필요", "");
    const rejected = await getPayment(payNum);
    expect(rejected).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", PAY_STATUS: "R" });
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.adminRejected, LINE_STATUS.adminRejected]);
    const log = await rows<{ action: string; reason: string | null }>(
      "SELECT action, reason FROM app_approval_log WHERE target='payment' AND target_num = ? ORDER BY id", [payNum]);
    expect(log.map((x) => x.action)).toEqual(["request", "leaderApprove", "adminReject"]);
    expect(log[2].reason).toBe("금액 확인 필요");

    // 반려 뒤 줄의 실행가를 고치고 다시 승인요청 (예전엔 옛 금액으로 올라갔다)
    await savePaymentAmount(payNum, 230000, 23000, 230000);
    expect(lineEditable((await getLines(proNum, [l1]))[0], (await getProject(proNum))!, (await getPayment(payNum))!)).toBe(true);
    await editLineCells(l1, { price: 100000, qty: 2, days: 1, execute: 120000, company: "__t업체", remark: "", adjust: false }, staff.neo_id);
    const changed = await getLines(proNum, [l1, l2]);
    expect(execSum(changed)).toBe(200000);
    // 요청서 화면: 저장해 둔 230,000 이 아니라 새 실행가 200,000 으로 다시 채운다
    const form = requestAmounts({ exists: true, editable: true, payMoney: rejected!.pay_money, fixed: await paymentAmount(payNum), sumExec: execSum(changed), expectedPay: 220000 });
    expect(form).toMatchObject({ refill: true, supply: 200000, pay: null });
    // 줄을 고치기 전에 열어 둔 화면(옛 합계 230,000)에서 저장하면 받지 않는다
    const resend = { existing: rejected!, proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: "__t업체",
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "무대 설치" },
      ver: verOf(await getPayment(payNum), PAYMENT_VER) };
    await expect(savePayment({ ...resend, lineSum: 230000, request: () => requestTransition(staff, lead.neo_id) })).rejects.toBeInstanceOf(LinesChanged);
    expect((await getPayment(payNum))?.PAY_STATUS).toBe("R");
    // 새 금액으로 저장하고 승인요청 → 요청 금액이 바뀐다
    await savePayment({ ...resend, input: { ...resend.input, pay_money: "220,000" }, lineSum: 200000, request: () => requestTransition(staff, lead.neo_id) });
    await savePaymentAmount(payNum, 200000, 20000, 200000);
    expect(await getPayment(payNum)).toMatchObject({ pay_money: "220,000", PAY_STATUS: "Y", REQ_MANAGER: "N" });
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.requested, LINE_STATUS.requested]);
    expect(requestAmounts({ exists: true, editable: true, payMoney: "220,000", fixed: await paymentAmount(payNum), sumExec: 200000, expectedPay: 220000 }).refill).toBe(false);
    // 팀장·대표 반려 뒤에도 줄을 고칠 수 있다
    await applyPaymentAction(payNum, "leaderReject", lead, "다시", "");
    expect((await getLines(proNum, [l1]))[0].pay_status).toBe(LINE_STATUS.leaderRejected);
    expect(lineEditable((await getLines(proNum, [l1]))[0], (await getProject(proNum))!, (await getPayment(payNum))!)).toBe(true);
    await editLineCells(l1, { price: 100000, qty: 2, days: 1, execute: 150000, company: "__t업체", remark: "", adjust: false }, staff.neo_id);

    // 삭제하면 줄은 다시 '페이먼트등록'
    expect(await delPayment(payNum, admin)).not.toBeNull();
    expect(await delPayment(payNum, admin)).toBeNull();
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.registered, LINE_STATUS.registered]);

    // 법카 2줄 → 견적 줄 2개(견적 0, 실행 = 금액), 수정해도 작성자 유지. 카드는 등록된 것만 받는다(masters.holdCard)
    await exec("DELETE FROM fone_card WHERE card_num = '__t0000'");
    await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t카드', '__t0000')");
    const ids = await insertCardUses(
      { ...cat, gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "__t0000", event_num: proNum },
      [{ used_date: "2026.11.20", used_name: "테스트직원", reason: "식대", money: 30000, remark: "" }, { used_date: "2026.11.20", used_name: "테스트직원", reason: "택시", money: 12000, remark: "" }],
      staff,
    );
    expect(ids).toHaveLength(2);
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 272000 });
    await updateCardUse(ids[0], await cver(ids[0]), { ...cat, gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "__t0000", event_num: proNum }, { used_date: "2026.11.20", used_name: "테스트직원", reason: "식대", money: 35000, remark: "" });
    expect((await getCardUse(ids[0]))?.writeID).toBe(staff.neo_id);
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 277000 });
    await deleteCardUse(ids[1], await cdel(ids[1]));
    expect(await childCounts(proNum)).toEqual({ lines: 3, payments: 0, cards: 1, ledger: 0, reserve: 0 });

    // 일반관리비: 행사 없이 등록되고 견적 줄을 만들지 않는다. 고치고 지워도 프로젝트 합계는 그대로
    const sumsBefore = await lineSums(proNum);
    const gen = { ...cat, gubun: "일반관리비", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "__t0000", event_num: null };
    const [g] = await insertCardUses(gen, [{ used_date: "2026.11.20", used_name: "테스트직원", reason: "야근 식대", money: 9000, remark: "" }], staff);
    const saved = await getCardUse(g);
    expect([saved?.gubun, saved?.event_num, saved?.cate1_num, saved?.used_money]).toEqual(["일반관리비", null, null, 9000]);
    await updateCardUse(g, await cver(g), gen, { used_date: "2026.11.20", used_name: "테스트직원", reason: "야근 식대", money: 9500, remark: "" });
    expect((await getCardUse(g))?.used_money).toBe(9500);
    expect(await lineSums(proNum)).toEqual(sumsBefore);
    expect(await childCounts(proNum)).toEqual({ lines: 3, payments: 0, cards: 1, ledger: 0, reserve: 0 });
    await deleteCardUse(g, await cdel(g));
    expect(await getCardUse(g)).toBeUndefined();

    // 프로젝트 승인·취소. 승인 단추는 화면을 열 때의 「본 내용」 지문(프로젝트 + 견적 줄)을 보낸다
    const proSeen = async () => (await projectSeen([(await getProject(proNum))!])).get(proNum)!;
    // 목록이 보여 준 합계가 지문을 만든 줄과 다르면(그사이 줄이 바뀜) 지문을 내주지 않는다
    const row = (await getProject(proNum))!;
    const sums = await lineSums(proNum);
    expect((await projectSeen([{ ...row, expect_total: sums.expect, execute_total: sums.execute }])).get(proNum)).toBe(await proSeen());
    expect((await projectSeen([{ ...row, expect_total: sums.expect + 1, execute_total: sums.execute }])).get(proNum)).toBe("");
    // 팀장이 담당자라 승인요청과 함께 팀장 승인까지 할 때도 본 내용 지문을 본다
    await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [lead.neo_id, proNum]);
    await expect(setProjectFlag(proNum, "manager", lead, "", undefined, undefined, "PO 없는 행사")).rejects.toThrow(/견적이 바뀌었습니다/);
    await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [staff.neo_id, proNum]);
    // 승인요청은 잠근 행의 지금 행사일을 본다: 화면을 연 뒤 행사일이 미래(읽는 해 범위 1990~2100 안)로 바뀌었거나 비었으면 저장하지 않는다
    await exec("UPDATE fone_project SET project_date = '2099.01.01' WHERE pro_num = ?", [proNum]);
    await expect(setProjectFlag(proNum, "manager", staff, "", undefined, undefined, "PO 없는 행사")).rejects.toThrow(/2099\.01\.02부터/);
    await exec("UPDATE fone_project SET project_date = '' WHERE pro_num = ?", [proNum]);
    await expect(setProjectFlag(proNum, "manager", staff, "", undefined, undefined, "PO 없는 행사")).rejects.toThrow(/행사일이 없어/);
    await exec("UPDATE fone_project SET project_date = '2026.11.20-2026.11.21' WHERE pro_num = ?", [proNum]);
    expect(await setProjectFlag(proNum, "manager", staff, "", undefined, undefined, "PO 없는 행사")).toBe(true);
    expect(await setProjectFlag(proNum, "manager", staff, "", undefined, undefined, "PO 없는 행사")).toBe(false);
    // 앞 단계(팀장 승인)가 없으면 관리팀 승인은 들어가지 않는다
    expect(await setProjectFlag(proNum, "admin", admin, await proSeen())).toBe(false);
    // 팀장이 화면을 연 뒤(아직 팀장 승인 전) 직원이 견적 줄을 고치면, 그 화면에서 누른 승인은 받지 않는다. 지문이 비어도 받지 않는다
    const leaderSaw = await proSeen();
    await editLineCells(l1, { price: 100000, qty: 2, days: 1, execute: 160000, company: "__t업체", remark: "", adjust: false }, staff.neo_id);
    expect(await proSeen()).not.toBe(leaderSaw);
    await expect(setProjectFlag(proNum, "leader", lead, leaderSaw)).rejects.toThrow(/견적이 바뀌었습니다/);
    await expect(setProjectFlag(proNum, "leader", lead, "")).rejects.toThrow(/견적이 바뀌었습니다/);
    expect((await getProject(proNum))?.confirm_kuckjang).not.toBe("Y");
    // 줄의 페이먼트 진행 상태만 바뀐 것은 결재 내용이 아니라 지문이 그대로다
    const before = await proSeen();
    await exec("UPDATE QUOTATION_LINE SET pay_status = ? WHERE num = ?", [LINE_STATUS.draft, l1]);
    expect(await proSeen()).toBe(before);
    await exec("UPDATE QUOTATION_LINE SET pay_status = ? WHERE num = ?", [LINE_STATUS.registered, l1]);
    expect(await setProjectFlag(proNum, "leader", lead, await proSeen())).toBe(true);
    // 팀장 승인 뒤 내용을 고치면 팀장 승인이 풀린다(승인요청은 그대로). 계산서만 바꾸면 그대로
    const cur = (await getProject(proNum))!;
    const input = {
      client: cur.client ?? "", client_kor: cur.client_kor ?? "", client_name: cur.client_name ?? "", team: "기획실", subteam: "__t결재팀",
      project_quotation: 1000000, start_date: "2026.11.20", end_date: "2026.11.21", project_place: "", project_target: "",
      project_name: cur.project_name ?? "", po_gbn: "N", po_number: "", description: "", common_project: "team",
    };
    expect((await updateProject(proNum, await pver(proNum), input, [{ money: "1", date: "" }], staff, async (_c, r) => {
      // 변경 기록에 남는 저장 후 모습에 새 계산서가 들어 있다 (1차 검토 12)
      expect(r.after?.invoice_money).toBe(JSON.stringify(["1"]));
    })).reopened).toBe(false);
    expect((await getProject(proNum))?.confirm_kuckjang).toBe("Y");
    // 옛 「없음·KA-1」이 저장하면서 「있음·KA-1」로 적히는 것은 같은 PO 라 팀장 승인이 그대로다. 번호가 정말 바뀌면 풀린다
    await exec("UPDATE fone_project SET po_gbn = 'N', po_number = 'KA-1' WHERE pro_num = ?", [proNum]);
    expect((await updateProject(proNum, await pver(proNum), { ...input, po_gbn: "Y", po_number: "KA-1" }, null, staff)).reopened).toBe(false);
    expect(await getProject(proNum)).toMatchObject({ po_gbn: "Y", po_number: "KA-1", confirm_kuckjang: "Y" });
    expect((await updateProject(proNum, await pver(proNum), { ...input, po_gbn: "Y", po_number: "KA-2" }, null, staff)).reopened).toBe(true);
    expect((await getProject(proNum))?.confirm_kuckjang).toBe("N");
    await exec("UPDATE fone_project SET po_gbn = 'N', po_number = '', confirm_kuckjang = 'Y' WHERE pro_num = ?", [proNum]);
    // 종료일을 시작일과 같게 적어 둔 하루짜리는 그대로 저장해도 팀장 승인이 그대로다. 다른 날로 바꾸면 풀린다
    const oneDay = { ...input, start_date: "2026-11-20", end_date: "" };
    await exec("UPDATE fone_project SET project_date = '2026.11.20-2026.11.20' WHERE pro_num = ?", [proNum]);
    for (const end_date of ["", "2026-11-20"]) expect((await updateProject(proNum, await pver(proNum), { ...oneDay, end_date }, null, staff)).reopened).toBe(false);
    expect((await getProject(proNum))?.project_date).toBe("2026.11.20-2026.11.20");
    expect((await updateProject(proNum, await pver(proNum), input, null, staff)).reopened).toBe(true);
    expect((await updateProject(proNum, await pver(proNum), { ...oneDay, end_date: "2026-11-20" }, null, staff)).reopened).toBe(false);
    expect((await getProject(proNum))?.project_date).toBe("2026.11.20");
    await updateProject(proNum, await pver(proNum), input, null, staff);
    await exec("UPDATE fone_project SET confirm_kuckjang = 'Y' WHERE pro_num = ?", [proNum]);
    expect((await updateProject(proNum, await pver(proNum), { ...input, project_place: "코엑스" }, null, staff, async (_c, r) => {
      // 저절로 풀린 팀장 승인도 변경 기록에 남는다 (3차 검토 10)
      expect([r.before.confirm_kuckjang, r.after?.confirm_kuckjang]).toEqual(["Y", "N"]);
    })).reopened).toBe(true);
    expect((await getProject(proNum))?.confirm_kuckjang).toBe("N");
    expect((await getProject(proNum))?.confirm_manager).toBe("Y");
    expect(await setProjectFlag(proNum, "admin", admin, await proSeen())).toBe(false);
    expect(await setProjectFlag(proNum, "leader", lead, await proSeen())).toBe(true);
    // 견적 줄을 고칠 때도 같은 함수로 푼다
    await tx(async (c) => {
      await lockOpenProject(proNum, staff, c);
      expect(await reopenLeaderReview(proNum, staff, "견적 항목 수정", c)).toBe(true);
    });
    expect(await setProjectFlag(proNum, "leader", lead, await proSeen())).toBe(true);
    await setProjectFlag(proNum, "admin", admin, await proSeen());
    expect((await getProject(proNum))?.confirm_admin).toBe("Y");
    // 관리팀 승인 뒤에는 줄을 고치지 못하고, 승인도 풀리지 않는다
    await expect(tx((c) => lockOpenProject(proNum, staff, c))).rejects.toThrow(/그사이 관리팀 승인이 끝난/);
    // 화면을 연 뒤 담당 팀이 바뀌어 볼 수 없게 된 사람의 견적 저장은 잠근 뒤 막는다(항목 추가·수정·순서·복사·삭제가 모두 이 함수를 지난다)
    await expect(tx((c) => lockOpenProject(proNum, { ...staff, neo_subteam: "__t다른팀", neo_manager: "" }, c, true))).rejects.toThrow(/권한이 없습니다/);
    expect(await tx((c) => reopenLeaderReview(proNum, staff, "x", c))).toBe(false);
    const boss = { ...admin, neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" };
    await exec("UPDATE fone_member SET neo_team = '대표', neo_subteam = '대표', neo_manager = 'ceo' WHERE neo_id = ?", [boss.neo_id]);
    await setProjectFlag(proNum, "ceo", boss, await proSeen());
    expect(await rejectProject(proNum, "ceoCancel", boss, "정산 다시")).toBe(true);
    expect((await getProject(proNum))?.confirm_manager).toBe("N");
  });
});

describe("법인카드 열람 범위 (로컬 DB)", () => {
  it("경영관리는 전체, 그 밖에는 자기 팀·공통 프로젝트의 카드와 자기 팀의 일반관리비만", async (ctx) => {
    if (!up) return ctx.skip();
    const { listCardUses } = await import("@/lib/repo/cards");
    const n = async (sql: string, p: unknown[] = []) => Number((await one<{ n: number }>(sql, p))?.n ?? 0);
    const all = await n("SELECT COUNT(*) n FROM CARD_USED");
    const mgmt = { neo_id: "m", neo_name: "관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as never;
    expect((await listCardUses({}, mgmt, 0, 1)).total).toBe(all);
    for (const sub of ["기획1팀", "기획2팀"]) {
      const me = { neo_id: "s", neo_name: "직원", neo_team: "기획실", neo_subteam: sub, neo_manager: "" } as never;
      const expected = await n(
        `SELECT COUNT(*) n FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num
         WHERE (B.pro_num IS NOT NULL AND ((B.team = '기획실' AND B.subteam = ?) OR B.common_project = 'common'))
            OR (B.pro_num IS NULL AND A.neo_subteam = ?)`, [sub, sub]);
      const got = await listCardUses({}, me, 0, 1000);
      expect(got.total).toBe(expected);
      expect(got.total).toBeLessThan(all);
      // 받은 줄 하나하나가 볼 수 있는 것인지 다시 확인
      for (const c of got.list) {
        if (c.event_num) {
          const p = await getProject(c.event_num);
          if (p) expect(p.common_project === "common" || (p.team === "기획실" && p.subteam === sub)).toBe(true);
          else expect(c.neo_subteam).toBe(sub);
        } else expect(c.neo_subteam).toBe(sub);
      }
    }
  });
});

