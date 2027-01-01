/** 사용촉진 화면 부품: 저장이 거절돼 되채운 뒤에도 발송 인원과 날짜 줄이 맞는가 (브라우저 없이) */
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
const kept = vi.hoisted(() => ({ g: null as any }));
vi.mock("@/components/keepGroup", async (real) => ({ ...(await real<typeof import("@/components/keepGroup")>()), useKeepGroup: (g: unknown) => { kept.g = g; } }));

import { SendButton } from "@/app/(app)/leave/promo/SendBar";
import { PickAll } from "@/components/Picks";
import { PlanRows } from "@/app/(app)/leave/PlanRows";
import { REFILLED } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { DateInput } from "@/components/DateInput";
import { DAY } from "@/lib/leaveRules";
import { mount } from "./runHooks";

afterEach(() => vi.unstubAllGlobals());
/** 고를 칸 셋이 든 폼 */
function page() {
  const win = new EventTarget(), form = Object.assign(new EventTarget(), { boxes: [true, true, true].map((checked) => ({ checked })), querySelectorAll: () => form.boxes }) as any;
  vi.stubGlobal("window", win);
  return { form, at: { closest: () => form, indeterminate: false }, refill: (f: unknown) => win.dispatchEvent(new CustomEvent(REFILLED, { detail: f })) };
}

describe("발송 단추와 모두 선택", () => {
  it("되채운 선택이 인원 수에 바로 반영된다", () => {
    const { form, at, refill } = page(), b = mount(SendButton, { step: 1, n: 3 }, at);
    const n = () => (b.part(ConfirmButton)?.props.children as unknown[] | undefined)?.join("");
    expect(n()).toBe("1차 발송 3명");
    form.boxes[0].checked = false;
    refill({});
    expect(n()).toBe("1차 발송 3명"); // 다른 폼의 되채움
    refill(form);
    expect(n()).toBe("1차 발송 2명");
    for (const x of form.boxes) x.checked = false;
    form.dispatchEvent(new Event("change"));
    expect(n()).toBeUndefined();
  });
  it("일부만 고르면 일부 선택으로 보인다", () => {
    const { form, at, refill } = page(), b = mount(PickAll, { n: 3 }, at), box = () => b.part("input")!.props.checked;
    expect([box(), at.indeterminate]).toEqual([true, false]);
    form.boxes[0].checked = false;
    refill(form);
    expect([box(), at.indeterminate]).toEqual([false, true]);
  });
});

it("사용계획서: 거절돼 돌아오면 늘린 날짜 줄이 다시 선다", () => {
  const rule = { min: "2027-07-06", max: "2027-12-31", off: [], busy: [], limit: 40, all: false };
  const rows = (b: ReturnType<typeof mount>) => b.all().filter((e) => e.type === DateInput && e.props.name === "from").length;
  const b = mount(PlanRows, { rule, spans: [], send: "제출" });
  expect([rows(b), kept.g.get()]).toEqual([2, null]);
  (b.part("button")!.props as any).onClick();
  (b.part("button")!.props as any).onClick();
  const held = kept.g.get();
  expect([rows(b), held]).toEqual([4, { orig: 2, mine: 4 }]);
  const again = mount(PlanRows, { rule, spans: [], send: "제출" });
  kept.g.put(held.orig, held.mine);
  expect(rows(again)).toBe(4);
});

it("사용계획서: 저장이 거절할 날짜면 제출 단추가 꺼지고, 다 맞으면 켜진다", () => {
  vi.stubGlobal("window", new EventTarget());
  const vals: Record<string, string[]> = { from: ["", ""], to: ["", ""] }, form = new EventTarget();
  const el = { closest: () => form, querySelectorAll: (s: string) => vals[/name="(\w+)"/.exec(s)![1]].map((value) => ({ value })) };
  const rule = { min: "2027-07-06", max: "2027-12-31", off: [], busy: [], limit: 2 * DAY, all: true };
  const b = mount(PlanRows, { rule, spans: [], send: "제출" }, el), off = () => b.all().find((e) => e.props.className === "btn primary")!.props.disabled;
  const put = (from: string, to: string) => { vals.from[0] = from; vals.to[0] = to; form.dispatchEvent(new Event("input")); return off(); };
  expect(off()).toBe(true);
  expect(put("2027-08-03", "2027-08-02")).toBe(true); // 거꾸로
  expect(put("2027-08-03", "")).toBe(true); // 이틀을 모두 정해야 함
  expect(put("2027-08-03", "2027-08-04")).toBe(false);
  expect(put("", "")).toBe(true);
});
