/** 완료 안내가 저절로 사라지는 규칙: 얼마나 보이고, 언제 멈추고, 무엇은 남는가 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
const url = vi.hoisted(() => ({ q: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(url.q), usePathname: () => "/" }));

import { DoneNote } from "@/components/DoneNote";
import { Flash } from "@/components/Flash";
import { useNoticeLife } from "@/components/useNoticeLife";
import { noticeMs } from "@/lib/noticeLife";
import { REOPEN_NOTE } from "@/lib/rules";
import { mount } from "./runHooks";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("얼마나 보일까", () => {
  it("짧은 안내는 6초, 긴 안내는 더 오래 보인다", () => {
    expect(noticeMs("저장했습니다.")).toBe(6000);
    expect(noticeMs("가".repeat(75))).toBe(12000);
  });
  it("더 할 일이 있거나 하지 못한 것이 있다는 안내는 스스로 사라지지 않는다", () => {
    for (const m of [
      "반려했습니다. 메일 발송에 실패했습니다. 등록자에게 직접 알려 주세요.",
      "저장했습니다. 관리팀·대표가 실행가·페이먼트 등록 화면에서 업체명을 고쳐야 합니다(조정 항목은 그대로 두면 됩니다).",
      "저장했습니다. 같은 항목에 2개는 붙지 않았습니다.",
      REOPEN_NOTE,
    ]) expect(noticeMs(m), m).toBeNull();
  });
});

describe("언제 사라질까", () => {
  const on: Record<string, (() => void)[]> = {};
  const target = () => ({ addEventListener: (k: string, f: () => void) => (on[k] ??= []).push(f), removeEventListener: (k: string, f: () => void) => { on[k] = (on[k] ?? []).filter((x) => x !== f); } });
  const fire = (k: string) => [...(on[k] ?? [])].forEach((f) => f());
  const state = { hidden: false, focus: true, dialog: false, hover: false, see: (_: boolean) => {} };
  const el = { ...target(), matches: () => state.hover } as unknown as HTMLElement;
  const gone = vi.fn();
  const Part = (p: { text: string; on: unknown; hold?: () => boolean }) => { useNoticeLife({ current: el }, p.text, p.on, gone, p.hold); return null; };

  beforeEach(() => {
    vi.useFakeTimers();
    gone.mockClear();
    for (const k of Object.keys(on)) delete on[k];
    Object.assign(state, { hidden: false, focus: true, dialog: false, hover: false });
    vi.stubGlobal("window", target());
    vi.stubGlobal("document", { ...target(), get hidden() { return state.hidden; }, hasFocus: () => state.focus, querySelector: () => (state.dialog ? {} : null) });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(f: (e: { isIntersecting: boolean }[]) => void) { state.see = (v) => f([{ isIntersecting: v }]); }
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("6초 뒤 한 번 사라진다. 화면에서 빠지면 재던 것도 그친다", () => {
    mount(Part, { text: "저장했습니다.", on: 1 });
    vi.advanceTimersByTime(5999);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
    const b = mount(Part, { text: "저장했습니다.", on: 1 });
    b.unmount();
    vi.advanceTimersByTime(60000);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(Object.values(on).flat().length).toBe(5); // 첫 부품의 것만 남는다
  });
  it.each([
    ["창이 뒤에 있음", () => { state.hidden = true; }, () => { state.hidden = false; fire("visibilitychange"); }],
    ["다른 창을 보는 중", () => { state.focus = false; }, () => { state.focus = true; fire("focus"); }],
    ["대화창에 가림", () => { state.dialog = true; }, () => { state.dialog = false; fire("close"); }],
    ["마우스를 올림", () => { state.hover = true; }, () => { state.hover = false; fire("pointerleave"); }],
    ["화면 밖에 있음", () => state.see(false), () => state.see(true)],
  ])("%s: 그동안 남고, 풀리면 6초를 새로 잰다", (_, hold, free) => {
    mount(Part, { text: "저장했습니다.", on: 1 });
    vi.advanceTimersByTime(3000);
    hold();
    vi.advanceTimersByTime(60000 + 1234);
    expect(gone).not.toHaveBeenCalled();
    free();
    vi.advanceTimersByTime(5999);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("같은 글이라도 새 안내면 처음부터 다시 잰다", () => {
    const p = mount(Part, { text: "저장했습니다.", on: 1 });
    vi.advanceTimersByTime(4000);
    p.update({ text: "저장했습니다.", on: 2 });
    vi.advanceTimersByTime(5000);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("남길 안내는 시간이 지나도 그대로다", () => {
    mount(Part, { text: "메일 발송에 실패했습니다. 직접 알려 주세요.", on: 1 });
    vi.advanceTimersByTime(600000);
    expect(gone).not.toHaveBeenCalled();
  });
});

describe("어느 안내에 쓰는가", () => {
  it("화면 위 완료 안내만 스스로 사라지고, 오류 안내는 그대로 남는다", () => {
    const els = (Flash({ q: { msg: "저장했습니다.", error: "저장하지 못했습니다." } }).props.children as { type: unknown; props: Record<string, unknown> }[]).filter(Boolean);
    expect(els.filter((e) => e.type === DoneNote).map((e) => e.props.text)).toEqual(["저장했습니다."]);
    expect(els.find((e) => e.props["data-flash"] === "error")?.type).toBe("div");
  });
  it("같은 글의 안내가 다시 오면 새로 그린다(앞 안내가 사라진 채로 남지 않게)", () => {
    url.q = "msg=a";
    const p = mount(DoneNote, { text: "a" });
    const key = p.all()[0].key;
    url.q = "";
    p.update({ text: "a" });
    expect(p.all()[0].key).toBe(key);
    url.q = "msg=a";
    p.update({ text: "a" });
    expect(p.all()[0].key).not.toBe(key);
  });
  it("사라진 뒤에도 자리는 남아 아래 단추가 밀리지 않는다", () => {
    expect(src("src/app/globals.css")).toMatch(/\.done-note\.past \{ opacity: 0; visibility: hidden; \}/);
  });
  it("실행가 화면 아래 자리와 팝업이 넘긴 안내도 같은 규칙을 쓰고, 오류에는 쓰지 않는다", () => {
    expect(src("src/components/RowToasts.tsx")).toContain('useNoticeLife(box, toast.ok ? toast.msg : "", toast,');
    expect(src("src/components/Pop.tsx")).toContain('useNoticeLife(box, note?.tone === "msg" ? note.text : "", note,');
  });
});
