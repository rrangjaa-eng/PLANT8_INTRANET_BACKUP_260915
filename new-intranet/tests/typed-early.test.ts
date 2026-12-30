/**
 * 화면이 다 켜지기 전에(느린 휴대폰) 칸에 적거나 고른 것(formDom EARLY_SCRIPT·typedEarly·sayAgain, 12-30 검토).
 * 예전엔 React 가 이것을 몰라, 칸에는 보이는데 저장되지 않았다. 브라우저가 없으므로 칸은 흉내 낸다. 실제 화면은 켜지는 것을 늦춰 따로 확인했다
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 값의 접근자는 브라우저처럼 칸 종류마다의 원형에 있다 */
class El extends EventTarget {
  #v = "";
  isConnected = true;
  form: unknown = null;
  only?: string[];
  options: { value: string; defaultSelected: boolean }[] = [];
  checked = false;
  constructor(public type: string, public name: string, public defaultValue = "", public defaultChecked = false) { super(); this.#v = defaultValue; this.checked = defaultChecked; }
  get value() { return this.#v; }
  set value(v: string) { this.#v = this.only && !this.only.includes(v) ? "" : v; }
  matches() { return false; }
  click() { this.checked = this.type === "radio" || !this.checked; this.dispatchEvent(new Event("click")); }
}
class Input extends El {}
class Select extends El {}
class Area extends El {}
for (const c of [Input, Select, Area]) Object.defineProperty(c.prototype, "value", Object.getOwnPropertyDescriptor(El.prototype, "value")!);
beforeEach(() => { for (const [k, c] of Object.entries({ HTMLInputElement: Input, HTMLSelectElement: Select, HTMLTextAreaElement: Area })) vi.stubGlobal(k, c); });
afterEach(() => vi.unstubAllGlobals());

describe("켜지기 전에 적은 것", () => {
  /** head 에 넣는 글을 그대로 돌려, 그 뒤의 입력 알림을 듣게 한다 */
  const listening = async () => {
    const m = await import("@/components/formDom"), on: ((e: { target: unknown }) => void)[] = [];
    new Function("addEventListener", m.EARLY_SCRIPT)((_: string, f: (e: { target: unknown }) => void) => on.push(f));
    const type = (el: El, v: string | boolean) => { if (typeof v === "boolean") el.checked = v; else el.value = v; on[0]({ target: el }); };
    return { ...m, type };
  };
  it("사람이 적은 칸만 적은 차례대로 한 번 꺼내, 지금 적은 것처럼 다시 알린다", async () => {
    const { sayAgain, typedEarly, type } = await listening();
    const time = new Input("time", "start_time", "09:00"), memo = new Area("textarea", "memo", "옛 글"), who = new Select("select-one", ""), back = new Input("text", "place", "서울");
    const old = new Input("text", "company", "가\n나"), pass = new Input("password", "pass"), no = new Input("radio", "po", "N", true), yes = new Input("radio", "po", "Y");
    who.options = [{ value: "", defaultSelected: false }, { value: "a2", defaultSelected: false }];
    const all = [time, memo, who, back, old, pass, no, yes], form = { elements: all } as unknown as HTMLFormElement;
    for (const el of all) el.form = form;
    old.value = "가나"; // 브라우저가 다듬은 값: 사람이 적은 것이 아니다
    type(who, "a2"); type(yes, true); type(time, "10:30"); type(memo, "새 글"); type(back, "부산"); type(back, "서울"); type(pass, "비밀");
    expect(Object.keys(pass)).not.toContain("p8early");
    memo.value = "옛 글"; // React 가 켜지며 되돌린 것
    const typed = typedEarly(form);
    expect(typed.map(([el]) => el)).toEqual([who, yes, time, memo]);
    expect(typedEarly(form)).toEqual([]);
    const heard: string[] = [];
    for (const el of [time, memo]) el.addEventListener("input", () => heard.push(el.value));
    who.addEventListener("change", () => heard.push(who.value));
    yes.addEventListener("click", () => heard.push(`PO ${yes.checked}`));
    typed.forEach(sayAgain);
    expect(heard).toEqual(["a2", "PO true", "10:30", "새 글"]);
  });
  it("앞 칸이 바뀌어 고를 것에서 빠졌으면 알리지 않는다", async () => {
    const { sayAgain } = await listening();
    const sub = new Select("select-one", "cate2");
    sub.options = [{ value: "0", defaultSelected: true }];
    sub.only = ["0"];
    sub.value = "0";
    let heard = 0;
    sub.addEventListener("change", () => heard++);
    sayAgain([sub as never, "77"]);
    expect([heard, sub.value]).toEqual([0, "0"]);
  });
});
