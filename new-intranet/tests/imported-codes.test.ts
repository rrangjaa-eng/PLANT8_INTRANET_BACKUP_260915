/** 예전 인트라넷에서 가져온 프로젝트의 번호 정리 규칙 (src/lib/projectCode.ts planImportedCodes) */
import { describe, expect, it } from "vitest";
import { planImportedCodes } from "@/lib/projectCode";

const row = (pro_num: number, name: string | null, year = 2027, regYear = 2026) => ({ pro_num, name, year, regYear });

describe("가져온 프로젝트 번호 정리", () => {
  it("겹치지 않는 손번호는 그대로 두고, 겹치면 나중에 등록된 쪽이 가장 큰 번호 다음 번호를 받는다", () => {
    const plan = planImportedCodes([row(1, "[27001] 가"), row(2, "[27002] 나"), row(3, "[27002]다"), row(4, "[27005] 라"), row(5, "[27002] 마")]);
    expect(plan).toEqual([
      { pro_num: 3, oldCode: "27002", newCode: "27006", name: "[27006] 다", holder: 2 },
      { pro_num: 5, oldCode: "27002", newCode: "27007", name: "[27007] 마", holder: 2 },
    ]);
  });
  it("행사일이 빈 프로젝트는 먼저 등록됐어도 행사일이 있는 프로젝트에 번호를 내준다", () => {
    const plan = planImportedCodes([row(1, "[27003] 날짜 없이 저장", 0), row(2, "[27003] 날짜 없이 저장", 0), row(3, "[27003] 다시 등록")]);
    expect(plan.map((p) => [p.pro_num, p.newCode, p.holder])).toEqual([[1, "27004", 3], [2, "27005", 3]]);
  });
  it("번호가 없으면 행사 시작일의 해, 그것도 없으면 등록한 해로 번호를 받는다", () => {
    const plan = planImportedCodes([row(1, "[27001] 가"), row(2, "번호 없음"), row(3, "[270002] 여섯 자리"), row(4, null, 0, 2027), row(5, "올해 행사", 2026)]);
    expect(plan.map((p) => [p.pro_num, p.oldCode, p.name])).toEqual([
      [2, "", "[27002] 번호 없음"],
      [3, "270002", "[27003] 여섯 자리"],
      [4, "", "[27004]"],
    ]);
  });
  it("2026년까지의 번호는 겹쳐도 손대지 않는다 (행사일을 2060년으로 잘못 적은 것도 번호의 해로 본다)", () => {
    expect(planImportedCodes([row(1, "[26217] 가", 2026), row(2, "[26217] 나", 2060), row(3, "[26219] 다", 0), row(4, "[26219] 라", 2027)])).toEqual([]);
  });
  it("새 인트라넷 등록분 같은 다른 이름의 번호 뒤로 이어 붙인다", () => {
    expect(planImportedCodes([row(1, "[27001] 가"), row(2, "[27001] 나")], ["[27009] 새 인트라넷"]).map((p) => p.newCode)).toEqual(["27010"]);
  });
  it("그해 999번까지 찬 뒤의 긴 번호는 정상 번호다: 그대로 두고, 겹침과 다음 번호에도 센다", () => {
    const rows = [row(1, "[27999] 가"), row(2, "[271000] 나"), row(3, "[271000] 다"), row(4, "번호 없음"), row(5, "[270002] 잘못 적음")];
    const plan = planImportedCodes(rows);
    expect(plan.map((p) => [p.pro_num, p.oldCode, p.newCode, p.holder])).toEqual([[3, "271000", "271001", 2], [4, "", "271002", null], [5, "270002", "271003", null]]);
    // 붙인 뒤 다시 돌려도 바뀌지 않는다
    expect(planImportedCodes(rows.map((r) => ({ ...r, name: plan.find((p) => p.pro_num === r.pro_num)?.name ?? r.name })))).toEqual([]);
  });
  it("번호 없는 프로젝트가 천 건이 넘어도 두 번째에는 아무것도 바꾸지 않는다", () => {
    const rows = Array.from({ length: 1005 }, (_, i) => row(i + 1, `행사 ${i + 1}`));
    const plan = planImportedCodes(rows);
    expect(plan.at(-1)!.newCode).toBe("271005");
    expect(planImportedCodes(plan.map((p) => row(p.pro_num, p.name)))).toEqual([]);
  });
  it("그해 999번이 없으면 긴 번호는 잘못 적은 손번호다. 다른 해의 999번은 보지 않고, 함께 받은 이름(지운 프로젝트)의 999번은 본다", () => {
    const rows = [row(1, "[271000] 가"), row(2, "[28999] 다른 해", 2028)];
    expect(planImportedCodes(rows).map((p) => p.newCode)).toEqual(["27001"]);
    expect(planImportedCodes(rows, ["[27999] 지운 것"])).toEqual([]);
  });
});
