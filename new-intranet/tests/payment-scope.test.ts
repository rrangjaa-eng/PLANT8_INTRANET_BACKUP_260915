import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 다른 DB 테스트와 같이 로컬 접속 정보를 읽는다 (없으면 접속이 거부되어 실패했다)
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { exec, one, pool, rows } from "@/lib/db";
import { listCardUses } from "@/lib/repo/cards";
import type { Member } from "@/lib/roles";
import { canSeePayment, listPayments, visiblePaymentNums } from "@/lib/repo/payments";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});

// DB 연결은 파일의 모든 시험이 끝난 뒤에 닫는다(먼저 닫으면 뒤 시험이 DB 없음으로 건너뛴다)
afterAll(async () => { await pool().end(); });

describe("지급요청 열람 범위 (규칙)", () => {
  // 승인요청이 올라와 팀장 결재를 기다리는 건. 작성자 kim 의 지금 팀장은 bear
  const pay = { pay_wirteid: "kim", REQ_MANAGER_ID: "bear", PAY_STATUS: "Y", REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", leader_now: "bear" };
  it("경영관리는 전부", () => expect(canSeePayment(m({ neo_team: "경영관리", neo_subteam: "관리팀", neo_id: "x" }), pay, "기획2팀")).toBe(true));
  it("일반 직원은 자기가 올린 것만", () => {
    expect(canSeePayment(m({ neo_id: "kim" }), pay, "기획1팀")).toBe(true);
    expect(canSeePayment(m({ neo_id: "lee" }), pay, "기획1팀")).toBe(false);
  });
  it("팀장은 자기 팀원이 올린 것과 자기 결재를 기다리는 것", () => {
    expect(canSeePayment(m({ neo_id: "boss", neo_manager: "기획1팀" }), pay, "기획1팀")).toBe(true);
    expect(canSeePayment(m({ neo_id: "boss2", neo_manager: "기획2팀", neo_subteam: "기획2팀" }), pay, "기획1팀")).toBe(false);
    expect(canSeePayment(m({ neo_id: "bear", neo_manager: "기획2팀", neo_subteam: "기획2팀" }), pay, "기획1팀")).toBe(true);
  });
  // 결재 칸에 내 이름이 남아 있어도, 지금 내가 결재할 수 있는 건만 본다
  it("예전에 결재한 사람: 결재가 끝난 건은 보이지 않는다", () => {
    const old = m({ neo_id: "bear", neo_manager: "", neo_subteam: "기획2팀" }); // 지금은 직원
    expect(canSeePayment(old, { ...pay, REQ_MANAGER: "Y", REQ_ADMIN: "Y" }, "기획1팀")).toBe(false); // 관리팀 승인까지 끝남
    expect(canSeePayment(old, { ...pay, REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "Y" }, "기획1팀")).toBe(false);
    expect(canSeePayment(old, { ...pay, REQ_MANAGER: "Y" }, "기획1팀")).toBe(true); // 내가 승인했고 관리팀 승인 전: 아직 반려할 수 있다
    expect(canSeePayment(old, { ...pay, PAY_STATUS: "R" }, "기획1팀")).toBe(false); // 반려되어 다시 요청 전
    expect(canSeePayment(old, { ...pay, leader_now: "helen" }, "기획1팀")).toBe(false); // 팀장 결재 전이고 지금 팀장이 따로 있다
    expect(canSeePayment(old, { ...pay, leader_now: null }, "기획1팀")).toBe(true); // 지금 팀장이 없으면 결재 칸에 적힌 사람이 결재한다
  });
});

describe("지급요청 열람 범위 (로컬 DB)", () => {
  // DB에 닿지 않으면 다른 DB 시험처럼 건너뛴다(GitHub 자동 검사에는 DB가 없다)
  let up = false;
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
  it("목록과 한 건 판단이 같은 결과를 낸다", async (ctx) => {
    if (!up) return ctx.skip();
    const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage')");
    for (const me of members) {
      const { list, total } = await listPayments({}, me, 0, 100000);
      expect(list.length).toBe(total);
      const vis = await visiblePaymentNums(me, list);
      expect(vis.size).toBe(list.length); // 목록에 나온 건 모두 열 수 있다
      if (me.neo_team !== "경영관리" && !(me.neo_manager ?? "").trim())
        for (const p of list) {
          expect([p.pay_wirteid?.trim(), p.REQ_MANAGER_ID?.trim()]).toContain(me.neo_id);
          // 남이 쓴 건은 내가 아직 결재할 수 있는 건만: 대표 승인 전이고, 내가 팀장 승인을 했으면 관리팀 승인 전
          if (p.pay_wirteid?.trim() !== me.neo_id) {
            expect((p.REQ_CEO ?? "").trim()).not.toBe("Y");
            if ((p.REQ_MANAGER ?? "").trim() === "Y") expect((p.REQ_ADMIN ?? "").trim()).not.toBe("Y");
          }
        }
    }
  });
});

describe("법인카드 열람 범위 (사용자 결정 2026-11-25, 로컬 DB)", () => {
  // 화면 목록(listCardUses)이 실제로 거르는 결과로 본다. 시험용 행사 없는 내역 3건을 넣고 끝에 지운다
  const MARK = "__t_scope_card";
  let up = false;
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
  afterAll(async () => { if (up) await exec("DELETE FROM CARD_USED WHERE used_reason LIKE ?", [`${MARK.replace(/_/g, "\\_")}%`]); });
  it("행사 없는 내역: 같은 팀·등록한 본인·경영관리, 「대표」 팀 내역은 경영관리만", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (tag: string, subteam: string, writer: string) =>
      exec("INSERT INTO CARD_USED (neo_subteam, writeID, gubun, used_reason, used_money, used_date) VALUES (?, ?, '일반관리비', ?, 1000, '2026.11.01')",
        [subteam, writer, `${MARK}_${tag}`]);
    await add("same", "기획2팀", "zz");
    await add("own", "기획1팀", "kelly");
    await add("ceo", "대표", "kelly");
    const seen = async (me: Member) =>
      (await listCardUses({ text: MARK }, me, 0, 100)).list.map((r) => (r.used_reason ?? "").slice(MARK.length + 1)).sort();
    const staff = m({ neo_id: "kelly", neo_subteam: "기획2팀" });
    const other = m({ neo_id: "x", neo_subteam: "기획1팀" });
    const admin = m({ neo_id: "manage", neo_team: "경영관리", neo_subteam: "관리팀" });
    expect(await seen(staff)).toEqual(["own", "same"]);
    expect(await seen(other)).toEqual(["own"]); // 기획1팀이 쓴 내역(등록은 kelly)은 기획1팀 직원도 본다
    expect(await seen(admin)).toEqual(["ceo", "own", "same"]);
  });
});

