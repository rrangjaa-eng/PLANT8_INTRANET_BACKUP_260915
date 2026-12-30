/**
 * 화면이 다 켜지기 전에(느린 휴대폰) 부품이 쥔 칸에 적거나 고른 것(formDom typedEarly·sayAgain, 12-30 검토 2).
 * 예전엔 부품이 서버 값으로 시작해 이것을 몰라, 칸에는 보이는데 저장되지 않았다. 브라우저가 없으므로 칸은 흉내 낸다. 실제 화면은 켜지는 것을 늦춰 따로 확인했다
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 값의 접근자는 브라우저처럼 칸 종류마다의 원형에 있다 */
class El extends EventTarget {
  #v = "";
  isConnected = true;
  own = true;
  options: { value: string; defaultSelected: boolean }[] = [];
  checked = false;
  constructor(public type: string, public name: string, public defaultValue = "", public defaultChecked = false) { super(); this.#v = defaultValue; this.checked = defaultChecked; }
  get value() { return this.#v; }
  set value(v: string) { this.#v = v; }
  closest() { return this.own ? this : null; }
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
  it("부품이 쥔 칸 가운데 서버 값과 달라진 것만 한 번 모아, 사람이 적은 것처럼 다시 알린다", async () => {
    const { sayAgain, typedEarly } = await import("@/components/formDom");
    const time = new Input("time", "start_time", "09:00"), same = new Input("text", "place", "서울"), plain = new Input("text", "memo"), who = new Select("select-one", "");
    const no = new Input("radio", "po", "N", true), yes = new Input("radio", "po", "Y");
    who.options = [{ value: "", defaultSelected: false }, { value: "a2", defaultSelected: false }];
    plain.own = false; // 부품 밖의 칸은 FormKeeper 가 맡는다
    [time.value, who.value, plain.value, no.checked, yes.checked] = ["10:30", "a2", "적음", false, true];
    const form = { elements: [time, same, plain, who, no, yes] } as unknown as HTMLFormElement;
    const typed = typedEarly(form);
    expect(typed.map(([el]) => el)).toEqual([time, who, yes]);
    // 같은 폼의 다른 부품이 또 모으지 않는다
    expect(typedEarly(form)).toEqual([]);
    const heard: string[] = [];
    time.addEventListener("input", () => heard.push(`시간 ${time.value}`));
    who.addEventListener("change", () => heard.push(`직원 ${who.value}`));
    yes.addEventListener("click", () => heard.push(`PO ${yes.checked}`));
    typed.forEach(sayAgain);
    expect(heard).toEqual(["시간 10:30", "직원 a2", "PO true"]);
  });
});
