import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { poJoin, poLabel, poList, poOf, samePo } from "@/lib/po";
import { WIDENED } from "@/lib/schema";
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

describe("화면의 PO 번호", () => {
  it("번호가 PO로 시작하면 앞에 PO를 겹쳐 붙이지 않고, 화면은 이 함수만 쓴다", () => {
    expect([poLabel("4500012"), poLabel("PO-2026-0101"), poLabel("po 77")]).toEqual(["PO 4500012", "PO-2026-0101", "po 77"]);
    for (const f of ["page.tsx", "ProjectForm.tsx"]) expect(fs.readFileSync(`src/app/(app)/projects/${f}`, "utf8")).not.toMatch(/PO \$?\{/);
  });
});

describe("PO 번호 여러 개", () => {
  it("쉼표로 이은 번호를 나누고, 빈 것과 되풀이한 것은 뺀다", () => {
    expect(poList(" KA-1,KA-2 , ,KA-1")).toEqual(["KA-1", "KA-2"]);
    expect(poOf("N", "KA-1,KA-2")).toEqual({ po_gbn: "Y", po_number: "KA-1, KA-2" });
    expect(poJoin(poList(null))).toBe("");
  });
  it("쉼표 뒤 빈칸만 다르면 같은 PO 다(팀장 승인이 풀리지 않게)", () => {
    expect(samePo({ po_gbn: "Y", po_number: "KA-1,KA-2" }, { po_gbn: "Y", po_number: "KA-1, KA-2" })).toBe(true);
    expect(samePo({ po_gbn: "Y", po_number: "KA-1" }, { po_gbn: "Y", po_number: "KA-1, KA-2" })).toBe(false);
  });
  it("넓힌 칸의 폭은 sql 파일과 코드가 같다", () => {
    for (const w of WIDENED) {
      const sql = fs.readFileSync(`sql/${w.file}`, "utf8");
      expect(sql).toContain(`ALTER TABLE ${w.table} MODIFY ${w.col} VARCHAR(${w.len}) DEFAULT NULL`);
      expect(sql).toContain(`CHARACTER_MAXIMUM_LENGTH < ${w.len}`);
    }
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
