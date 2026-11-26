import fs from "node:fs";
import { afterAll, describe, expect, it } from "vitest";

// 다른 DB 테스트와 같이 로컬 접속 정보를 읽는다 (없으면 접속이 거부되어 실패했다)
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
import { pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { canSeePayment, listPayments, visiblePaymentNums } from "@/lib/repo/payments";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});

describe("지급요청 열람 범위 (규칙)", () => {
  const pay = { pay_wirteid: "kim", REQ_MANAGER_ID: "bear" };
  it("경영관리는 전부", () => expect(canSeePayment(m({ neo_team: "경영관리", neo_subteam: "관리팀", neo_id: "x" }), pay, "기획2팀")).toBe(true));
  it("일반 직원은 자기가 올린 것만", () => {
    expect(canSeePayment(m({ neo_id: "kim" }), pay, "기획1팀")).toBe(true);
    expect(canSeePayment(m({ neo_id: "lee" }), pay, "기획1팀")).toBe(false);
  });
  it("팀장은 자기 팀원이 올린 것과 자기 결재 대상", () => {
    expect(canSeePayment(m({ neo_id: "boss", neo_manager: "기획1팀" }), pay, "기획1팀")).toBe(true);
    expect(canSeePayment(m({ neo_id: "boss2", neo_manager: "기획2팀", neo_subteam: "기획2팀" }), pay, "기획1팀")).toBe(false);
    expect(canSeePayment(m({ neo_id: "bear", neo_manager: "기획2팀", neo_subteam: "기획2팀" }), pay, "기획1팀")).toBe(true);
  });
});

describe("지급요청 열람 범위 (로컬 DB)", () => {
  afterAll(async () => { await pool().end(); });
  it("목록과 한 건 판단이 같은 결과를 낸다", async () => {
    const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage')");
    for (const me of members) {
      const { list, total } = await listPayments({}, me, 0, 100000);
      expect(list.length).toBe(total);
      const vis = await visiblePaymentNums(me, list);
      expect(vis.size).toBe(list.length); // 목록에 나온 건 모두 열 수 있다
      if (me.neo_team !== "경영관리" && !(me.neo_manager ?? "").trim()) for (const p of list) expect([p.pay_wirteid?.trim(), p.REQ_MANAGER_ID?.trim()]).toContain(me.neo_id);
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
