import { describe, expect, it } from "vitest";
import {
  canDeleteCardUse, canDeleteProject, canEditCardUse, lineAmounts, lineEditable, parseQuoNums, paymentActions, paymentEditable,
  paymentTransition, profitRate, projectActions, requestTransition,
} from "@/lib/rules";
import { canSeeProject, type Member } from "@/lib/roles";
import { composeName, nextCode, splitCode, validCode, yearPrefix } from "@/lib/projectCode";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});
const staff = m({ neo_id: "staff" });
const leader = m({ neo_id: "lead", neo_manager: "기획1팀" });
const admin = m({ neo_id: "adm", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" });
const ceo = m({ neo_id: "boss", neo_team: "경영관리", neo_subteam: "대표", neo_manager: "ceo" });
const flags = (s: string, writeid = "staff") => ({
  writeid, confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3],
});

describe("금액 계산", () => {
  it("견적가 = 단가×수량×일수, 차익 = 견적가−실행가 (쉼표 무시)", () => {
    expect(lineAmounts({ price: "1,000", qty: "3", days: "2", execute: "4,500" })).toEqual({ price: 1000, qty: 3, days: 2, expect: 6000, execute: 4500, benefit: 1500 });
  });
  it("수익률은 이익이 없으면 0", () => {
    expect(profitRate(1000, 800)).toBeCloseTo(20);
    expect(profitRate(1000, 1200)).toBe(0);
    expect(profitRate(0, 0)).toBe(0);
  });
});

describe("프로젝트 4단 승인", () => {
  it("담당 → 팀장 → 관리팀 → 대표 순서", () => {
    expect(projectActions(staff, flags("NNNN"), "lead")).toEqual(["manager"]);
    expect(projectActions(leader, flags("NNNN"), "lead")).toEqual([]);
    expect(projectActions(leader, flags("YNNN"), "lead")).toEqual(["leader"]);
    expect(projectActions(admin, flags("YNNN"), null)).toEqual(["admin"]);
    expect(projectActions(admin, flags("NNNN"), null)).toEqual([]);
    expect(projectActions(ceo, flags("YYNN"), null)).toEqual([]);
    expect(projectActions(ceo, flags("YYYN"), null)).toEqual(["ceo"]);
    expect(projectActions(ceo, flags("YYYY"), null)).toEqual(["ceoCancel"]);
  });
  it("삭제: 경영관리는 언제나, 작성자는 승인 전에만", () => {
    expect(canDeleteProject(staff, flags("NNNN"))).toBe(true);
    expect(canDeleteProject(staff, flags("YNNN"))).toBe(false);
    expect(canDeleteProject(leader, flags("NNNN"))).toBe(false);
    expect(canDeleteProject(admin, flags("YYYY"))).toBe(true);
  });
  it("조회 범위: 경영관리 외에는 자기 국·팀 + 공통 프로젝트", () => {
    expect(canSeeProject(staff, { team: "기획실", subteam: "기획1팀", common_project: "team" })).toBe(true);
    expect(canSeeProject(staff, { team: "기획실", subteam: "기획2팀", common_project: "team" })).toBe(false);
    expect(canSeeProject(staff, { team: "기획실", subteam: "기획2팀", common_project: "common" })).toBe(true);
    expect(canSeeProject(admin, { team: "기획실", subteam: "기획2팀", common_project: "team" })).toBe(true);
  });
});

describe("견적 줄 잠금", () => {
  it("페이먼트등록·관리팀반려만 수정 가능, 관리팀 승인 뒤엔 잠김, 법카 줄은 항상 잠김", () => {
    const open = { confirm_admin: "N", confirm_ceo: "N" };
    expect(lineEditable({ pay_status: "페이먼트등록" }, open)).toBe(true);
    expect(lineEditable({ pay_status: "관리팀반려" }, open)).toBe(true);
    expect(lineEditable({ pay_status: "팀장승인요청중" }, open)).toBe(false);
    expect(lineEditable({ pay_status: "법카사용" }, open)).toBe(false);
    expect(lineEditable({ pay_status: "페이먼트등록" }, { confirm_admin: "Y", confirm_ceo: "N" })).toBe(false);
  });
});

describe("지급요청", () => {
  const pay = (o: Record<string, string | null>) => ({
    pay_wirteid: "staff", REQ_MANAGER: "N", REQ_MANAGER_ID: "lead", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "Y", ...o,
  });
  it("승인요청 자동 통과 단계", () => {
    expect(requestTransition(staff, "lead")).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "lead", lineStatus: "팀장승인요청중" });
    expect(requestTransition(leader, "lead")).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "N", lineStatus: "팀장승인" });
    expect(requestTransition(admin, null)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" });
    expect(requestTransition(ceo, null)).toMatchObject({ REQ_CEO: "Y", lineStatus: "대표승인" });
  });
  it("결재 버튼", () => {
    expect(paymentActions(leader, pay({}))).toEqual(["leaderApprove"]);
    expect(paymentActions(leader, pay({ REQ_MANAGER: "Y" }))).toEqual(["leaderReject"]);
    expect(paymentActions(admin, pay({}))).toEqual(["adminApprove", "adminReject", "delete"]);
    expect(paymentActions(admin, pay({ REQ_MANAGER: "Y", REQ_ADMIN: "Y" }))).toEqual(["adminReject", "delete"]);
    expect(paymentActions(ceo, pay({ REQ_ADMIN: "Y" }))).toEqual(["ceoApprove", "delete"]);
    expect(paymentActions(ceo, pay({ REQ_ADMIN: "Y", REQ_CEO: "Y" }))).toEqual(["ceoReset"]);
    expect(paymentActions(staff, pay({}))).toEqual(["delete"]);
    expect(paymentActions(staff, pay({ REQ_MANAGER: "Y" }))).toEqual([]);
  });
  it("승인요청 전·반려 뒤 재요청 전에는 결재 버튼 없이 삭제만", () => {
    expect(paymentActions(leader, pay({ PAY_STATUS: null }))).toEqual([]);
    expect(paymentActions(admin, pay({ PAY_STATUS: "R" }))).toEqual(["delete"]);
    // 옛 자료: PAY_STATUS 비었지만 팀장 승인이 난 건은 다음 단계 진행
    expect(paymentActions(admin, pay({ PAY_STATUS: null, REQ_MANAGER: "Y" }))).toEqual(["adminApprove", "adminReject", "delete"]);
  });
  it("반려는 사유가 필요하고 PAY_STATUS를 'R'로 (옛 \"R'\" 오타 고침)", () => {
    for (const a of ["leaderReject", "adminReject", "ceoReset"] as const) {
      expect(paymentTransition(a).needsReason).toBe(true);
      expect(paymentTransition(a).set.PAY_STATUS).toBe("R");
    }
    expect(paymentTransition("adminApprove").needsReason).toBe(false);
  });
  it("팀장 승인 뒤엔 지급요청서 수정 불가", () => {
    expect(paymentEditable(null)).toBe(true);
    expect(paymentEditable({ REQ_MANAGER: "N" })).toBe(true);
    expect(paymentEditable({ REQ_MANAGER: "Y" })).toBe(false);
  });
  it("묶음 번호 해석", () => {
    expect(parseQuoNums("2160, 2161,,x,2163")).toEqual([2160, 2161, 2163]);
  });
});

