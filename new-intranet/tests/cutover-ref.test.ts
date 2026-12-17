/** 전환 예약에 쓸 예전 인트라넷 자료 고르기 (src/lib/cutover.ts cutoverRef, 코덱스 X-11) */
import { describe, expect, it } from "vitest";
import { cutoverRef } from "@/lib/cutover";

const A = "sync/20261217T010000Z.fp.txt", B = "sync/20261217T020000Z.fp.txt";

describe("전환 예약 자료", () => {
  it("보통: 반영된 자료로. 새 자료가 반영 전이면 받지 않는다", () => {
    expect(cutoverRef("canceled", { imported_ref: A, pending_ref: null })).toEqual({ ref: A });
    expect(cutoverRef("failed", { imported_ref: A, pending_ref: B })).toHaveProperty("why");
    expect(cutoverRef(undefined, null)).toHaveProperty("why");
  });
  it("멈춤에서 다시 예약: 가져오기가 멈춰 반영 전으로 남은 가장 새 자료로 (다시 예약할 길이 막히지 않게)", () => {
    expect(cutoverRef("broken", { imported_ref: A, pending_ref: B })).toEqual({ ref: B });
    expect(cutoverRef("broken", { imported_ref: A, pending_ref: null })).toEqual({ ref: A });
    expect(cutoverRef("broken", { imported_ref: null, pending_ref: null })).toHaveProperty("why");
  });
});
