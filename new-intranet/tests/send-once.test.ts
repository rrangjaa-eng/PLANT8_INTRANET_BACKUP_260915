/** 답을 못 받은 전송을 다시 보낼 때 같은 한 번용 표를 쓰는지(components/sendOnce), 탭 보관함을 못 쓰는 브라우저 포함 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendDone, sendToken } from "@/components/sendOnce";
import { isOnceToken } from "@/lib/onceToken";

function fakeStorage(broken = false) {
  const m = new Map<string, string>();
  const no = () => { throw new Error("막힘"); };
  return broken ? { getItem: no, setItem: no, removeItem: no } : { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const as = (who: string) => vi.stubGlobal("document", { querySelector: () => ({ dataset: { who } }) });

describe.each([["보관함이 있는 브라우저", false], ["보관함을 못 쓰는 브라우저", true]])("한 번용 표 — %s", (_n, broken) => {
  beforeEach(() => { vi.stubGlobal("sessionStorage", fakeStorage(broken)); as("1"); });
  afterEach(() => { for (const k of ["copy:1", "copy:2"]) sendDone(k); vi.unstubAllGlobals(); });

  it("성공이 확인될 때까지 같은 내용은 같은 표, 확인된 뒤에는 새 표", () => {
    const a = sendToken("copy:1", "x");
    expect(isOnceToken(a)).toBe(true);
    expect(sendToken("copy:1", "x")).toBe(a);
    sendDone("copy:1");
    expect(sendToken("copy:1", "x")).not.toBe(a);
  });
  it("내용이나 일이 다르면 다른 표이고, 처음 내용으로 돌아오면 처음 표다", () => {
    const a = sendToken("copy:1", "x"), b = sendToken("copy:1", "y");
    expect(b).not.toBe(a);
    expect(sendToken("copy:2", "x")).not.toBe(a);
    expect(sendToken("copy:1", "x")).toBe(a);
    sendDone("copy:2");
    expect(sendToken("copy:1", "y")).toBe(b);
  });
  it("다른 사람이 로그인했으면 앞사람의 표를 쓰지 않는다", () => {
    const a = sendToken("copy:1", "x");
    as("2");
    expect(sendToken("copy:1", "x")).not.toBe(a);
    sendDone("copy:1");
    as("1");
    expect(sendToken("copy:1", "x")).toBe(a);
  });
});
