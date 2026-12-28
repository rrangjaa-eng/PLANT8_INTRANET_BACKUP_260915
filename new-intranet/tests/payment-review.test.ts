/** 2026-12-28 검토에서 고친 페이먼트 화면 규칙(DB 를 쓰지 않는 것). DB 로 끝까지 도는 것은 multi-user-queue.test.ts */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DateInput } from "@/components/DateInput";
import type { Member } from "@/lib/roles";
import { CEO_OWN_REQUEST, duePrefill, finishesPayment, paidOnApproveText, paidOut, paymentStateReason, payoutPassed, payoutPassedText, projectActions, projectStateReason } from "@/lib/rules";

const today = "2026-12-28";

describe("지급예정일을 미리 넣기", () => {
  it("저장해 둔 날짜, 없으면 오늘이거나 앞으로 올 지급희망일만. 지난 희망일은 넣지 않는다", () => {
    const f = (due_date: string | null, pay_date: string | null) => duePrefill({ due_date, pay_date }, today);
    expect(f("2026-12-01", "2026.12.30")).toBe("2026-12-01");
    expect(f(null, "2026.12.30")).toBe("2026-12-30");
    expect(f(null, "2026.12.28")).toBe("2026-12-28");
    expect(f(null, "2026.12.27")).toBe("");
    for (const x of [null, "", "미정"]) expect(f(null, x)).toBe("");
  });
  it("결재를 끝내는 승인인데 날짜가 되었으면 지급한 것으로 본다고 알린다 (반려를 막는 규칙과 같은 날)", () => {
    for (const d of [null, "", "2026-12-27", "2026-12-28", "2026-12-29"])
      expect(!!paidOnApproveText(d, today), String(d)).toBe(paidOut({ REQ_CEO: "Y", due_date: d }, today));
    expect(paidOnApproveText("2026-12-28", today)).toMatch(/2026\.12\.28.*지급한 것으로.*반려할 수 없/);
    const own = { REQ_MANAGER: "Y", last_action: CEO_OWN_REQUEST };
    expect(finishesPayment("ceoApprove", { REQ_MANAGER: "Y", last_action: "adminApprove" })).toBe(true);
    expect(finishesPayment("adminApprove", own)).toBe(true);
    expect(finishesPayment("adminApprove", { ...own, REQ_MANAGER: "N" })).toBe(false);
    expect(finishesPayment("adminApprove", { ...own, last_action: "request" })).toBe(false);
    expect(finishesPayment("leaderApprove", own)).toBe(false);
  });
});

describe("대표 반려를 막는 규칙", () => {
  it("승인이 끝났고 지급예정일이 비었거나 되었으면 막고, 까닭이 서로 다르다", () => {
    const f = (due_date: string | null, REQ_CEO = "Y") => payoutPassed({ REQ_CEO, due_date }, today);
    expect([f(null), f(""), f("2026-12-28"), f("2026-12-29"), f(null, "N"), f("2026-12-01", "N")]).toEqual([true, true, true, false, false, false]);
    expect(payoutPassedText(null)).toBe("지급예정일이 비어 있어 반려할 수 없습니다. 관리팀이 지급예정일을 먼저 적어야 합니다(이미 보냈으면 보낸 날).");
    expect(payoutPassedText("2026-12-28")).toMatch(/2026\.12\.28.*지급한 것으로/);
  });
});

describe("지금 할 수 없는 까닭", () => {
  it("페이먼트: 상태마다 다른 말", () => {
    const f = (s: string, PAY_STATUS: string, last_action: string | null = null) =>
      paymentStateReason({ REQ_MANAGER: s[0], REQ_ADMIN: s[1], REQ_CEO: s[2], PAY_STATUS, last_action } as never);
    expect(f("YYY", "Y")).toMatch(/대표 승인까지 끝난/);
    expect(f("NNN", "R")).toMatch(/이미 반려된/);
    expect(f("NNN", "N", "requestCancel")).toMatch(/등록자가 승인요청을 취소한/);
    expect(f("NNN", "N")).toMatch(/아직 승인요청 전/);
    expect(f("NNN", "Y")).toMatch(/팀장·관리팀 승인을 기다리는/);
    expect(f("YNN", "Y")).toMatch(/지금은 관리팀 승인을 기다리는/);
    expect(f("YYN", "Y")).toMatch(/지금은 대표 승인을 기다리는/);
  });
  it("프로젝트: 상태마다 다른 말", () => {
    const f = (s: string, last_action: string | null = null) =>
      projectStateReason({ confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3], last_action } as never);
    expect(f("YYYY")).toMatch(/대표 승인까지 끝난/);
    expect(f("YNNN")).toMatch(/팀장 승인을 기다리는/);
    expect(f("YYNN")).toMatch(/관리팀 승인을 기다리는/);
    expect(f("YYYN")).toMatch(/대표 승인을 기다리는/);
    expect(f("NNNN", "adminReject")).toMatch(/「관리팀 반려」/);
    expect(f("NNNN")).toMatch(/아직 승인요청 전/);
  });
  it("대표 승인이 나 있으면 앞 단계 칸이 비어 있어도(옛 자료) 대표가 취소할 수 있다", () => {
    const ceo = { neo_id: "c", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo", neo_auth: 1 } as Member;
    expect(projectActions(ceo, { neo_id: "a", confirm_manager: "Y", confirm_kuckjang: "Y", confirm_admin: "N", confirm_ceo: "Y", project_date: "2026.12.01" } as never, "l", false, today)).toContain("ceoCancel");
  });
});

describe("날짜 칸", () => {
  it("화면이 본 저장된 값을 그 폼과 여러 건 저장 폼에 함께 보낸다 (미리 넣은 희망일이 아니라 저장된 값)", () => {
    const html = renderToStaticMarkup(createElement(DateInput, {
      name: "due_date", form: "due-7", defaultValue: "2031-01-05", seen: { name: "_due_seen", value: "" }, bulk: { pick: "pick-7", name: "_due_seen_7", form: "due-many" },
    }));
    const sent = (name: string) => html.match(/<input type="hidden"[^>]*>/g)!.find((x) => x.includes(`name="${name}"`))!;
    expect([sent("_due_seen").includes('form="due-7"'), sent("_due_seen").includes('value=""')]).toEqual([true, true]);
    expect([sent("_due_seen_7").includes('form="due-many"'), sent("_due_seen_7").includes('value=""')]).toEqual([true, true]);
  });
});
