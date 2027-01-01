/** 부품이 화면에 붙는 차례와 창으로 돌아온 때의 연결 (12-31 검토). 규칙(formDom)만 시험해, 정작 그것을 부르는 때가 어긋난 것을 몰랐다 */
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ layout: false, refresh: vi.fn() }));
vi.mock("react", async (real) => {
  const { hooks } = await import("./runHooks");
  return {
    ...(await real<typeof import("react")>()), ...hooks,
    // 서버가 그린 화면을 이어받는 때: React 가 셋째 함수를 부른다
    useSyncExternalStore: (_s: unknown, get: () => unknown, served?: () => unknown) => { served?.(); return get(); },
    useLayoutEffect: (run: () => void, deps?: unknown[]) => hooks.useLayoutEffect(() => { at.layout = true; try { return run(); } finally { at.layout = false; } }, deps),
  };
});
vi.mock("react-dom", async (real) => ({ ...(await real<typeof import("react-dom")>()), useFormStatus: () => ({ pending: false }), flushSync: (f: () => void) => f() }));
vi.mock("next/navigation", () => ({ useRouter: () => at }));
import { ActionForm, CUT, SendButton } from "@/components/ActionForm";
import { UnknownPartners } from "@/components/PartnerNames";
import { EDITED } from "@/components/keepGroup";
import { mount } from "./runHooks";

afterEach(() => { vi.unstubAllGlobals(); at.refresh.mockClear(); });
const rest = () => new Promise((r) => setTimeout(r));

it("저장 폼은 켜지기 전에 적은 것을 다시 알린다. 폼의 ref 는 안쪽 부품의 layout 단계에서는 아직 비어 있다", async () => {
  class In extends EventTarget { type = "text"; name = "memo"; isConnected = true; defaultValue = ""; p8early?: unknown[] = [1, "먼저 적음"]; now = ""; get value() { return this.now; } set value(v) { this.now = v; } matches() { return false; } }
  class Other {}
  vi.stubGlobal("HTMLInputElement", In);
  vi.stubGlobal("HTMLSelectElement", Other);
  vi.stubGlobal("HTMLTextAreaElement", Other);
  vi.stubGlobal("window", new EventTarget());
  const told = vi.fn();
  window.addEventListener(EDITED, told);
  vi.stubGlobal("location", { pathname: "/projects/new" });
  vi.stubGlobal("document", { documentElement: { hasAttribute: () => false, toggleAttribute: () => undefined } });
  const memo = new In(), heard: string[] = [];
  memo.addEventListener("input", () => heard.push(memo.value));
  const form = Object.assign(new EventTarget(), { elements: [memo], dataset: {} as Record<string, string>, isConnected: true, getAttribute: () => null });
  const Busy = mount(ActionForm, {}).all().find((e) => "form" in e.props)!.type as (p: object) => unknown;
  mount(Busy, { form: { get current() { return at.layout ? null : form; } }, turn: 0, look: () => undefined });
  await rest();
  expect(heard).toEqual(["먼저 적음"]);
  expect(form.dataset.dirty).toBe("1");
  expect(told).toHaveBeenCalledTimes(1); // 「저장 전」 표시와 입력 보관
});

it("저장의 답이 끊기면 오류 화면으로 가지 않고 적던 것을 그대로 둔다. 서버가 답한 오류(화면 이동)는 그대로 넘긴다", async () => {
  vi.stubGlobal("window", new EventTarget());
  const cut = vi.fn();
  window.addEventListener(CUT, cut);
  const form = new EventTarget();
  const sendOf = (e: unknown) => {
    const on = mount(ActionForm, { action: async () => { throw e; } }, form);
    const { props } = on.all()[0] as unknown as { props: { action: (fd: FormData) => Promise<void> } };
    return props.action(new FormData());
  };
  await sendOf(new TypeError("Failed to fetch"));
  expect(cut).toHaveBeenCalledTimes(1);
  // React 가 폼을 처음 값으로 되돌리려는 것을 막는다. 그다음 것은 막지 않는다
  const reset = () => { const e = new Event("reset", { cancelable: true }); form.dispatchEvent(e); return e.defaultPrevented; };
  expect([reset(), reset()]).toEqual([true, false]);
  const moved = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/cards;307;" });
  await expect(sendOf(moved)).rejects.toBe(moved);
  expect(cut).toHaveBeenCalledTimes(1);
});

it("폼의 동작이 아닌 제 동작으로 보내는 단추(「지급예정일 저장」)도 답이 끊기면 적던 것을 그대로 둔다. formAction 은 그 단추에만 쓴다", async () => {
  vi.stubGlobal("window", new EventTarget());
  const cut = vi.fn();
  window.addEventListener(CUT, cut);
  const form = new EventTarget();
  const on = mount(SendButton, { action: async () => { throw new TypeError("Failed to fetch"); } }, { form });
  await (on.all().find((e) => e.type === "button")!.props as unknown as { formAction: (fd: FormData) => Promise<void> }).formAction(new FormData());
  expect(cut.mock.calls[0][0].detail).toBe(form);
  const used = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && /\bformAction=/.test(readFileSync(`src/${f}`, "utf8")));
  expect(used).toEqual(["components/ActionForm.tsx"]);
});

it("새 탭에서 업체를 등록하고 돌아오면 안내에서 빼고 표도 새로 읽는다. 그대로면 읽지 않는다", async () => {
  vi.stubGlobal("window", new EventTarget());
  let left = ["가", "나"];
  vi.stubGlobal("fetch", async () => ({ ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => left }));
  const on = mount(UnknownPartners, { names: ["가", "나"] });
  const back = async () => { window.dispatchEvent(new Event("focus")); await rest(); return at.refresh.mock.calls.length; };
  expect(await back()).toBe(0);
  left = ["나"];
  expect(await back()).toBe(1);
  expect(on.all().filter((e) => e.type === "a")).toHaveLength(1);
});
