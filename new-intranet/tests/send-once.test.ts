/** 답을 못 받은 전송을 다시 보낼 때 같은 한 번용 표를 쓰는지(components/sendOnce), 탭 보관함을 못 쓰는 브라우저 포함 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendDone, sendToken, sentValues } from "@/components/sendOnce";
import { isOnceToken } from "@/lib/onceToken";

function fakeStorage(broken = false) {
  const m = new Map<string, string>();
  const no = () => { throw new Error("막힘"); };
  return broken ? { getItem: no, setItem: no, removeItem: no } : { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const SAVED = { settled: true };
const as = (who: string) => vi.stubGlobal("document", { querySelector: () => ({ dataset: { who } }) });

describe.each([["보관함이 있는 브라우저", false], ["보관함을 못 쓰는 브라우저", true]])("한 번용 표 — %s", (_n, broken) => {
  beforeEach(() => { vi.stubGlobal("sessionStorage", fakeStorage(broken)); as("1"); });
  afterEach(() => { for (const k of ["copy:1", "copy:2"]) sendDone(sendToken(k), SAVED); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("저장이 확인될 때까지 같은 일은 같은 표, 확인된 뒤에는 새 표", () => {
    const a = sendToken("copy:1");
    expect(isOnceToken(a)).toBe(true);
    expect(sendToken("copy:1")).toBe(a);
    sendDone(a, SAVED);
    expect(sendToken("copy:1")).not.toBe(a);
  });
  it("거절·저장 막힘·DB 오류처럼 저장이 확인되지 않은 답이면 표와 적은 내용을 남긴다", () => {
    const a = sendToken("copy:1", { start: "2027-01-02" });
    sendDone(a, {});
    expect(sentValues("copy:1")).toEqual({ start: "2027-01-02" });
    expect(sendToken("copy:1")).toBe(a);
  });
  it("적은 내용은 일마다 따로 남는다: 다른 일을 보내고 저장돼도 앞 일의 내용이 사라지지 않고, 저장된 일의 내용만 지워진다", () => {
    sendToken("copy:1", { start: "2027-01-02" });
    const b = sendToken("copy:2", { name: "나" });
    sendDone(b, SAVED);
    expect(sentValues("copy:1")).toEqual({ start: "2027-01-02" });
    expect(sentValues("copy:2")).toBeNull();
    as("2");
    expect(sentValues("copy:1")).toBeNull();
    as("1");
  });
  it("며칠 뒤에 다시 누르거나 그사이 다른 일을 많이 보내도 같은 표와 내용이다", () => {
    const a = sendToken("copy:1", { start: "2027-01-02" });
    vi.useFakeTimers({ now: Date.now() + 80 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    const others = Array.from({ length: 60 }, (_, i) => sendToken(`other:${i}`));
    expect(sentValues("copy:1")).toEqual({ start: "2027-01-02" });
    expect(sendToken("copy:1")).toBe(a);
    for (const t of others) sendDone(t, SAVED);
  });
  it("앞 전송의 답이 늦게 와도 그 뒤에 새로 보낸 표를 지우지 않는다", () => {
    const a = sendToken("copy:1");
    sendDone(a, SAVED);
    const b = sendToken("copy:1");
    sendDone(a, SAVED);
    expect(sendToken("copy:1")).toBe(b);
  });
  it("일이 다르면 다른 표이고, 한 일의 답이 다른 일의 표를 지우지 않는다", () => {
    const a = sendToken("copy:1");
    const b = sendToken("copy:2");
    expect(b).not.toBe(a);
    sendDone(b, SAVED);
    expect(sendToken("copy:1")).toBe(a);
  });
  it("다른 사람이 로그인했으면 앞사람의 표를 쓰지 않는다", () => {
    const a = sendToken("copy:1");
    as("2");
    const b = sendToken("copy:1");
    expect(b).not.toBe(a);
    sendDone(b, SAVED);
    as("1");
    expect(sendToken("copy:1")).toBe(a);
  });
});