describe("법인카드", () => {
  it("삭제는 작성자만, 프로젝트 승인이 하나라도 나면 불가", () => {
    expect(canDeleteCardUse(staff, { writeID: "staff" }, flags("NNNN"))).toBe(true);
    expect(canDeleteCardUse(staff, { writeID: "staff" }, flags("YNNN"))).toBe(false);
    expect(canDeleteCardUse(admin, { writeID: "staff" }, flags("NNNN"))).toBe(false);
  });
  it("수정은 작성자·경영관리, 관리팀 승인 전까지", () => {
    expect(canEditCardUse(admin, { writeID: "staff" }, flags("YYNN"))).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff" }, flags("YYYN"))).toBe(false);
    expect(canEditCardUse(leader, { writeID: "staff" }, flags("NNNN"))).toBe(false);
  });
});

describe("프로젝트 번호", () => {
  it("행사명 앞 [26001] 나누기·붙이기 (옛 자료의 띄어쓰기 없는 형식 포함)", () => {
    expect(splitCode("[26004] LG CNS AX Fair 2026")).toEqual({ code: "26004", rest: "LG CNS AX Fair 2026" });
    expect(splitCode("[26090]행사")).toEqual({ code: "26090", rest: "행사" });
    expect(splitCode("번호 없는 행사")).toEqual({ code: "", rest: "번호 없는 행사" });
    expect(composeName("26235", " 새 행사 ")).toBe("[26235] 새 행사");
  });
  it("다음 번호: 그해 최대 + 1, 해가 바뀌면 001, 999 다음은 자리 늘림", () => {
    expect(yearPrefix("2026-11-13 14:00:00")).toBe("26");
    expect(nextCode("26", 26234)).toBe("26235");
    expect(nextCode("27", null)).toBe("27001");
    expect(nextCode("26", 26999)).toBe("261000");
    expect(nextCode("26", 261000)).toBe("261001");
    expect(validCode("26001")).toBe(true);
    expect(validCode("2600")).toBe(false);
  });
});
