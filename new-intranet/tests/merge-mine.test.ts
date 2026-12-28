/**
 * 다시 저장 충돌 때 「내가 고친 칸만 채우기」 (결정 2026-12-28 동시-12).
 * 폼(FormKeeper)과 페이먼트 표 줄(LineCells)이 같은 규칙(lib/mergeMine)을 쓴다.
 */
import { describe, expect, it } from "vitest";
import { clashText, mergeMine, savedNow } from "@/lib/mergeMine";
import { mergeRow, openClash, takeOther } from "@/lib/lineMerge";
import { readFileSync } from "node:fs";
import { bulkProblem } from "@/lib/ver";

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
    expect(r.clash).toEqual([]);
  });
  it("둘 다 실행가를 다르게 고쳤으면 내 값을 두고 겹친 칸으로 알린다", () => {
    const r = mergeRow(base, { ...base, exe: "1,500" }, { ...base, exe: "1,800", remark: "메모" });
    expect(r.vals).toMatchObject({ exe: "1,500", remark: "메모" });
    expect(r.clash).toEqual(["exe"]);
  });
  it("숫자는 쉼표 차이를 같은 값으로 본다", () => {
    const r = mergeRow(base, { ...base, price: "1000" }, { ...base, price: "3,000" });
    expect(r.vals.price).toBe("3,000");
    expect(r.clash).toEqual([]);
  });
  it("분류는 한 묶음: 나는 소분류, 다른 사람은 대분류를 고쳤으면 섞지 않고 겹침으로 알린다", () => {
    const now = { ...base, c1: 5, t2: "케이터링" };
    const r = mergeRow(base, { ...base, t2: "조명" }, now);
    expect(r.vals).toMatchObject({ c1: 3, t2: "조명" });
    expect(r.clash).toEqual(["cate"]);
    expect(takeOther("cate", r.vals, now)).toMatchObject({ c1: 5, t2: "케이터링" });
  });
  it("정하지 않은 겹침은 화면을 다시 불러와도 남고, 그 값과 같게 고치면 사라진다", () => {
    const mine = { ...base, exe: "1,500" }, now = { ...base, exe: "1,800" };
    const first = mergeRow(base, mine, now);
    // 새 기준은 다른 사람 값(1,800). 그 뒤 다른 칸만 바뀐 새 화면이 와도 표시를 지킨다
    const again = mergeRow(now, first.vals, { ...now, remark: "메모" }, first.clash);
    expect(again.vals).toMatchObject({ exe: "1,500", remark: "메모" });
    expect(again.clash).toEqual(["exe"]);
    expect(openClash(again.clash, { ...again.vals, exe: "1800" }, now)).toEqual([]);
  });
  it("같은 칸이 두 번 이어 바뀌어도 내 값을 잃지 않는다", () => {
    const now1 = { ...base, exe: "1,800" }, now2 = { ...base, exe: "1,900" };
    const first = mergeRow(base, { ...base, exe: "1,500" }, now1);
    const second = mergeRow(now1, first.vals, now2, first.clash);
    expect(second.vals.exe).toBe("1,500");
    expect(second.clash).toEqual(["exe"]);
  });
});

describe("아직 정하지 않은 겹침(open)", () => {
  it("다른 까닭으로 또 거절돼도 겹친 표시를 잃지 않는다", () => {
    // 첫 거절에서 남의 값 B 를 새 기준으로 삼았다 → 두 번째 거절(빠진 칸)에서 now 는 그대로 B
    expect(mergeMine("B", "내", "B", Object.is, true)).toEqual({ value: "내", clash: "B" });
    expect(mergeMine("B", "내", "B")).toEqual({ value: "내" });
  });
  it("그 값으로 정했으면 겹친 것이 아니다", () => {
    expect(mergeMine("B", "B", "B", Object.is, true)).toEqual({ value: "B" });
  });
});

describe("되돌아온 화면에서 지금 저장된 값(savedNow)", () => {
  it("화면이 내가 적은 글자를 그대로 들고 있으면 서버가 그려 준 값을 쓴다", () => {
    expect(savedNow("내", "내", "서버")).toBe("서버");
    expect(savedNow("새값", "내", "서버")).toBe("새값");
    expect(savedNow("내", "내", undefined)).toBe("내");
  });
});

describe("일괄 저장을 받지 못한 까닭(bulkProblem)", () => {
  const none = { gone: [], stuck: [], stale: [], bad: [] };
  it("남이 고친 항목과 지운 항목이 함께 있으면 둘 다 알린다", () => {
    const m = bulkProblem({ ...none, gone: ["「가」"], stale: ["「나」"] })!;
    expect(m).toContain("「가」 항목은 그사이 다른 사람이 지웠습니다");
    expect(m).toContain("「나」 항목:");
  });
  it("잘못 적은 항목이 있어도 지운 항목을 알린다", () => {
    expect(bulkProblem({ ...none, gone: ["「가」"], bad: ["금액이 이상합니다."] })).toMatch(/지웠습니다.*금액이 이상합니다/);
  });
  it("많으면 다섯만 적고, 없으면 null", () => {
    expect(bulkProblem({ ...none, stuck: Array.from({ length: 7 }, (_, i) => `「${i}」`) })).toContain("외 2건");
    expect(bulkProblem(none)).toBeNull();
  });
});

describe("분류 고르는 칸(CategoryPicker)", () => {
  it("형제 칸의 key 가 겹치지 않는다(겹치면 React 가 숨은 칸을 빠뜨리거나 두 번 그린다)", () => {
    const keys = [...readFileSync("src/components/CategoryPicker.tsx", "utf8").matchAll(/ key="([^"]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(3);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
