/** 전환 예약에 쓸 예전 인트라넷 자료 고르기 (src/lib/cutover.ts cutoverRef) */
import { describe, expect, it } from "vitest";
import { cutoverRef } from "@/lib/cutover";

const A = "sync/20261217T010000Z.fp.txt", B = "sync/20261217T020000Z.fp.txt";

const checked_at = "2026-12-17 11:20:00";
const NOW = new Date("2026-12-17T11:30:00+09:00");

describe("전환 예약 자료", () => {
  it("보통: 반영된 자료로. 새 자료가 반영 전이면 받지 않는다", () => {
    expect(cutoverRef("canceled", { imported_ref: A, pending_ref: null, checked_at }, NOW)).toEqual({ ref: A });
    expect(cutoverRef("failed", { imported_ref: A, pending_ref: B, checked_at }, NOW)).toHaveProperty("why");
    expect(cutoverRef(undefined, null)).toHaveProperty("why");
  });
  it("자동 가져오기가 50분 넘게 돌지 않았으면 예약하지 않고 언제부터 멈췄는지 보인다(멈춤에서 다시 예약할 때도)", () => {
    const at = (kst: string) => new Date(`${kst.replace(" ", "T")}+09:00`);
    const st = { imported_ref: A, pending_ref: null, checked_at };
    expect(cutoverRef("canceled", st, at("2026-12-17 12:10:00"))).toEqual({ ref: A });
    for (const s of ["canceled", "failed", "broken", undefined] as const) {
      const r = cutoverRef(s, st, at("2026-12-17 12:10:01"));
      expect(r).toHaveProperty("why");
      if ("why" in r) expect(r.why).toMatch(/자동 가져오기가 2026.*11:20 뒤로 예전 인트라넷 자료를 살펴보지 못해\(50분 넘음\) 예약할 수 없습니다/);
    }
  });
  it("멈춤에서 다시 예약: 가져오기가 멈춰 반영 전으로 남은 가장 새 자료로 (다시 예약할 길이 막히지 않게)", () => {
    expect(cutoverRef("broken", { imported_ref: A, pending_ref: B, checked_at }, NOW)).toEqual({ ref: B });
    expect(cutoverRef("broken", { imported_ref: A, pending_ref: null, checked_at }, NOW)).toEqual({ ref: A });
    expect(cutoverRef("broken", { imported_ref: null, pending_ref: null, checked_at }, NOW)).toHaveProperty("why");
  });
});
