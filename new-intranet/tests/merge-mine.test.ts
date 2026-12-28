/**
 * 다시 저장 충돌 때 「내가 고친 칸만 채우기」 (결정 2026-12-28 동시-12).
 * 폼(FormKeeper)과 페이먼트 표 줄(LineCells)이 같은 규칙(lib/mergeMine)을 쓴다.
 */
import { describe, expect, it } from "vitest";
import { clashText, mergeMine } from "@/lib/mergeMine";
import { mergeRow } from "@/lib/lineMerge";

describe("칸 하나 합치기", () => {
  it("내가 안 고친 칸은 다른 사람이 저장한 새 값을 둔다(예전엔 옛 값으로 되돌렸다)", () => {
    expect(mergeMine("행사A", "행사A", "행사B")).toEqual({ value: "행사B" });
  });
  it("나만 고친 칸·둘이 같게 고친 칸은 내 값", () => {
    expect(mergeMine("100", "200", "100")).toEqual({ value: "200" });
    expect(mergeMine("100", "200", "200")).toEqual({ value: "200" });
  });
  it("둘이 다르게 고친 칸은 내 값을 두고 다른 사람 값을 함께 돌려준다", () => {
    expect(mergeMine("100", "200", "300")).toEqual({ value: "200", clash: "300" });
    expect(clashText("")).toBe("다른 사람이 저장한 값: (빈칸)");
  });
  it("같음 비교를 바꿀 수 있다(앞뒤 빈칸 무시 등)", () => {
    expect(mergeMine("a", " a ", "b", (x, y) => x.trim() === y.trim())).toEqual({ value: "b" });
  });
});

describe("페이먼트 표 줄 합치기", () => {
  const base = { c1: 3, t1: "", t2: "음향", price: "1,000", qty: "1", days: "1", exe: "1,000", company: "가업체", remark: "", adj: false };
  it("내가 단가만, 다른 사람이 업체명만 고쳤으면 둘 다 살고 겹침 없음", () => {
    const r = mergeRow(base, { ...base, price: "2,000" }, { ...base, company: "나업체" });
    expect(r.vals).toMatchObject({ price: "2,000", company: "나업체" });
    expect(r.clash).toEqual({});
  });
  it("둘 다 실행가를 다르게 고쳤으면 내 값을 두고 겹친 칸에 다른 사람 값", () => {
    const r = mergeRow(base, { ...base, exe: "1,500" }, { ...base, exe: "1,800", remark: "메모" });
    expect(r.vals).toMatchObject({ exe: "1,500", remark: "메모" });
    expect(r.clash).toEqual({ exe: "1,800" });
  });
  it("숫자는 쉼표 차이를 같은 값으로 본다", () => {
    const r = mergeRow(base, { ...base, price: "1000" }, { ...base, price: "3,000" });
    expect(r.vals.price).toBe("3,000");
    expect(r.clash).toEqual({});
  });
});
