/**
 * 로컬 DB(옛 9/15 덤프를 올린 MySQL)로 업무 흐름을 끝까지 돌려 본다. 만든 자료는 끝에 지운다.
 * DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { LINE_STATUS, requestTransition } from "@/lib/rules";
import { nextCode } from "@/lib/projectCode";
import { childCounts, codePrefixFor, deleteProject, ensureCodeSeq, getProject, insertProject, issuedMax, maxCodeForYear, resetProjectFlags, setProjectFlag, updateProject } from "@/lib/repo/projects";
import { getLines, insertLine, lineSums } from "@/lib/repo/lines";
import { applyPaymentAction, deletePayment, getPayment, paymentForLine, requestPayment, savePayment } from "@/lib/repo/payments";
import { deleteCardUse, getCardUse, insertCardUses, updateCardUse } from "@/lib/repo/cards";

const staff: Member = { neo_no: 0, neo_id: "__t_staff", neo_name: "테스트직원", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const lead: Member = { ...staff, neo_id: "__t_lead", neo_name: "테스트팀장", neo_manager: "기획1팀" };
const admin: Member = { ...staff, neo_id: "__t_admin", neo_name: "테스트관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };

let up = false;
let proNum = 0;
const extra: number[] = [];
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
});
afterAll(async () => {
  if (up && proNum) {
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE pro_num = ?", [proNum]);
    await exec("DELETE FROM CARD_USED WHERE event_num = ?", [proNum]);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum]);
    await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [proNum]);
    await deleteProject(proNum);
  }
  if (up) for (const n of extra) await deleteProject(n);
  if (up) await exec("DELETE FROM app_project_code_seq WHERE prefix IN ('27','28')").catch(() => {});
  await pool().end();
});

const base = {
  client: "__t", client_kor: "테스트고객", client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 0,
  start_date: "2027.01.05", end_date: "", project_place: "", project_target: "", project_name: "__채번테스트",
  po_gbn: "N", po_number: "", description: "", common_project: "team",
};

describe("프로젝트 자동 채번 (로컬 DB)", () => {
  it("해가 바뀌면 YY001부터, 동시에 등록해도 겹치지 않음, 수정해도 번호 유지, 기존 번호 이어 쓰기", async (ctx) => {
    if (!up) return ctx.skip();
    await ensureCodeSeq();
    await exec("DELETE FROM app_project_code_seq WHERE prefix IN ('27','28')");
    expect(await maxCodeForYear("27")).toBeNull();
    // 번호의 해는 등록하는 해(2026)가 아니라 행사 시작일(2027)의 해
    const a = await insertProject(base, staff.neo_id, null, "2026-12-20 09:00:00");
    extra.push(a.id);
    expect(a.code).toBe("27001");
    // 동시에 5건
    const many = await Promise.all(Array.from({ length: 5 }, () => insertProject(base, staff.neo_id, null, "2027-01-02 09:01:00")));
    many.forEach((m) => extra.push(m.id));
    expect(many.map((m) => m.code).sort()).toEqual(["27002", "27003", "27004", "27005", "27006"]);
    // 행사명에 번호를 같이 적어도 두 번 붙지 않음, 수정 때 번호 유지
    await updateProject(a.id, { ...base, project_name: "[27001] 이름 바꿈" });
    expect((await getProject(a.id))?.project_name).toBe("[27001] 이름 바꿈");
    await updateProject(a.id, { ...base, project_name: "다시 바꿈" });
    expect((await getProject(a.id))?.project_name).toBe("[27001] 다시 바꿈");
    expect(nextCode("27", await issuedMax("27"))).toBe("27007");
    // 수정으로는 번호가 바뀌지 않는다 (직접 적은 번호·행사명에 섞어 적은 번호 모두 무시)
    await updateProject(a.id, { ...base, code: "27999", project_name: "[27998] 번호 바꾸려 함" });
    expect((await getProject(a.id))?.project_name).toBe("[27001] 번호 바꾸려 함");
    // 행사일을 다른 해로 고쳐도 번호는 그대로
    await updateProject(a.id, { ...base, start_date: "2028.03.01" });
    expect((await getProject(a.id))?.project_name).toMatch(/^\[27001\]/);
    // 가장 큰 번호의 프로젝트를 지워도 그 번호는 다시 나오지 않는다
    const last = await insertProject(base, staff.neo_id, null, "2027-01-04 09:00:00");
    expect(last.code).toBe("27007");
    await deleteProject(last.id);
    expect(await maxCodeForYear("27")).toBe(27006);
    const after = await insertProject(base, staff.neo_id, null, "2027-01-05 09:00:00");
    extra.push(after.id);
    expect(after.code).toBe("27008");
    // 번호를 직접 정해 넣을 수 없다 (code 를 넘겨도 자동 번호)
    const forced = await insertProject({ ...base, code: "27001" }, staff.neo_id, null, "2027-01-06 09:00:00");
    extra.push(forced.id);
    expect(forced.code).toBe("27009");
    // 시작일이 없으면 등록하는 해
    expect(codePrefixFor(null, "2026-11-25 10:00:00")).toBe("26");
    expect(codePrefixFor("2027-01-05", "2026-11-25 10:00:00")).toBe("27");
  });
});

describe("업무 흐름 (로컬 DB)", () => {
  it("프로젝트 → 견적 줄 → 묶음 지급요청 → 결재·반려 → 법카 → 정리", async (ctx) => {
    if (!up) return ctx.skip();
    const expected = nextCode("26", await issuedMax("26"));
    const made = await insertProject(
      {
        client: "__t", client_kor: "테스트고객", client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 1000000,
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
    const l1 = await insertLine(proNum, { ...cat, price: 100000, qty: 2, days: 1, execute: 150000, company: "__t업체" }, staff.neo_id);
    const l2 = await insertLine(proNum, { ...cat, price: 50000, qty: 1, days: 2, execute: 80000, company: "__t업체" }, staff.neo_id);
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 230000 });

    // 묶음 지급요청: 저장 → 줄 '임시저장'
    const payNum = await savePayment({
      existing: undefined, proNum, lineNums: [l1, l2], writer: staff, leaderId: lead.neo_id, actor: staff,
      input: { pay_money: "230,000", tax: "부가세", pay_name: "", pay_phone: "", pay_date: "2026.11.25", pay_account: "", remark: "무대 설치" },
    });
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.draft, LINE_STATUS.draft]);
    expect((await paymentForLine(proNum, l2))?.num).toBe(payNum);
    expect((await getPayment(payNum))?.com_name).toBe("__t업체");
    // 같은 줄로 한 번 더 저장하면(연타·동시 저장) 두 번째는 거절되어 한 장만 남는다
    await expect(savePayment({
      existing: undefined, proNum, lineNums: [l1], writer: staff, leaderId: lead.neo_id, actor: staff,
      input: { pay_money: "1", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "x" },
    })).rejects.toThrow(/이미 지급요청/);

    // 직원 승인요청 → 팀장 승인 → 관리팀 반려(사유)
    expect(await requestPayment(payNum, () => requestTransition(staff, lead.neo_id), staff)).toBe(true);
    // 두 번 눌러도 요청은 한 번만 기록된다
    expect(await requestPayment(payNum, () => requestTransition(staff, lead.neo_id), staff)).toBe(false);
    expect((await getLines(proNum, [l1]))[0].pay_status).toBe(LINE_STATUS.requested);
    expect(await applyPaymentAction(payNum, "leaderApprove", lead, "")).not.toBeNull();
    // 이미 승인한 것을 다시 눌러도 아무 일도 일어나지 않는다
    expect(await applyPaymentAction(payNum, "leaderApprove", lead, "")).toBeNull();
    expect((await getPayment(payNum))?.REQ_MANAGER_NAME).toBe("테스트팀장");
    await applyPaymentAction(payNum, "adminReject", admin, "금액 확인 필요");
    const rejected = await getPayment(payNum);
    expect(rejected).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", PAY_STATUS: "R" });
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.adminRejected, LINE_STATUS.adminRejected]);
    const log = await rows<{ action: string; reason: string | null }>(
      "SELECT action, reason FROM app_approval_log WHERE target='payment' AND target_num = ? ORDER BY id", [payNum]);
    expect(log.map((x) => x.action)).toEqual(["request", "leaderApprove", "adminReject"]);
    expect(log[2].reason).toBe("금액 확인 필요");

    // 삭제하면 줄은 다시 '페이먼트등록'
    expect(await deletePayment(payNum, admin)).not.toBeNull();
    expect(await deletePayment(payNum, admin)).toBeNull();
    expect((await getLines(proNum, [l1, l2])).map((l) => l.pay_status)).toEqual([LINE_STATUS.registered, LINE_STATUS.registered]);

    // 법카 2줄 → 견적 줄 2개(견적 0, 실행 = 금액), 수정해도 작성자 유지
    const ids = await insertCardUses(
      { ...cat, gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "0000", event_num: proNum, event_tit: "t", event_date: "t", used_date: "2026-11-20", writer: "테스트직원", used_name: "테스트직원" },
      [{ reason: "식대", money: 30000, remark: "" }, { reason: "택시", money: 12000, remark: "" }],
      staff.neo_id,
    );
    expect(ids).toHaveLength(2);
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 272000 });
    await updateCardUse(ids[0], { ...cat, gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "0000", event_num: proNum, event_tit: "t", event_date: "t", used_date: "2026-11-20", writer: "x", used_name: "x" }, { reason: "식대", money: 35000, remark: "" });
    expect((await getCardUse(ids[0]))?.writeID).toBe(staff.neo_id);
    expect(await lineSums(proNum)).toEqual({ expect: 300000, execute: 277000 });
    await deleteCardUse(ids[1]);
    expect(await childCounts(proNum)).toEqual({ lines: 3, payments: 0, cards: 1 });

    // 일반관리비: 행사 없이 등록되고 견적 줄을 만들지 않는다. 고치고 지워도 프로젝트 합계는 그대로
    const sumsBefore = await lineSums(proNum);
    const gen = { ...cat, gubun: "일반관리비", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: "0000", event_num: null, event_tit: "", event_date: "", used_date: "2026.11.20", writer: "테스트직원", used_name: "테스트직원" };
    const [g] = await insertCardUses(gen, [{ reason: "야근 식대", money: 9000, remark: "" }], staff.neo_id);
    const saved = await getCardUse(g);
    expect([saved?.gubun, saved?.event_num, saved?.cate1_num, saved?.used_money]).toEqual(["일반관리비", null, null, 9000]);
    await updateCardUse(g, gen, { reason: "야근 식대", money: 9500, remark: "" });
    expect((await getCardUse(g))?.used_money).toBe(9500);
    expect(await lineSums(proNum)).toEqual(sumsBefore);
    expect(await childCounts(proNum)).toEqual({ lines: 3, payments: 0, cards: 1 });
    await deleteCardUse(g);
    expect(await getCardUse(g)).toBeUndefined();

    // 프로젝트 승인·취소
    expect(await setProjectFlag(proNum, "manager", staff)).toBe(true);
    expect(await setProjectFlag(proNum, "manager", staff)).toBe(false);
    await setProjectFlag(proNum, "admin", admin);
    expect((await getProject(proNum))?.confirm_admin).toBe("Y");
    await setProjectFlag(proNum, "ceo", admin);
    expect(await resetProjectFlags(proNum, admin)).toBe(true);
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

