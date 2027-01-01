import { describe, expect, it } from "vitest";
import {
  canDeleteProject, cardUseBlock, lockedProject, canSeeCardUse, canEditProject, lineAmounts, lineEditable, lineStateOf, LINE_STATUS, parseQuoNums, paymentActions, paymentEditable, paymentStuckNoLeader,
  paymentRequestable, paymentTransition, profitRate, rateText, isLoss, projectActions, projectRequestWait, projectRequestWaitFor, requestTransition, stuckNoLeader,
} from "@/lib/rules";
import { canSeeProject, requestLevel, type Member } from "@/lib/roles";
import { composeName, nextCode, shownName, splitCode, yearPrefix } from "@/lib/projectCode";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});
const staff = m({ neo_id: "staff" });
const leader = m({ neo_id: "lead", neo_manager: "기획1팀" });
const admin = m({ neo_id: "adm", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" });
const ceo = m({ neo_id: "boss", neo_team: "경영관리", neo_subteam: "대표", neo_manager: "ceo" });
// 행사일은 지난 날로 둔다: 승인요청은 행사가 끝난 뒤에만 되므로(행사일 시험은 아래 「완료 승인 요청 시점」)
const flags = (s: string, writeid = "staff", project_date: string | null = "2020.01.01") => ({
  writeid, confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3], project_date,
});

describe("금액 계산", () => {
  it("견적가 = 단가×수량×일수, 차익 = 견적가−실행가 (쉼표 무시)", () => {
    expect(lineAmounts({ price: "1,000", qty: "3", days: "2", execute: "4,500" })).toEqual({ price: 1000, qty: 3, days: 2, expect: 6000, execute: 4500, benefit: 1500 });
  });
  it("수익률: 손해는 음수, 견적이 0이면 셈하지 않는다", () => {
    expect(profitRate(1000, 800)).toBeCloseTo(20);
    expect(profitRate(1000, 1200)).toBeCloseTo(-20);
    expect(profitRate(0, 0)).toBeNull();
    expect(profitRate(0, 500)).toBeNull();
    expect(rateText(1000, 800)).toBe("20.00%");
    expect(rateText(78_240_000, 123_290_546)).toBe("-57.58%");
    expect(rateText(0, 500)).toBe("—");
    expect(rateText(1000, 0)).toBe("—"); // 실행가 미입력은 100%가 아니다
    expect(rateText(1000, 1000)).toBe("0.00%");
    expect(isLoss(1000, 1200)).toBe(true);
    expect(isLoss(0, 1200)).toBe(false);
  });
});

describe("프로젝트 4단 승인", () => {
  it("담당 → 팀장 → 관리팀 → 대표 순서", () => {
    expect(projectActions(staff, flags("NNNN"), "lead")).toEqual(["manager"]);
    expect(projectActions(leader, flags("NNNN"), "lead")).toEqual([]);
    expect(projectActions(leader, flags("YNNN"), "lead")).toEqual(["leader", "leaderReject"]);
    // 담당 팀에 팀장이 없으면 관리팀이 건너뛰어 승인하지 못하고 팀장 단계에서 멈춘다
    expect(projectActions(admin, flags("YNNN"), null)).toEqual([]);
    expect(stuckNoLeader(flags("YNNN"), null)).toBe(true);
    expect(stuckNoLeader(flags("YNNN"), "lead")).toBe(false);
    expect(stuckNoLeader(flags("NNNN"), null)).toBe(false);
    expect(stuckNoLeader(flags("YYNN"), null)).toBe(false);
    expect(projectActions(admin, flags("YYNN"), null)).toEqual(["admin", "adminReject"]);
    // 팀 칸이 「경영관리」인 관리팀 계정도 다른 화면과 같이 관리팀 승인을 한다
    expect(projectActions(m({ neo_id: "adm2", neo_team: "경영관리", neo_subteam: "경영관리", neo_manager: "admin" }), flags("YYNN"), "lead")).toEqual(["admin", "adminReject"]);
    expect(projectActions(admin, flags("NNNN"), null)).toEqual([]);
    expect(projectActions(ceo, flags("YYNN"), null)).toEqual([]);
    expect(projectActions(ceo, flags("YYYN"), null)).toEqual(["ceo", "ceoReject"]);
    expect(projectActions(ceo, flags("YYYY"), null)).toEqual(["ceoCancel"]);
  });
  it("공통 프로젝트라도 담당 팀 팀장만 팀장 승인, 팀장 승인 전에는 관리팀 승인 불가", () => {
    const other = m({ neo_id: "lead2", neo_subteam: "기획2팀", neo_manager: "기획2팀" });
    expect(projectActions(other, flags("YNNN"), "lead")).toEqual([]);
    expect(projectActions(admin, flags("YNNN"), "lead")).toEqual([]);
    expect(projectActions(admin, flags("YYNN"), "lead")).toEqual(["admin", "adminReject"]);
    // 관리팀 승인 뒤에는 팀장 승인 버튼이 남지 않는다
    expect(projectActions(leader, flags("YNYN"), "lead")).toEqual([]);
  });
  it("완료 승인 요청 시점: 견적엔 승인이 없고, 행사가 끝난 다음 날부터 한 번 요청한다", () => {
    const today = "2026-12-24";
    // 하루 행사: 행사 당일까지는 못 하고 다음 날부터
    expect(projectActions(staff, flags("NNNN", "staff", "2026.12.24"), "lead", false, today)).toEqual([]);
    expect(projectActions(staff, flags("NNNN", "staff", "2026.12.23"), "lead", false, today)).toEqual(["manager"]);
    expect(projectRequestWait({ project_date: "2026.12.24" }, today)).toBe("행사가 끝난 뒤 승인요청합니다. 2026.12.25부터 할 수 있습니다.");
    // 기간 행사는 끝일 기준 (시작일이 지났어도 끝일 전이면 못 한다). 점·빗금·물결 표기 모두
    expect(projectActions(staff, flags("NNNN", "staff", "2026.12.20-2026.12.24"), "lead", false, today)).toEqual([]);
    expect(projectActions(staff, flags("NNNN", "staff", "2026-12-20 ~ 2026-12-23"), "lead", false, today)).toEqual(["manager"]);
    // 달·해 넘김
    expect(projectRequestWait({ project_date: "2026.12.31" }, today)).toBe("행사가 끝난 뒤 승인요청합니다. 2027.01.01부터 할 수 있습니다.");
    // 견적 단계(행사 전)의 새 프로젝트는 요청 단추가 없다
    expect(projectActions(staff, flags("NNNN", "staff", "2027.01.15"), "lead", false, today)).toEqual([]);
    // 행사일이 없거나 읽을 수 없으면 언제 끝났는지 몰라 막고, 행사일을 넣으라고 알린다
    expect(projectActions(staff, flags("NNNN", "staff", null), "lead", false, today)).toEqual([]);
    expect(projectRequestWait({ project_date: "" }, today)).toBe("행사일이 없어 승인요청할 수 없습니다. 프로젝트 수정에서 행사일을 입력해 주세요.");
    expect(projectRequestWait({ project_date: "미정" }, today)).toContain("행사일이 없어");
    // 등록자가 없어져 팀장·관리팀이 대신 요청할 때도 같은 날짜 규칙
    expect(projectActions(admin, flags("NNNN", "gone", "2026.12.30"), "lead", true, today)).toEqual([]);
    expect(projectActions(admin, flags("NNNN", "gone", "2026.12.01"), "lead", true, today)).toEqual(["manager"]);
    // 막는 까닭은 요청할 사람에게만, 날짜 때문에만 막힐 때만
    expect(projectRequestWaitFor(staff, flags("NNNN", "staff", "2026.12.30"), "lead", false, today)).toContain("2026.12.31부터");
    expect(projectRequestWaitFor(leader, flags("NNNN", "staff", "2026.12.30"), "lead", false, today)).toBeNull();
    expect(projectRequestWaitFor(staff, flags("YNNN", "staff", "2026.12.30"), "lead", false, today)).toBeNull();
    // 요청 뒤 단계(팀장·관리팀·대표)는 행사일과 상관없다
    expect(projectActions(leader, flags("YNNN", "staff", "2027.01.15"), "lead", false, today)).toEqual(["leader", "leaderReject"]);
  });
  it("관리팀·대표 승인이 끝난 프로젝트는 경영관리만 고친다", () => {
    expect(canEditProject(staff, { confirm_admin: "N", confirm_ceo: "N" })).toBe(true);
    expect(canEditProject(staff, { confirm_admin: "Y", confirm_ceo: "N" })).toBe(false);
    expect(canEditProject(admin, { confirm_admin: "Y", confirm_ceo: "Y" })).toBe(true);
  });
  it("삭제: 경영관리는 언제나, 작성자는 승인 전에만", () => {
    expect(canDeleteProject(staff, flags("NNNN"))).toBe(true);
    expect(canDeleteProject(staff, flags("YNNN"))).toBe(false);
    expect(canDeleteProject(leader, flags("NNNN"))).toBe(false);
    expect(canDeleteProject(admin, flags("YYYY"))).toBe(true);
  });
  it("조회 범위: 경영관리 외에는 자기 팀 + 공통 프로젝트 (프로젝트의 국 칸은 보지 않는다)", () => {
    expect(canSeeProject(staff, { subteam: "기획1팀", common_project: "team" })).toBe(true);
    expect(canSeeProject(staff, { subteam: "기획2팀", common_project: "team" })).toBe(false);
    expect(canSeeProject(staff, { subteam: "기획2팀", common_project: "common" })).toBe(true);
    expect(canSeeProject(admin, { subteam: "기획2팀", common_project: "team" })).toBe(true);
  });
});

describe("견적 줄 잠금", () => {
  it("페이먼트등록·관리팀반려만 수정 가능, 관리팀 승인 뒤엔 잠김, 법카 줄은 항상 잠김", () => {
    const open = { confirm_admin: "N", confirm_ceo: "N" };
    expect(lineEditable({ quo_execute: 0, pay_status: "페이먼트등록" }, open, null)).toBe(true);
    expect(lineEditable({ quo_execute: 0, pay_status: "관리팀반려" }, open, null)).toBe(true);
    expect(lineEditable({ quo_execute: 0, pay_status: "팀장반려" }, open, null)).toBe(true);
    expect(lineEditable({ quo_execute: 0, pay_status: "대표반려" }, open, null)).toBe(true);
    expect(lineEditable({ quo_execute: 0, pay_status: "임시저장" }, open, null)).toBe(true);
    expect(lineEditable({ quo_execute: 0, pay_status: "팀장승인요청중" }, open, null)).toBe(false);
    expect(lineEditable({ quo_execute: 0, pay_status: "법카사용" }, open, null)).toBe(false);
    expect(lineEditable({ quo_execute: 0, pay_status: "페이먼트등록" }, { confirm_admin: "Y", confirm_ceo: "N" }, null)).toBe(false);
  });

  // 묶였는지는 줄 상태 칸이 아니라 페이먼트로 본다. 예전 인트라넷 자료엔 팀장 승인이 난 페이먼트에 묶였는데 상태가 '페이먼트등록'인 줄이 있다
  it("페이먼트에 묶인 줄은 줄 상태 칸과 상관없이 그 페이먼트의 결재 단계로 읽고, 승인이 났으면 고칠 수 없다", () => {
    const open = { confirm_admin: "N", confirm_ceo: "N" };
    const draft = { PAY_STATUS: "N", REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" };
    const leaderOk = { PAY_STATUS: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" };
    const old = { quo_execute: 400000, pay_status: "페이먼트등록" };
    expect(lineStateOf(old, null)).toBe(LINE_STATUS.registered);
    expect(lineStateOf(old, draft)).toBe(LINE_STATUS.draft);
    expect(lineStateOf(old, leaderOk)).toBe(LINE_STATUS.leader);
    expect(lineEditable(old, open, draft)).toBe(true);
    expect(lineEditable(old, open, leaderOk)).toBe(false);
    // 상태가 '임시저장'으로 남았어도 담은 페이먼트에 승인이 났으면 잠긴다
    expect(lineEditable({ quo_execute: 1, pay_status: "임시저장" }, open, leaderOk)).toBe(false);
    // 실행가가 마이너스인 묶인 옛 줄은 조정 줄이 아니다(페이먼트에 든 줄)
    const minus = { quo_execute: -50000, pay_status: "" };
    expect(lineStateOf(minus, null)).toBe(LINE_STATUS.adjust);
    expect(lineStateOf(minus, draft)).toBe(LINE_STATUS.draft);
    // 반려된 페이먼트(승인 칸 모두 N, 진행 R)의 묶인 옛 줄은 고칠 수 있다
    expect(lineEditable(old, open, { ...draft, PAY_STATUS: "R" })).toBe(true);
    // 법카 줄은 그대로
    expect(lineStateOf({ quo_execute: 1, pay_status: "법카사용", card_num: 3 }, draft)).toBe(LINE_STATUS.card);
  });
});

describe("지급요청", () => {
  const pay = (o: Record<string, string | null>) => ({
    pay_wirteid: "staff", REQ_MANAGER: "N", REQ_MANAGER_ID: "lead", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "Y", leader_now: "lead", due_date: null, last_action: null, ...o,
  });
  it("막힌 상태가 없다: 대표 승인 전이고 반려·임시저장이 아니면 누군가 결재할 수 있고, 아니면 작성자가 고칠 수 있다 (옛 자료 조합 전부)", () => {
    const stuck: string[] = [];
    for (const PAY_STATUS of [null, "", "Y", "R", "N"])
      for (const REQ_MANAGER of ["N", "Y"])
        for (const REQ_ADMIN of ["N", "Y"])
          for (const REQ_CEO of ["N", "Y"]) {
            if (REQ_CEO === "Y") continue;
            const p = pay({ PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO });
            const acts = [leader, admin, ceo].flatMap((u) => paymentActions(u, p)).filter((a) => a !== "delete");
            if (!acts.length && !paymentEditable(p)) stuck.push(JSON.stringify({ PAY_STATUS, REQ_MANAGER, REQ_ADMIN }));
          }
    expect(stuck).toEqual([]);
    // 관리팀만 승인한 옛 건(진행 상태 빈칸·R)은 올라온 건으로 보고 팀장 결재부터 이어 간다
    expect(paymentActions(leader, pay({ PAY_STATUS: null, REQ_ADMIN: "Y" }))).toEqual(["leaderApprove", "leaderReject"]);
    expect(paymentActions(leader, pay({ PAY_STATUS: "R", REQ_ADMIN: "Y" }))).toEqual(["leaderApprove", "leaderReject"]);
  });
  it("승인요청 자동 통과 단계", () => {
    expect(requestTransition(staff, "lead")).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "lead", lineStatus: "팀장승인요청중" });
    expect(requestTransition(leader, "lead")).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "N", lineStatus: "팀장승인" });
    expect(requestTransition(admin, null)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" });
    // 대표 자기 건도 관리팀 확인을 거친다(2026-12-28 결정): 팀장 단계만 통과
    expect(requestTransition(ceo, null)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N", lineStatus: "팀장승인" });
    // 팀장 역할이 남아 있어도 지금 팀장이 아니거나(다른 사람이 팀장) 로그인이 막혔으면 팀장 단계를 자동 통과하지 않는다
    expect(requestTransition(leader, "other")).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "other" });
    expect(requestTransition(leader, null)).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: null });
    expect(requestTransition({ ...leader, neo_auth: 0 }, "lead", admin)).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "lead" });
    expect(requestTransition({ ...admin, neo_auth: 0 }, "x", admin)).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N" });
  });
  it("결재 버튼", () => {
    expect(paymentActions(leader, pay({}))).toEqual(["leaderApprove", "leaderReject"]);
    expect(paymentActions(leader, pay({ REQ_MANAGER: "Y" }))).toEqual(["leaderReject"]);
    expect(paymentActions(admin, pay({}))).toEqual(["adminApprove", "adminReject", "delete"]);
    expect(paymentActions(admin, pay({ REQ_MANAGER: "Y", REQ_ADMIN: "Y" }))).toEqual(["adminReject", "delete"]);
    // 대표는 승인하지 않고 바로 반려할 수도 있다. 대표 승인은 팀장·관리팀 승인이 둘 다 난 뒤에만
    expect(paymentActions(ceo, pay({ REQ_MANAGER: "Y", REQ_ADMIN: "Y" }))).toEqual(["ceoApprove", "ceoReset", "delete"]);
    expect(paymentActions(ceo, pay({ REQ_ADMIN: "Y" }))).toEqual(["ceoReset", "delete"]);
    expect(paymentActions(ceo, pay({ REQ_ADMIN: "Y", REQ_CEO: "Y", due_date: "2099-12-31" }))).toEqual(["ceoReset"]);
    expect(paymentActions(staff, pay({}))).toEqual(["requestCancel", "delete"]);
    expect(paymentActions(staff, pay({ REQ_MANAGER: "Y" }))).toEqual([]);
  });
  it("관리팀이 팀장보다 먼저 승인한 건: 작성자는 지울 수 없고, 팀장 단추는 대표 승인 전까지 남는다", () => {
    expect(paymentActions(staff, pay({ REQ_ADMIN: "Y" }))).toEqual([]);
    expect(paymentActions(staff, pay({ REQ_ADMIN: "Y", REQ_CEO: "Y" }))).toEqual([]);
    expect(paymentActions(leader, pay({ REQ_ADMIN: "Y" }))).toEqual(["leaderApprove", "leaderReject"]);
    expect(paymentActions(leader, pay({ REQ_ADMIN: "Y", REQ_CEO: "Y" }))).toEqual([]);
    // 팀장이 승인한 뒤 관리팀까지 승인했으면 팀장은 뒤집을 수 없다
    expect(paymentActions(leader, pay({ REQ_MANAGER: "Y", REQ_ADMIN: "Y" }))).toEqual([]);
  });
  it("반려는 어느 단계든 모든 승인을 함께 푼다", () => {
    for (const a of ["leaderReject", "adminReject", "ceoReset"] as const)
      expect(paymentTransition(a, { REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" }).set).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "R" });
  });
  it("팀장 결재는 늘 지금 팀장만: 대기 중인 건도, 승인 뒤 취소(반려)도 (사용자 결정)", () => {
    const other = { ...leader, neo_id: "newlead" };
    expect(paymentActions(other, pay({ leader_now: "newlead", due_date: null }))).toEqual(["leaderApprove", "leaderReject"]);
    expect(paymentActions(leader, pay({ leader_now: "newlead", due_date: null }))).toEqual([]);
    // 예전 팀장이 승인했어도 취소는 지금 팀장이 한다
    expect(paymentActions(leader, pay({ REQ_MANAGER: "Y", leader_now: "newlead", due_date: null }))).toEqual([]);
    expect(paymentActions(other, pay({ REQ_MANAGER: "Y", leader_now: "newlead", due_date: null }))).toEqual(["leaderReject"]);
  });
  it("지금 팀장이 없으면 팀장 결재 칸에 남은 예전 팀장도 결재·취소하지 못하고 「팀장 없음」으로 멈춘다", () => {
    expect(paymentActions(leader, pay({ leader_now: null }))).toEqual([]);
    expect(paymentActions(leader, pay({ REQ_MANAGER: "Y", leader_now: null }))).toEqual([]);
    expect(paymentStuckNoLeader(pay({ leader_now: null }))).toBe(true);
    // 관리팀이 먼저 승인했어도 팀장 결재가 남아 있으면 멈춘 것
    expect(paymentStuckNoLeader(pay({ leader_now: null, REQ_ADMIN: "Y" }))).toBe(true);
    expect(paymentStuckNoLeader(pay({ leader_now: "lead", due_date: null }))).toBe(false);
    expect(paymentStuckNoLeader(pay({ leader_now: null, REQ_MANAGER: "Y" }))).toBe(false); // 팀장 승인은 이미 났다
    expect(paymentStuckNoLeader(pay({ leader_now: null, PAY_STATUS: null }))).toBe(false); // 요청 전
    // 관리팀 결재는 그대로 할 수 있다 (팀장보다 먼저 승인 가능, 12-17 결정)
    expect(paymentActions(admin, pay({ leader_now: null }))).toEqual(["adminApprove", "adminReject", "delete"]);
  });
  it("「팀장 없음」 안내는 결재할 팀 이름을 말하고, 팀을 모르면 짐작하지 않는다", async () => {
    const { noLeaderText } = await import("@/lib/rules");
    expect(noLeaderText("기획1팀", "stuck")).toContain("「기획1팀」에 지금 팀장이 없어");
    expect(noLeaderText(" 기획2팀 ", "request")).toContain("「기획2팀」에 팀장이 없어 승인요청할 수 없습니다");
    for (const t of [null, "", "  "]) {
      expect(noLeaderText(t, "stuck")).toContain("결재할 팀에");
      expect(noLeaderText(t, "stuck")).not.toMatch(/작성자|등록자/);
    }
    expect(noLeaderText(null, "stuck", "결재할 팀")).toContain("「결재할 팀」 칸의 팀에 지금 팀장이 없어");
  });
  it("대신 승인요청하면 작성자와 누른 사람 중 낮은 등급까지만 자동 통과", () => {
    // 대표 건은 누가 올려도 관리팀 확인이 남는다
    expect(requestTransition(ceo, null, admin)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" });
    expect(requestTransition(staff, "lead", ceo)).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" });
    expect(requestTransition(admin, null, ceo)).toMatchObject({ REQ_ADMIN: "Y", REQ_CEO: "N" });
    expect(requestTransition(ceo, null, ceo)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" });
  });
  it("승인요청 전·반려 뒤 재요청 전에는 결재 버튼 없이 삭제만", () => {
    expect(paymentActions(leader, pay({ PAY_STATUS: null }))).toEqual([]);
    expect(paymentActions(admin, pay({ PAY_STATUS: "R" }))).toEqual(["delete"]);
    // 옛 자료: PAY_STATUS 비었지만 팀장 승인이 난 건은 다음 단계 진행
    expect(paymentActions(admin, pay({ PAY_STATUS: null, REQ_MANAGER: "Y" }))).toEqual(["adminApprove", "adminReject", "delete"]);
  });
  it("반려는 사유가 필요하고 PAY_STATUS를 'R'로 (옛 \"R'\" 오타 고침)", () => {
    for (const a of ["leaderReject", "adminReject", "ceoReset"] as const) {
      expect(paymentTransition(a, { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" }).needsReason).toBe(true);
      expect(paymentTransition(a, { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" }).set.PAY_STATUS).toBe("R");
    }
    expect(paymentTransition("adminApprove", { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" }).needsReason).toBe(false);
  });
  it("줄 상태는 누른 동작이 아니라 승인이 어디까지 끝났나로 정한다: 승인 순서가 달라도 같은 처지면 같은 상태", () => {
    const none = { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" };
    // 팀장 → 관리팀
    const a1 = paymentTransition("leaderApprove", none);
    const a2 = paymentTransition("adminApprove", { ...none, ...a1.set });
    // 관리팀 → 팀장
    const b1 = paymentTransition("adminApprove", none);
    const b2 = paymentTransition("leaderApprove", { ...none, ...b1.set });
    expect(a2.lineStatus).toBe(b2.lineStatus);
    expect(a2.lineStatus).toBe("관리팀승인");
    expect(a1.lineStatus).toBe("팀장승인");
    expect(b1.lineStatus).toBe("관리팀승인");
    expect(paymentTransition("ceoApprove", { REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" }).lineStatus).toBe("대표승인");
    // 승인요청이 정하는 줄 상태도 같은 함수에서 나온다
    expect(requestTransition(undefined, "lead")).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "lead", lineStatus: "팀장승인요청중" });
  });
  it("어느 단계든 승인이 나면 지급요청서 수정 불가 (팀장 결재가 빠진 채 관리팀·대표 승인이 난 옛 건 포함)", () => {
    const f = (s: string) => ({ REQ_MANAGER: s[0], REQ_ADMIN: s[1], REQ_CEO: s[2] });
    expect(paymentEditable(null)).toBe(true);
    expect(paymentEditable(f("NNN"))).toBe(true);
    expect(paymentEditable(f("YNN"))).toBe(false);
    expect(paymentEditable(f("NYY"))).toBe(false);
    expect(paymentEditable(f("NNY"))).toBe(false);
  });
  it("승인요청은 요청 전·반려 건만 (요청 중인 건을 다시 요청하지 못함)", () => {
    const f = (s: string, st: string | null) => ({ REQ_MANAGER: s[0], REQ_ADMIN: s[1], REQ_CEO: s[2], PAY_STATUS: st });
    expect(paymentRequestable(f("NNN", null))).toBe(true);
    expect(paymentRequestable(f("NNN", "R"))).toBe(true);
    expect(paymentRequestable(f("NNN", "Y"))).toBe(false);
    expect(paymentRequestable(f("NYN", null))).toBe(false);
  });
  it("관리팀·대표가 직원 건을 대신 요청해도 작성자(직원) 기준으로 팀장 결재부터", () => {
    // requestTransition 에는 누른 사람이 아니라 작성자를 넣는다
    expect(requestTransition(staff, "lead")).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", REQ_MANAGER_ID: "lead" });
  });
  it("관리팀 직원은 자기 건을 관리팀 승인하지 못한다 (반려·삭제는 그대로)", () => {
    const admStaff = m({ neo_id: "admstaff", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "" });
    expect(paymentActions(admStaff, pay({ pay_wirteid: "admstaff", REQ_MANAGER_ID: "adm" }))).toEqual(["adminReject", "requestCancel", "delete"]);
    expect(paymentActions(admStaff, pay({ pay_wirteid: "admstaff", REQ_MANAGER: "Y", REQ_MANAGER_ID: "adm" }))).toEqual(["adminReject", "delete"]);
    // 남의 건은 그대로 승인한다
    expect(paymentActions(admStaff, pay({}))).toEqual(["adminApprove", "adminReject", "delete"]);
  });
  it("팀 칸이 「경영관리」인 계정도 승인처럼 삭제할 수 있다", () => {
    const mgmt = m({ neo_id: "mg", neo_team: "경영관리", neo_subteam: "경영관리", neo_manager: "" });
    expect(paymentActions(mgmt, pay({}))).toEqual(["adminApprove", "adminReject", "delete"]);
    expect(paymentActions(mgmt, pay({ PAY_STATUS: null }))).toEqual(["delete"]);
  });
  it("결재 역할이 자기 팀 것이 아니면 자동 통과 없이 직원처럼 올라간다", () => {
    // 팀은 기획1팀인데 결재 역할이 「관리팀」(admin): 예전처럼 관리팀 단계까지 건너뛰지 않는다
    const odd = m({ neo_id: "odd", neo_manager: "admin" });
    expect(requestTransition(odd, "lead")).toMatchObject({ REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_MANAGER_ID: "lead" });
    const oddLead = m({ neo_id: "odd2", neo_subteam: "기획2팀", neo_manager: "기획1팀" });
    expect(requestTransition(oddLead, "lead2")).toMatchObject({ REQ_MANAGER: "N", REQ_MANAGER_ID: "lead2" });
    // 결재 대기·열람도 같은 규칙: 팀장은 자기 팀 팀장으로 적힌 사람만 (12-17 사용자 결정, 권한은 팀 칸 하나로)
    expect(requestLevel(oddLead)).toBe("staff");
    // 맞게 저장된 계정은 그대로
    expect(requestTransition(m({ neo_subteam: "경영관리", neo_team: "경영관리", neo_manager: "admin" }), null)).toMatchObject({ REQ_ADMIN: "Y", REQ_CEO: "N" });
  });
  it("묶음 번호 해석", () => {
    expect(parseQuoNums("2160, 2161,,x,2163")).toEqual([2160, 2161, 2163]);
    // 같은 번호는 한 번만, 숫자만인 조각만
    expect(parseQuoNums("13,12,13,012,12abc,-3, 0")).toEqual([13, 12]);
  });
  it("묶인 줄 실행가 합계: 지운 줄이 있으면 없음, 같은 번호는 한 번, 다른 프로젝트 줄은 안 셈", async () => {
    const { linkedExecSum } = await import("@/lib/rules");
    const lines = [{ num: 1, pro_num: 7, quo_execute: 100 }, { num: 2, pro_num: 7, quo_execute: "250" }, { num: 3, pro_num: 8, quo_execute: 999 }];
    expect(linkedExecSum({ pro_num: 7, line_nums: [1, 2] }, lines)).toBe(350);
    expect(linkedExecSum({ pro_num: 7, line_nums: [1, 2, 1] }, lines)).toBe(350);
    expect(linkedExecSum({ pro_num: 7, line_nums: [1, 4] }, lines)).toBeNull();
    expect(linkedExecSum({ pro_num: 7, line_nums: [1, 3] }, lines)).toBeNull();
    expect(linkedExecSum({ pro_num: 7, line_nums: [] }, lines)).toBeNull();
  });
});

describe("막힌 까닭의 글은 한 곳에서 만든다(lockedProject·cardUseBlock)", () => {
  const cp = (s: string) => ({ ...flags(s), subteam: "기획1팀", common_project: "team" });
  const mine = { writeID: "staff", neo_subteam: "기획1팀" };
  it("누가 승인해 잠겼는지 있는 그대로 말한다", () => {
    expect(["YYYN", "YYNY", "YYYY"].map((s) => lockedProject(flags(s)))).toEqual(["관리팀 승인이 끝난 프로젝트", "대표 승인이 끝난 프로젝트", "관리팀·대표 승인이 끝난 프로젝트"]);
    expect(lockedProject()).toBe("관리팀이나 대표 승인이 끝난 프로젝트");
  });
  it("법인카드 내역: 관리팀만 승인 · 대표만 승인 · 승인요청만 · 권한 없음", () => {
    expect(cardUseBlock(admin, mine, cp("YYYN"), "수정할")).toBe("관리팀 승인이 끝난 프로젝트의 내역이라 수정할 수 없습니다.");
    expect(cardUseBlock(staff, mine, cp("YYNY"), "삭제할")).toBe("대표 승인이 끝난 프로젝트의 내역이라 삭제할 수 없습니다.");
    expect(cardUseBlock(staff, mine, cp("YNNN"), "수정할")).toBeNull();
    expect(cardUseBlock(leader, mine, cp("NNNN"), "수정할")).toBe("등록자와 관리팀·대표만 수정할 수 있습니다.");
    expect(cardUseBlock(staff, { ...mine, neo_subteam: "대표" }, null, "수정할")).toBe("지금은 볼 수 없는 내역이라 수정할 수 없습니다.");
    expect([cardUseBlock(staff, mine, cp("NNNN"), "수정할"), cardUseBlock(admin, mine, cp("YYNN"), "삭제할")]).toEqual([null, null]);
  });
});

describe("법인카드", () => {
  const canDeleteCardUse = (...[m, c, p]: Parameters<typeof canSeeCardUse>) => !cardUseBlock(m, c, p as Parameters<typeof cardUseBlock>[2], "삭제할");
  const canEditCardUse = (...[m, c, p]: Parameters<typeof canSeeCardUse>) => !cardUseBlock(m, c, p as Parameters<typeof cardUseBlock>[2], "수정할");
  /** 카드 사용이 붙은 프로젝트: 기본은 기획1팀 프로젝트 */
  const cp = (s: string, subteam = "기획1팀", common_project = "team") => ({ ...flags(s), subteam, common_project });
  it("삭제: 작성자와 경영관리 모두 관리팀 승인 전까지", () => {
    expect(canDeleteCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN"))).toBe(true);
    expect(canDeleteCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YNNN"))).toBe(true);
    expect(canDeleteCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYNN"))).toBe(true);
    expect(canDeleteCardUse(leader, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN"))).toBe(false);
    expect(canDeleteCardUse(admin, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN"))).toBe(true);
    expect(canDeleteCardUse(ceo, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYNN"))).toBe(true);
    expect(canDeleteCardUse(admin, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYYN"))).toBe(false);
    expect(canDeleteCardUse(admin, { writeID: "staff", neo_subteam: "기획1팀" }, null)).toBe(true);
  });
  it("수정은 지우기와 같은 잠금", () => {
    expect(canEditCardUse(admin, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYNN"))).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN"))).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YNNN"))).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYNN"))).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("YYYN"))).toBe(false);
    expect(canEditCardUse(leader, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN"))).toBe(false);
  });
  it("행사 없는 내역의 사용 팀이 「대표」면 등록한 본인도 못 고치고 경영관리만 (목록 열람과 같게, 검토 12-16)", () => {
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "대표" }, null)).toBe(false);
    expect(canDeleteCardUse(staff, { writeID: "staff", neo_subteam: "대표" }, null)).toBe(false);
    expect(canEditCardUse(admin, { writeID: "staff", neo_subteam: "대표" }, null)).toBe(true);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, null)).toBe(true);
    });
  it("열람 규칙 하나(canSeeCardUse): 목록에서 안 보이는 내역은 등록한 본인도 못 고친다", () => {
    // 다른 팀 프로젝트에 붙은 내 카드 사용: 목록 SQL(seeCardWhere)에서 빠지므로 고치기·지우기도 막는다
    expect(canSeeCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN", "기획2팀"))).toBe(false);
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN", "기획2팀"))).toBe(false);
    // 공통 프로젝트면 보이고 고칠 수 있다
    expect(canEditCardUse(staff, { writeID: "staff", neo_subteam: "기획1팀" }, cp("NNNN", "기획2팀", "common"))).toBe(true);
    // 행사 없는 내역: 같은 팀 직원은 보기만, 고치기는 등록한 본인만
    expect(canSeeCardUse(m({ neo_id: "mate" }), { writeID: "staff", neo_subteam: "기획1팀" }, null)).toBe(true);
    expect(canEditCardUse(m({ neo_id: "mate" }), { writeID: "staff", neo_subteam: "기획1팀" }, null)).toBe(false);
    expect(canSeeCardUse(m({ neo_id: "x", neo_subteam: "기획2팀" }), { writeID: "staff", neo_subteam: "기획1팀" }, null)).toBe(false);
    expect(canSeeCardUse(admin, { writeID: "staff", neo_subteam: "대표" }, null)).toBe(true);
});
});

describe("프로젝트 번호", () => {
  it("행사명 앞 [26001] 나누기·붙이기 (옛 자료의 띄어쓰기 없는 형식 포함)", () => {
    expect(splitCode("[26004] LG CNS AX Fair 2026")).toEqual({ code: "26004", rest: "LG CNS AX Fair 2026" });
    expect(splitCode("[26090]행사")).toEqual({ code: "26090", rest: "행사" });
    expect(splitCode("번호 없는 행사")).toEqual({ code: "", rest: "번호 없는 행사" });
    expect(composeName("26235", " 새 행사 ")).toBe("[26235] 새 행사");
    // 목록의 행사명 칸: 번호가 한 번만 붙는다 (옛 띄어쓰기 없는 꼴·3자리 번호·번호 없는 이름)
    expect(shownName("[26004] LG CNS AX Fair 2026")).toBe("[26004] LG CNS AX Fair 2026");
    expect(shownName("[26090]행사")).toBe("[26090] 행사");
    expect(shownName("[131] 옛 행사")).toBe("[131] 옛 행사");
    expect(shownName("번호 없는 행사")).toBe("번호 없는 행사");
    expect(shownName("[26001]")).toBe("[26001]");
    expect(shownName(null)).toBe("(이름 없음)");
  });
  it("다음 번호: 그해 최대 + 1, 해가 바뀌면 001, 999 다음은 자리 늘림", () => {
    expect(yearPrefix("2026-11-13 14:00:00")).toBe("26");
    expect(nextCode("26", 26234)).toBe("26235");
    expect(nextCode("27", null)).toBe("27001");
    expect(nextCode("26", 26999)).toBe("261000");
    expect(nextCode("26", 261000)).toBe("261001");
    // 해가 0으로 시작하면(2000~2009·2100년) 숫자로 적힌 최댓값에 앞자리 0이 없다
    for (const yy of ["00", "05", "09", "10"]) {
      let last = 0;
      for (const want of ["001", "002"]) {
        const code = nextCode(yy, last || null);
        expect(code).toBe(yy + want);
        last = Number(code);
      }
      expect(nextCode(yy, Number(`${yy}999`))).toBe(`${yy}1000`);
      expect(nextCode(yy, Number(`${yy}1000`))).toBe(`${yy}1001`);
    }
  });
});

describe("날짜·시간 표기 (대한민국 시간, 2026.11.25 19:40)", () => {
  it("저장된 시각을 점 표기·24시간제로", async () => {
    const { showStamp, showDate, showDates } = await import("@/lib/dates");
    expect(showStamp("2026-11-25 19:40:07")).toBe("2026.11.25 19:40");
    expect(showStamp("2026-11-25T09:05:00")).toBe("2026.11.25 09:05");
    expect(showStamp("2025-06-01 오후 10:03:47")).toBe("2025.06.01 22:03");
    expect(showStamp("2025-06-01 오전 12:03:47")).toBe("2025.06.01 00:03");
    expect(showStamp("2026.9.1")).toBe("2026.09.01");
    expect(showDate("2026-09-15 13:00:00")).toBe("2026.09.15");
    expect(showStamp("")).toBe("");
    expect(showStamp("미정")).toBe("미정");
    expect(showDates("2026-04-06-2026-04-07")).toBe("2026.04.06-2026.04.07");
    expect(showDates("2026.4.6")).toBe("2026.04.06");
    expect(showDates("N/A")).toBe("N/A");
  });
  it("서버 시계가 UTC여도 한국 시간으로 기록", async () => {
    const { nowKst } = await import("@/lib/db");
    // UTC 11-25 15:30 = 한국 11-26 00:30 (날짜가 넘어가는 경우)
    expect(nowKst(new Date(Date.UTC(2026, 10, 25, 15, 30, 0)))).toBe("2026-11-26 00:30:00");
    // UTC 12-31 15:00 = 한국 새해 00:00 (해가 넘어가는 경우)
    expect(nowKst(new Date(Date.UTC(2026, 11, 31, 15, 0, 0)))).toBe("2027-01-01 00:00:00");
  });
});


describe("그룹페이먼트 묶음 검사 (줄 화면·페이먼트 화면·저장이 같은 함수)", () => {
  it("업체가 하나이고 비어 있지 않고 45자 안이면 통과", async () => {
    const { groupPickProblem } = await import("@/lib/rules");
    expect(groupPickProblem(["가나상사", " 가나상사 "])).toBe("");
    expect(groupPickProblem([])).toContain("먼저 선택해");
    expect(groupPickProblem(["가나상사", ""])).toContain("비어 있는");
    expect(groupPickProblem(["가나상사", undefined])).toContain("비어 있는");
    expect(groupPickProblem(["가나상사", "다라"])).toContain("가나상사, 다라");
    expect(groupPickProblem(["가".repeat(46)])).toContain("46자");
  });
});
