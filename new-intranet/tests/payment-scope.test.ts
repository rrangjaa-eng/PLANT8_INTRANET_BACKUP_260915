import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 다른 DB 테스트와 같이 로컬 접속 정보를 읽는다 (없으면 접속이 거부되어 실패했다)
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { one, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { canSeePayment, listPayments, visiblePaymentNums } from "@/lib/repo/payments";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});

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
  // 사용자 결정 2026-11-26: 결재 칸에 내 이름이 남아 있어도, 지금 내가 결재할 수 있는 건만 본다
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
  afterAll(async () => { await pool().end(); });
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
          // 남이 쓴 건은 관리팀 승인 전(내가 아직 결재할 수 있는 건)만
          if (p.pay_wirteid?.trim() !== me.neo_id) expect((p.REQ_ADMIN ?? "").trim()).not.toBe("Y");
        }
    }
  });
});

describe("법인카드 열람 범위 (사용자 결정 2026-11-25)", () => {
  it("행사 없는 내역: 같은 팀·등록한 본인·경영관리, 「대표」 팀 내역은 경영관리만", async () => {
    const { canSeeCardUse } = await import("@/lib/repo/cards");
    const staff = m({ neo_id: "kelly", neo_subteam: "기획2팀" });
    const other = m({ neo_id: "x", neo_subteam: "기획1팀" });
    const admin = m({ neo_id: "manage", neo_team: "경영관리", neo_subteam: "관리팀" });
    const sameTeam = { neo_subteam: "기획2팀", writeID: "zz" };
    const ownOtherTeam = { neo_subteam: "기획1팀", writeID: "kelly" };
    const ceoRow = { neo_subteam: "대표", writeID: "kelly" };
    expect(canSeeCardUse(staff, sameTeam, null)).toBe(true);
    expect(canSeeCardUse(other, sameTeam, null)).toBe(false);
    expect(canSeeCardUse(staff, ownOtherTeam, null)).toBe(true);
    expect(canSeeCardUse(staff, ceoRow, null)).toBe(false);
    expect(canSeeCardUse(admin, ceoRow, null)).toBe(true);
  });
});