describe("결재 대기 목록(mine)과 결재 단추가 같은 규칙 (로컬 DB, 2026-12-17 G4-02·G4-03)", () => {
  let up = false;
  const made: number[] = [];
  beforeAll(async () => { up = await one("SELECT 1").then(() => true, () => false); });
  afterAll(async () => { if (up && made.length) await exec(`DELETE FROM QUOTATION_PAYMENT WHERE num IN (${made.join(",")})`); });
  it("단계마다 SQL로 고른 건 = 단추 규칙(paymentActions)으로 고른 건", async (ctx) => {
    if (!up) return ctx.skip();
    const { paymentActions } = await import("@/lib/rules");
    const pro = await one<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num DESC LIMIT 1");
    // 단계 조합: 요청 전·팀장 대기·관리팀 선승인·팀장 승인·둘 다 승인·대표 승인·반려
    const states = [["N", "N", "N", "N"], ["Y", "N", "N", "N"], ["Y", "N", "Y", "N"], ["Y", "Y", "N", "N"], ["Y", "Y", "Y", "N"], ["Y", "Y", "Y", "Y"], ["R", "N", "N", "N"]];
    for (const writer of ["kelly", "dlsrb388", "helen", "manage", "bear"])
      for (const leaderCol of ["helen", "bear", null])
        for (const [st, mg, ad, ce] of states) {
          const r = await exec(
            "INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, pay_wirteid, REQ_MANAGER_ID, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '', '1000', ?, ?, ?, ?, ?, ?)",
            [pro?.pro_num ?? 0, writer, leaderCol, st, mg, ad, ce],
          );
          made.push(r.insertId);
        }
    const steps = [["K", "leaderApprove"], ["A", "adminApprove"], ["Y", "ceoApprove"]] as const;
    const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage','buster')");
    let compared = 0;
    for (const me of members)
      for (const [confirm, approve] of steps) {
        const all = (await listPayments({ confirm }, me, 0, 100000)).list;
        const byRule = all.filter((p) => paymentActions(me, p).includes(approve)).map((p) => p.num).sort((a, b) => a - b);
        const { list, total } = await listPayments({ confirm, mine: true }, me, 0, 100000);
        expect(total).toBe(list.length);
        expect(list.map((p) => p.num).sort((a, b) => a - b), `${me.neo_id} ${confirm}`).toEqual(byRule);
        compared += byRule.length;
      }
    expect(compared).toBeGreaterThan(0);
  });
});
