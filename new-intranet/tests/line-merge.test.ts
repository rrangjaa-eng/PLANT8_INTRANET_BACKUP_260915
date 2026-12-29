/** 페이먼트 표 한 항목의 칸 견주기·합치기(src/lib/lineMerge.ts) */
import { describe, expect, it } from "vitest";
import { adjClash, BLANK, KEYS, mergeRow, newLineTouched, sameVals, type Vals } from "@/lib/lineMerge";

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
  it("새 항목에 무엇이든 적었으면 등록할 것으로 본다. 「조정」만 켠 것은 적은 것이 아니다(5차 검토 8)", () => {
    expect(newLineTouched(BLANK)).toBe(false);
    expect(newLineTouched({ ...BLANK, qty: "", days: "" })).toBe(false);
    for (const o of [{ qty: "2" }, { qty: "0" }, { days: "3" }, { t2: "가" }, { exe: "1" }, { company: "가" }]) expect(newLineTouched({ ...BLANK, ...o }), JSON.stringify(o)).toBe(true);
    expect(newLineTouched({ ...BLANK, adj: true } as Vals)).toBe(false);
  });
  it("다른 사람이 고친 칸은 새 값으로, 내가 고친 칸은 내 값으로 합치고 둘 다 고친 칸만 겹침이다", () => {
    const m = mergeRow(v(), v({ remark: "내 비고", company: "내 업체" }), v({ company: "남 업체", price: "2,000" }), []);
    expect(m.vals).toEqual(v({ remark: "내 비고", company: "내 업체", price: "2,000" }));
    expect(m.clash).toEqual(["company"]);
  });
  it("실행가만 서로 다르게 고쳤으면 「조정」은 겹친 것이 아니다. 조정 여부가 갈릴 때만 「조정」도 겹침이다(12-29 화면-6)", () => {
    const orig = v({ exe: "100" });
    const at = (mine: Partial<Vals>, now: Partial<Vals>) => {
      const m = v({ exe: "100", ...mine }), n = v({ exe: "100", ...now });
      const c = mergeRow(orig, m, n, []).clash;
      return [c.includes("exe"), adjClash(c, m, n)];
    };
    expect(at({ exe: "200" }, { exe: "300" })).toEqual([true, false]);
    expect(at({ exe: "200", adj: true }, { exe: "300", adj: true })).toEqual([true, false]);
    expect(at({ exe: "200" }, { adj: true })).toEqual([true, true]);
    expect(at({ exe: "200" }, { exe: "-300" })).toEqual([true, true]); // 마이너스는 고르지 않아도 조정이다
    expect(at({ exe: "200" }, {})).toEqual([false, false]);
  });
});
