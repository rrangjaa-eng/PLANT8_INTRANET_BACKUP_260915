/** 연차 신청서: 세지 않은 날, 결재란 칸, 남은 연차 표, 구분마다 그리는 칸. DB 시험은 로컬 DB 에 닿지 않으면 건너뛴다 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { LeavePrint } from "@/components/LeavePrint";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, one, pool } from "@/lib/db";
import { DAY, planKey, workDays, type LeaveKind } from "@/lib/leaveRules";
import { leaveNo, leaveSigns, leftRow, periodDays, skippedText } from "@/lib/leaveSheet";
import { adjustLeave, bookVer, getLeave, leaveBook, planLeave, requestLeave, startLeave } from "@/lib/repo/leave";
import { leaveSheet, type LeaveSheet } from "@/lib/repo/leaveSheet";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { midYear } from "./midYear";

midYear();

const r = (kind: LeaveKind, over: Partial<LeaveSheet["r"]> = {}): LeaveSheet["r"] => ({
  id: 3, neo_id: "x", name: "이예시", team: "기획1팀", kind, start_date: "2027-02-26", end_date: "2027-03-02", start_time: null, reason: "가족 여행", status: "대기", late: 0, left_q: 45,
  lead_id: null, lead_name: null, lead_at: null, ceo_id: null, ceo_name: null, ceo_at: null, end_id: null, end_name: null, end_at: null, end_reason: "", memo: "관리팀만 보는 메모", created_at: "2027-01-04 09:10", q: 8, turn: "팀장", ...over,
});
const lead = { lead_id: "l", lead_name: "김팀장", lead_at: "2027-01-04 11:00" }, ceo = { ceo_id: "c", ceo_name: "홍대표", ceo_at: "2027-01-05 10:00" };

describe("신청서 글자", () => {
  it("세지 않은 날은 주말과 휴일 이름으로 적는다", () => {
    const off = new Map([["2027-03-03", "회사 휴일"]]);
    expect(skippedText("2027-02-26", "2027-03-02", ["2027-02-26", "2027-03-02"], off)).toBe("주말 2일, 삼일절");
    expect(skippedText("2027-03-02", "2027-03-04", ["2027-03-02", "2027-03-04"], off)).toBe("회사 휴일");
    expect(skippedText("2027-03-02", "2027-03-04", ["2027-03-02", "2027-03-03", "2027-03-04"], off)).toBe(""); // 신청한 뒤에 생긴 휴일은 센 날이다
    expect(skippedText("2027-01-12", "2027-01-14", ["2027-01-12", "2027-01-14"], off)).toBe(""); // 다른 신청(병가)으로 나뉜 근무일
  });
  it("신청번호와 기간", () => {
    expect(leaveNo(r("연차"))).toBe("27-0003");
    expect([periodDays("2027-01-08", "2027-01-08"), periodDays("2027-02-26", "2027-03-02")]).toEqual(["2027.01.08 (금)", "2027.02.26 (금) ~ 2027.03.02 (화)"]);
  });
  it("결재란은 필요한 칸만, 승인 전은 빈칸", () => {
    const cells = (x: LeaveSheet["r"]) => leaveSigns(x, x.turn).map((s) => `${s.title}:${s.name}${s.state}${s.at}`);
    const me = "담당:이예시신청2027.01.04", l = "팀장:김팀장승인2027.01.04", c = "대표:홍대표승인2027.01.05";
    expect(cells(r("연차"))).toEqual([me, "팀장:", "대표:"]);
    expect(cells(r("연차", { ...lead, turn: "대표" }))).toEqual([me, l, "대표:"]);
    expect(cells(r("연차", { ...lead, ...ceo, status: "승인", turn: null }))).toEqual([me, l, c]);
    expect(cells(r("반반차"))).toEqual([me, "팀장:"]);
    expect(cells(r("재택", { ...lead, status: "승인", turn: null }))).toEqual([me, l]);
    expect(cells(r("재택", { turn: "대표" }))).toEqual([me, "대표:"]); // 팀장 없는 팀
    expect(cells(r("연차", { ...ceo, status: "승인", turn: null }))).toEqual([me, c]);
  });
  it("남은 연차 표는 저장된 남은 연차에 맞춘다", () => {
    expect(leftRow(60, 8, 45)).toEqual({ granted: 60, before: 7, q: 8, left: 45 });
    expect(leftRow(60, 4, 60).before).toBe(0);
  });
});

describe("신청서 칸", () => {
  const draw = (s: Partial<LeaveSheet> & { r: LeaveSheet["r"] }) => renderToStaticMarkup(createElement(LeavePrint, {
    sheet: { hire: "2024-03-04", until: ["2027-08-31", "2027-12-31"], skipped: "주말 2일, 삼일절", left: leftRow(60, 8, 45), full: true, next: null, leftAfter: 45, nextAfter: null, ...s }, site: "PLANT8", logo: { src: "/logo.png", alt: "PLANT8" } as never, printed: { at: Date.parse("2027-01-05T06:30:00Z"), by: "이예시" },
  })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("연차", () => {
    const t = draw({ r: r("연차") });
    for (const x of ["연차 신청서", "신청번호 27-0003 · 신청일 2027.01.04", "2027.08.31, 2027.12.31", "2일 (주말 2일, 삼일절 제외)", "15일 1.75일 2일 11.25일", "출력일 2027.01.05 15:30 · 이예시"]) expect(t).toContain(x);
    expect(t).not.toContain("관리팀만 보는 메모");
  });
  it("휴가와 재택은 연차 칸을 뺀다", () => {
    const sick = draw({ r: r("병가", { left_q: null }), until: [], left: null }), home = draw({ r: r("재택", { q: 0, left_q: null }), until: [], left: null });
    for (const x of ["휴가 신청서", "병가(무급)", "사용 휴가 2일"]) expect(sick).toContain(x);
    for (const t of [sick, home]) for (const x of ["사용 연차", "사용 기한", "남은 연차"]) expect(t).not.toContain(x);
    expect(home).not.toMatch(/사용 휴가|0일|제외/);
  });
});

describe("신청서 자료", () => {
  const T = "__t연지팀", who = (id: string, sub: string, m = ""): Member => ({ neo_no: 0, neo_id: `__t_ls_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: m, neo_auth: 1, neo_mail: null });
  const staff = who("a", T), adm = who("adm", "관리팀"), today = kstTodayIso(), y = Number(today.slice(0, 4)), none = async () => undefined;
  let up = false, had = false, was: { v: string } | undefined;
  const clean = async () => {
    await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id = ?", [staff.neo_id]);
    for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [staff.neo_id]);
    await exec("DELETE FROM fone_member WHERE neo_id IN (?)", [[staff.neo_id, adm.neo_id]]);
  };
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    await applySchema(pool());
    await clean();
    had = true;
    was = await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'leaveOn'");
    for (const m of [staff, adm]) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager]);
    await exec("INSERT INTO app_setting (k, v, updated_at) VALUES ('leaveOn', 'Y', NOW()) AS n ON DUPLICATE KEY UPDATE v = n.v");
  }, 60_000);
  afterAll(async () => { if (had) { await clean(); await exec(was ? "UPDATE app_setting SET v = ? WHERE k = 'leaveOn'" : "DELETE FROM app_setting WHERE k = 'leaveOn'", was ? [was.v] : []); } });
  it("앞 신청을 취소하거나 연차를 더해도 이미 낸 신청서의 표는 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    await startLeave(adm, staff.neo_id, { hire_date: `${y - 4}-03-02`, start_date: `${y}-01-01`, lefts: [{ to: `${y + 1}-12-31`, q: 10 * DAY }] }, bookVer(await leaveBook(staff.neo_id)), none);
    const days = workDays(addDaysIso(today, 1), addDaysIso(today, 40)), ask = async (d: string) => {
      const v = { kind: "연차" as const, start_date: d, end_date: d, start_time: null, reason: "" };
      return (await requestLeave(staff, v, planKey(await planLeave(staff, v)), none))[0];
    };
    const first = await ask(days[0]), id = await ask(days[1]), sheet = async () => (await leaveSheet((await getLeave(id))!, staff)).left;
    const was = { granted: 40, before: 4, q: 4, left: 32 };
    expect(await sheet()).toEqual(was);
    await exec("UPDATE app_leave_request SET status = '취소' WHERE id = ?", [first]);
    const add = await adjustLeave(adm, staff.neo_id, { kind: "추가", from: today, to: `${y + 1}-12-31`, q: 4, reason: "포상" }, none);
    await exec("UPDATE app_leave_lot SET created_at = DATE_ADD(created_at, INTERVAL 5 MINUTE) WHERE id = ?", [add]);
    expect(await sheet()).toEqual(was);
  });
});
