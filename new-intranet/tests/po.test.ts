import { describe, expect, it } from "vitest";
import { poOf } from "@/lib/po";
import { seesInvoices, type Member } from "@/lib/roles";

describe("PO 여부와 번호", () => {
  it("번호가 있으면 「없음」을 골랐어도 「있음」으로 저장하고 번호를 버리지 않는다", () => {
    expect(poOf("N", " KA-1 ")).toEqual({ po_gbn: "Y", po_number: "KA-1" });
  });
  it("「있음」이면 번호가 아직 없어도 「있음」이고, 둘 다 없으면 「없음」", () => {
    expect(poOf("Y", "")).toEqual({ po_gbn: "Y", po_number: "" });
    expect(poOf("N", "  ")).toEqual({ po_gbn: "N", po_number: "" });
  });
});

describe("계산서 발행일·금액을 보는 사람", () => {
  const m = (subteam: string, manager = ""): Member => ({ neo_no: 0, neo_id: "__p", neo_name: "시험", neo_team: "", neo_subteam: subteam, neo_manager: manager, neo_auth: 1, neo_mail: null });
  it("담당 팀과 관리팀은 보고, 다른 팀은 공통 프로젝트라도 못 본다", () => {
    const p = { subteam: "기획2팀", common_project: "common" };
    expect(seesInvoices(m("기획2팀"), p)).toBe(true);
    expect(seesInvoices(m("관리팀", "admin"), p)).toBe(true);
    expect(seesInvoices(m("기획1팀"), p)).toBe(false);
  });
});
