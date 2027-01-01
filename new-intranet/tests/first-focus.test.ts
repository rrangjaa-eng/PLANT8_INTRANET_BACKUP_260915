/** 화면·양식이 열릴 때 커서를 둘 자리의 규칙(components/FirstFocus) */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

class Box {
  value = ""; disabled = false; readOnly = false; shown = true; top = 100; went = "";
  form: unknown = null;
  constructor(public name: string, more: Partial<Box> = {}) { Object.assign(this, more); }
  getClientRects() { return this.shown ? [1] : []; }
  getBoundingClientRect() { return { top: this.top, bottom: this.top + 30 }; }
  focus() { doc.activeElement = this; }
  scrollIntoView() { this.went = "가운데"; }
}
const body = { name: "body" };
let doc: { activeElement: unknown; body: unknown; error: boolean; getElementById: () => null; querySelector: () => unknown };
let finger = false;
const heard = new Map<string, (e: unknown) => void>();
beforeEach(() => {
  finger = false;
  doc = { activeElement: body, body, error: false, getElementById: () => null, querySelector: () => (doc.error ? {} : null) };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLInputElement", Box);
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("matchMedia", () => ({ matches: finger }));
  vi.stubGlobal("window", { addEventListener: (t: string, f: (e: unknown) => void) => heard.set(t, f), removeEventListener: (t: string) => heard.delete(t) });
});
afterEach(() => vi.unstubAllGlobals());

async function open(boxes: Box[], props: { on?: string; touch?: boolean; blank?: boolean } = {}) {
  const { FirstFocus } = await import("@/components/FirstFocus");
  const form = { querySelectorAll: () => boxes };
  boxes.forEach((b) => (b.form = form));
  const r = (await import("./runHooks")).mount(FirstFocus, props, { closest: () => form });
  return { form, r, at: () => (doc.activeElement as { name: string }).name };
}

describe("열릴 때 커서 자리", () => {
  it("보이고 적을 수 있는 첫 칸이고, 이름을 주면 그 칸이다", async () => {
    const all = () => [new Box("접힘", { shown: false }), new Box("잠김", { disabled: true }), new Box("읽기", { readOnly: true }), new Box("company"), new Box("bank")];
    expect((await open(all())).at()).toBe("company");
    doc.activeElement = body;
    expect((await open(all(), { on: "bank" })).at()).toBe("bank");
  });
  it("손가락으로 쓰는 화면에서는 두지 않고 찾는 칸이 보이게만 한다. 적으러 연 화면은 둔다", async () => {
    finger = true;
    const bank = new Box("bank", { top: 1500 });
    expect([(await open([new Box("company"), bank], { on: "bank" })).at(), bank.went]).toEqual(["body", "가운데"]);
    expect((await open([new Box("q")], { touch: true })).at()).toBe("q");
  });
  it("다른 칸에 있는 커서와 거절된 저장의 커서를 빼앗지 않는다", async () => {
    doc.activeElement = new Box("적던 칸");
    expect((await open([new Box("company")])).at()).toBe("적던 칸");
    doc.activeElement = body;
    doc.error = true;
    expect((await open([new Box("company")])).at()).toBe("body");
  });
  it("로그인: 아이디가 비었으면 아이디, 되채워졌으면 비밀번호. 적고 있는 빈 아이디 칸에서는 옮기지 않는다", async () => {
    const id = new Box("id"), pass = new Box("pass");
    const a = await open([id, pass], { touch: true, blank: true });
    expect(a.at()).toBe("id");
    const refill = (form: unknown) => heard.get("p8:refilled")!({ detail: form });
    refill(a.form);
    expect(a.at()).toBe("id");
    id.value = "staff";
    refill({});
    expect(a.at()).toBe("id"); // 다른 폼이 채워진 것이다
    refill(a.form);
    expect(a.at()).toBe("pass");
    a.r.unmount();
    expect(heard.size).toBe(0);
  });
});
