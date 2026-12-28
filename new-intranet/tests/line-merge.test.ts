/** 페이먼트 표 한 항목의 칸 견주기·합치기(src/lib/lineMerge.ts) */
import { describe, expect, it } from "vitest";
import { BLANK, itemTouched, KEYS, mergeRow, sameVals, type Vals } from "@/lib/lineMerge";

const v = (o: Partial<Vals> = {}): Vals => ({ ...BLANK, c1: 1, t2: "무대", price: "1,000", ...o });
const same = (k: string, a: Partial<Vals>, b: Partial<Vals>) => KEYS.find((x) => x.k === k)!.same(v(a), v(b));

describe("견적 항목 견주기", () => {
  it("수량·일수의 빈칸은 저장할 때와 같이 1 이다", () => {
    for (const k of ["qty", "days"]) {
      expect(same(k, { [k]: "" }, { [k]: "1" })).toBe(true);
      expect(same(k, { [k]: "" }, { [k]: "0" })).toBe(false); // 0 을 지우면 1 로 고친 것이다
    }
    expect(sameVals(v({ qty: "" }), v({ qty: "1" }))).toBe(true);
  });
  it("새 항목에 무엇이든 적었으면 등록할 것으로 본다. 조정만 더하는 화면에서 켜져 있는 「조정」은 적은 것이 아니다", () => {
    expect(itemTouched(BLANK, false)).toBe(false);
    expect(itemTouched({ ...BLANK, qty: "", days: "" }, false)).toBe(false);
    for (const o of [{ qty: "2" }, { qty: "0" }, { days: "3" }, { adj: true }, { t2: "가" }, { exe: "1" }, { company: "가" }]) expect(itemTouched({ ...BLANK, ...o }, false), JSON.stringify(o)).toBe(true);
    expect(itemTouched({ ...BLANK, adj: true }, true)).toBe(false);
  });
  it("다른 사람이 고친 칸은 새 값으로, 내가 고친 칸은 내 값으로 합치고 둘 다 고친 칸만 겹침이다", () => {
    const m = mergeRow(v(), v({ remark: "내 비고", company: "내 업체" }), v({ company: "남 업체", price: "2,000" }), []);
    expect(m.vals).toEqual(v({ remark: "내 비고", company: "내 업체", price: "2,000" }));
    expect(m.clash).toEqual(["company"]);
  });
});
