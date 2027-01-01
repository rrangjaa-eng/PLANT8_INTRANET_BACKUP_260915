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
import { dueKeptText } from "@/lib/payDue";
import { projectRejectedText } from "@/lib/repo/projects";
import { REOPEN_NOTE } from "@/lib/rules";
import { mount } from "./runHooks";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("되돌리기가 붙은 안내", () => {
  it("휴대폰에서 단추 글자가 세로로 꺾이지 않는다: 줄어드는 것은 글뿐이다", () => {
    expect(src("src/app/globals.css")).toContain(".done-note > :not(span) { flex: none; }");
  });
  it("누를 단추가 있으면 스스로 사라지지 않는다", () => {
    expect(src("src/components/DoneNote.tsx")).toContain('life === "on" && !act ? text : ""');
  });
});

describe("줄이 바뀐 직후의 누름", () => {
  it("잠깐 받지 않는다: 빠른 두 번째 누름이 올라온 다음 줄을 정하지 않게", async () => {
    vi.useFakeTimers();
    const { SteadyBody, HOLD_MS } = await import("@/components/SteadyBody");
    const m = mount(SteadyBody, { sig: "1,2", children: null } as never);
    const press = () => { const e = { preventDefault: vi.fn(), stopPropagation: vi.fn() }; (m.part("tbody")!.props.onClickCapture as (e: unknown) => void)(e); return e.preventDefault.mock.calls.length > 0; };
    expect(press()).toBe(false); // 처음 연 화면은 바로 누를 수 있다
    m.update({ sig: "2", children: null } as never);
    expect(press()).toBe(true);
    vi.advanceTimersByTime(HOLD_MS + 1);
    expect(press()).toBe(false);
    vi.useRealTimers();
  });
});

describe("얼마나 보일까", () => {
  it("짧은 안내는 6초, 긴 안내는 더 오래 보인다", () => {
    expect(noticeMs("저장했습니다.")).toBe(6000);
    expect(noticeMs("「" + "가".repeat(65) + "」 저장했습니다.")).toBe(3000 + 75 * 120);
  });
  it("시킨 대로 됐다는 안내는 스스로 사라진다", () => {
    for (const m of [
      "바뀐 내용이 없습니다.",
      "저장하고 승인요청했습니다.",
      "관리팀 승인했습니다. 지급예정일 2026.12.30. (P.NO 1234567 · (주)못난이 · 1,200,000원)",
      "반려했습니다. 등록자에게 반려 메일을 보냈습니다. (P.NO 12 · 가나 · 1,000원)",
      "반려했습니다. 담당자가 수정해 다시 승인요청합니다. (행사)",
      "지급예정일을 저장했습니다: 2026.12.30 (P.NO 12)",
      "프로젝트를 등록했습니다. 번호 [27001]",
      "프로젝트를 수정했습니다. 행사일이 2027년으로 바뀌어 2027년 목록에 표시됩니다. 프로젝트 번호 [26001]는 그대로입니다. (행사)",
      "저장했습니다. (바뀐 프로젝트 3건)",
      "「행사」에 3건 등록했습니다. 프로젝트 실행가에도 반영됐습니다.",
      "「화면」 설정을 저장했습니다. 지금부터 적용됩니다.",
      "바로 아래에 복사했습니다.",
      "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다.",
      "이미 삭제된 카드입니다.",
      "김하나 직원의 로그인 잠금을 해제했습니다. 현재 비밀번호로 다시 로그인할 수 있습니다.",
      "김하나 직원 정보를 저장했습니다. 기획1 팀장은 김둘 님이 이어받았습니다.",
      "이미 저장되었습니다. 저장이 두 번 전송되어 한 장만 만들었습니다.",
      "「법인카드 1」은 이미 사용 중입니다.",
      "「법인카드 1」을 사용 중지했습니다. 사용 내역은 그대로 유지되고, 사용 등록 화면의 카드 선택에서만 제외됩니다.",
      "2027년 매출로 유지합니다. (행사)",
      "기록을 삭제했습니다. 잔액이 그만큼 늘었습니다.",
    ]) expect(noticeMs(m), m).not.toBeNull();
  });
  it("더 할 일이 있거나, 하지 못했거나, 뜻밖의 것이 있다는 안내는 스스로 사라지지 않는다", () => {
    for (const m of [
      "반려했습니다. 메일 발송에 실패했습니다. 등록자에게 직접 전달해 주세요.",
      "저장했습니다. 관리팀·대표가 실행가·페이먼트 등록 화면에서 업체명을 수정해야 합니다(조정 항목은 그대로 두면 됩니다).",
      "저장했습니다. 같은 항목에 2개는 붙지 않았습니다.",
      "저장했습니다. 아직 승인요청 전입니다. 「저장하고 승인요청」을 눌러야 결재가 시작됩니다.",
      "김하나 직원의 로그인 잠금을 해제했습니다. 로그인이 「차단」된 계정이라, 「수정」에서 「허용」으로 바꿔야 로그인할 수 있습니다.",
      `관리팀 승인했습니다. ${dueKeptText("")} (P.NO 12)`,
      `${dueKeptText("2026-12-30")} (P.NO 12)`,
      projectRejectedText("adminReject", true) + " (행사)",
      "저장했습니다. 관리팀·대표 승인이 끝난 프로젝트 2건은 예전 이름 그대로 두었습니다.",
      "저장했습니다. 은행이 비어 있어 이 업체로는 페이먼트를 만들 수 없습니다.",
      "저장했습니다. 이 항목이 묶인 페이먼트(P.NO 12)를 열면 금액 칸이 새 실행가로 다시 채워집니다. 확인하고 저장(승인요청)해야 요청 금액이 바뀝니다.",
      "프로젝트를 수정했습니다. 행사일이 2027년으로 바뀌어 이월 표시는 해제했습니다. (행사)",
      "저장했습니다. 다만 저장한 뒤 처리에서 오류가 났습니다.",
      "이 항목은 이미 페이먼트가 있어 그 페이먼트를 열었습니다.",
      "관리팀 승인했습니다. 대표가 올린 페이먼트라 결재가 모두 끝났습니다. 지급예정일 2026.12.30. (P.NO 12)",
      "저장했습니다. 복사한 항목은 그 뒤 삭제되었습니다.",
      "처음 보는 안내 문장입니다.",
      REOPEN_NOTE,
    ]) expect(noticeMs(m), m).toBeNull();
  });
});

