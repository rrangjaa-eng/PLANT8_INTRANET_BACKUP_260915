/**
 * 페이먼트 표의 줄에 적던 내용을 새로고침 너머로 넘기기(src/lib/rowKeep.ts, 2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * 새로고침은 모듈을 새로 불러오는 것으로 흉내 낸다(브라우저 저장 공간만 남는다).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vals } from "@/lib/rowKeep";

let box: Record<string, string> = {};
const page = { pathname: "/projects/1/lines" };
beforeEach(() => {
  box = {};
  page.pathname = "/projects/1/lines";
  vi.stubGlobal("location", page);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => void (box[k] = v), removeItem: (k: string) => void delete box[k] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const open = async () => {
  vi.resetModules();
  return import("@/lib/rowKeep");
};
const vals = (over: Partial<Vals> = {}): Vals => ({ c1: 1, t1: "", t2: "무대", price: "1,000", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false, ...over });
const line = (num: number, remark: string) => ({ num, ver: `v${num}`, base: vals(), vals: vals({ remark }) });

describe("새 버전이 나와 저장이 안 됐을 때 줄에 적던 내용", () => {
  it("저장을 누른 줄뿐 아니라 함께 적던 줄·새 항목, 안내 뒤에 더 적은 것까지 새로고침 뒤 한 번씩 돌려준다", async () => {
    const a = await open();
    let memo = "처음";
    a.watchRow(() => ({ form: "bulk", line: line(7, memo) }));
    a.watchRow(() => null); // 고치지 않은 줄
    a.watchRow(() => ({ form: "bulk", fresh: { vals: vals({ t2: "새것" }), once: "표1" } }));
    a.markStaleRows();
    memo = "더 적음";
    a.keepOnLeave();
    const b = await open();
    expect(b.takeLine(8)).toBeNull();
    expect(b.takeLine(7)).toEqual(line(7, "더 적음")); // 고치기 전 내용·지문도 함께(그사이 남이 고쳤으면 겹침으로 알린다)
    expect(b.takeLine(7)).toBeNull();
    expect(b.takeNews()).toEqual([{ vals: vals({ t2: "새것" }), once: "표1" }]);
    expect(b.takeNews()).toEqual([]);
    expect((await open()).takeLine(7)).toBeNull(); // 다시 새로고침하면 되살리지 않는다
  });
  it("새 버전 탓이 아닌 때(연결 끊김 등)에는 적어 두지 않는다: 이미 등록된 항목이 되살아나 두 번 등록되지 않게", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.keepOnLeave();
    a.rememberSent("bulk");
    expect(a.rowsKept("bulk")).toBe(false);
    expect(box).toEqual({});
  });
  it("「일괄 저장」은 표가 오류 화면으로 바뀐 뒤 새 버전 탓으로 알려지면 보낸 때의 줄을 되살린다", async () => {
    const a = await open();
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.rememberSent("bulk");
    off(); // 오류 화면: 표가 사라짐
    a.confirmSent();
    a.keepOnLeave();
    expect((await open()).takeLine(7)).toEqual(line(7, "x"));
  });
  it("다른 화면에서는 채우지 않고, 두 시간이 지났거나 버리고 떠나기로 했으면 되살리지 않는다", async () => {
    const keep = async () => {
      const a = await open();
      a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
      a.markStaleRows();
      return a;
    };
    await keep();
    page.pathname = "/projects/2/lines";
    expect((await open()).takeLine(7)).toBeNull();
    page.pathname = "/projects/1/lines";
    (await keep()).dropRows();
    expect((await open()).takeLine(7)).toBeNull();
    await keep();
    vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60 * 1000 + 1000 });
    expect((await open()).takeLine(7)).toBeNull();
  });
  it("모두 적어 두었을 때만 「떠날까요?」를 묻지 않는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.markStaleRows();
    expect(a.rowsKept("bulk")).toBe(true);
    expect(a.rowsKept("다른 폼")).toBe(false);
    vi.stubGlobal("sessionStorage", { setItem: () => { throw new Error("막힘"); }, removeItem: () => {}, getItem: () => null });
    expect(a.rowsKept("bulk")).toBe(false);
  });
});
