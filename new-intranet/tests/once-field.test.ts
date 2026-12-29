/**
 * 등록 폼의 한 번용 표를 누가 언제 바꾸는가(OnceField). 답이 끊긴 뒤 팝업을 닫거나 정렬만 해도 서버가 새 표를 그려 보내,
 * 적던 내용은 그대로인데 표만 바뀌어 다시 누르면 두 번 등록됐다. 부품을 실제로 움직여 본다(runHooks).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

import { FORM_SAVED } from "@/components/keepGroup";
import { giveOnce, OnceField } from "@/components/OnceField";
import { isOnceToken, newOnceToken } from "@/lib/onceToken";
import { mount } from "./runHooks";

class Field { value = ""; constructor(public form: unknown) {} }
beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("HTMLInputElement", Field);
});
function open(first: string) {
  const form = {} as HTMLFormElement;
  const el = new Field(form);
  Object.assign(form, { elements: { namedItem: (n: string) => (n === "_once" ? el : null) } });
  const on = mount(OnceField, { first }, el);
  return { ...on, form, el, token: () => on.field("_once").props.value as string };
}
const saved = (form: HTMLFormElement) => window.dispatchEvent(new CustomEvent(FORM_SAVED, { detail: form }));

describe("한 번용 표는 화면이 쥔다", () => {
  it("서버가 새 표로 다시 그려도 쓰던 표를 그대로 보낸다", () => {
    const a = open("t-1");
    a.update({ first: "t-2" });
    expect(a.token()).toBe("t-1");
  });
  it("이 폼의 저장이 끝났을 때만 새 표를 받는다", () => {
    const a = open("t-1"), b = open("t-9");
    saved(a.form);
    expect(a.token()).not.toBe("t-1");
    expect(isOnceToken(a.token())).toBe(true);
    expect(b.token()).toBe("t-9");
    const next = a.token();
    a.update({ first: "t-3" });
    expect(a.token()).toBe(next);
  });
  it("새로 선 폼에 되채운 표는 그 뒤 다시 그려도 남는다. 다른 폼의 표는 바뀌지 않는다", () => {
    const old = newOnceToken();
    const a = open("t-1"), b = open("t-9");
    giveOnce(a.form, old);
    expect(a.el.value).toBe(old); // 다시 그려지기 전에 보내도 이 표다
    a.update({ first: "t-2" });
    expect(a.token()).toBe(old);
    expect(b.token()).toBe("t-9");
  });
});