describe("언제 사라질까", () => {
  const on: Record<string, ((e: unknown) => void)[]> = {};
  const state = { hidden: false, focus: true, dialog: false, hover: false, focused: false, covered: false };
  const make = () => ({
    hidden: false,
    addEventListener: (k: string, f: (e: unknown) => void) => (on[k] ??= []).push(f),
    removeEventListener: (k: string, f: (e: unknown) => void) => { on[k] = (on[k] ?? []).filter((x) => x !== f); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 100, bottom: 100 }),
    contains: (x: unknown) => x === "안내",
    matches: (q: string) => (state.hover && q.includes(":hover")) || (state.focused && q.includes(":focus-within")),
  }) as unknown as HTMLElement;
  let el = make();
  const gone = vi.fn();
  type P = { el: HTMLElement | null; text: string; on: unknown; hold?: () => boolean };
  const Part = (p: P) => { useNoticeLife(p.el, p.text, p.on, gone, p.hold); return null; };
  const OK = "저장했습니다.";

  beforeEach(() => {
    vi.useFakeTimers();
    gone.mockClear();
    el = make();
    for (const k of Object.keys(on)) delete on[k];
    Object.assign(state, { hidden: false, focus: true, dialog: false, hover: false, focused: false, covered: false });
    vi.stubGlobal("document", { get hidden() { return state.hidden; }, hasFocus: () => state.focus, querySelector: () => (state.dialog ? {} : null), elementFromPoint: (_: number, y: number) => (state.covered && y < 10 ? "고정 메뉴" : "안내") });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("6초 뒤 한 번 사라진다. 화면에서 빠지면 재던 것도 그친다", () => {
    mount(Part, { el, text: OK, on: 1 });
    vi.advanceTimersByTime(5999);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    mount(Part, { el, text: OK, on: 1 }).unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([
    ["창이 뒤에 있음", "hidden", true],
    ["다른 창을 보는 중", "focus", false],
    ["대화창에 가림", "dialog", true],
    ["마우스를 올림", "hover", true],
    ["초점이 안에 있음", "focused", true],
    ["화면 밖이거나 고정 메뉴에 가림", "covered", true],
  ] as const)("%s: 그동안 남고, 풀리면 6초를 새로 잰다", (_, k, v) => {
    mount(Part, { el, text: OK, on: 1 });
    vi.advanceTimersByTime(3000);
    Object.assign(state, { [k]: v });
    vi.advanceTimersByTime(60000);
    expect(gone).not.toHaveBeenCalled();
    Object.assign(state, { [k]: !v });
    vi.advanceTimersByTime(5999);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("손가락으로 누른 뒤 남은 :hover 로는 붙잡지 않는다", () => {
    mount(Part, { el, text: OK, on: 1 });
    on.pointerover.forEach((f) => f({ pointerType: "touch" }));
    state.hover = true;
    vi.advanceTimersByTime(6000);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("두 번 보는 사이에 잠깐 올리거나 초점이 들어왔다 나가도 새로 잰다", () => {
    for (const [k, e] of [["pointerover", { pointerType: "mouse" }], ["focusin", {}]] as const) {
      gone.mockClear();
      const p = mount(Part, { el, text: OK, on: k });
      vi.advanceTimersByTime(5900);
      on[k].forEach((f) => f(e));
      vi.advanceTimersByTime(5800);
      expect(gone, k).not.toHaveBeenCalled();
      vi.advanceTimersByTime(300);
      expect(gone, k).toHaveBeenCalledTimes(1);
      p.unmount();
    }
  });
  it("상자가 늦게 붙어도(팝업이 넘긴 안내) 마우스를 올리면 남는다", () => {
    const p = mount(Part, { el: null, text: OK, on: 1 } as P);
    vi.advanceTimersByTime(10000);
    p.update({ el, text: OK, on: 1 });
    state.hover = true;
    vi.advanceTimersByTime(60000);
    expect(gone).not.toHaveBeenCalled();
  });
  it("복사한 줄이 늦게 나타나면 나타난 때부터 온전히 보인다", () => {
    let late = true;
    mount(Part, { el, text: OK, on: 1, hold: () => late });
    vi.advanceTimersByTime(5750);
    late = false;
    vi.advanceTimersByTime(5999);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("같은 글이라도 새 안내면 처음부터 다시 잰다", () => {
    const p = mount(Part, { el, text: OK, on: 1 });
    vi.advanceTimersByTime(4000);
    p.update({ el, text: OK, on: 2 });
    vi.advanceTimersByTime(5000);
    expect(gone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it("남길 안내와 이미 치운 안내는 재지 않는다", () => {
    mount(Part, { el, text: "메일 발송에 실패했습니다. 직접 전달해 주세요.", on: 1 });
    mount(Part, { el, text: "", on: 1 });
    expect(vi.getTimerCount()).toBe(0);
    mount(Part, { el, text: OK, on: 1 });
    el.hidden = true;
    vi.advanceTimersByTime(250);
    expect(vi.getTimerCount()).toBe(0);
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
  it("놓치면 안 되는 안내는 화면을 새로 받아도 남고, 다음 입력이 치우지 않으며, 다음 결과가 오면 바뀐다", () => {
    const must = "저장했습니다. 아직 승인요청 전입니다.";
    const p = mount(DoneNote, { text: must } as { text: string; failed?: boolean });
    p.update({ text: "" });
    expect(p.all()[0].props.text).toBe(must);
    const Line = p.all()[0].type as (x: { text: string }) => unknown;
    expect(mount(Line, { text: must }).all()[0].props["data-flash"]).toBeUndefined();
    expect(mount(Line, { text: "저장했습니다." }).all()[0].props["data-flash"]).toBe("msg");
    p.update({ text: "", failed: true }); // 다음 저장이 실패: 오류만 남는다
    expect(p.all()).toEqual([]);
    p.update({ text: "" });
    expect(p.all()).toEqual([]);
    p.update({ text: must });
    p.update({ text: "저장했습니다." });
    expect(p.all()[0].props.text).toBe("저장했습니다.");
    p.update({ text: "" });
    expect(p.all()).toEqual([]);
  });
  it("누를 단추가 붙은 안내는 다음 입력이 치우지 않고, 붙여 달라고 한 화면에서는 위에 붙는다", () => {
    const Line = mount(DoneNote, { text: "저장했습니다." }).all()[0].type as (x: { text: string; act?: unknown; stick?: boolean }) => unknown;
    const line = mount(Line, { text: "저장했습니다.", act: "되돌리기", stick: true }).all()[0].props;
    expect([line["data-flash"], String(line.className).includes("flash-stick")]).toEqual([undefined, true]);
    expect(src("src/app/globals.css")).toMatch(/\.flash-stick \{ position: sticky;/);
  });
  it("사라진 뒤에도 자리는 남아 아래 단추가 밀리지 않는다", () => {
    expect(src("src/app/globals.css")).toMatch(/\.done-note\.past \{ opacity: 0; visibility: hidden; \}/);
  });
  it("실행가 화면 아래 자리와 팝업이 넘긴 안내도 같은 규칙을 쓰고, 오류에는 쓰지 않는다", () => {
    expect(src("src/components/RowToasts.tsx")).toContain('useNoticeLife(box, toast.ok ? toast.msg : "", toast,');
    expect(src("src/components/Pop.tsx")).toContain('useNoticeLife(box, note?.tone === "msg" ? note.text : "", note,');
  });
});
