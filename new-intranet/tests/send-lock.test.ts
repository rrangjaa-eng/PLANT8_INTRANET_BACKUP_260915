import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => ({ pending: false }));
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("react-dom", async (real) => ({ ...(await real<typeof import("react-dom")>()), useFormStatus: () => send }));

import { ActionForm, SENT } from "@/components/ActionForm";
import { EMPTY_ATTR, PRINT_BLOCKED, printBlock, STALE_ATTR, UNSAVED_ATTR } from "@/lib/unsaved";
import { REOPEN_NOTE } from "@/lib/rules";
import { Flash } from "@/components/Flash";
import { mount } from "./runHooks";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = (attrs: Record<string, string>) => ({ hasAttribute: (k: string) => k in attrs, getAttribute: (k: string) => attrs[k] ?? null });

describe("보내는 동안과 보낸 뒤의 화면", () => {
  it("저장 폼은 보내는 동안 폼 안을 잠그고, 끝났다는 알림보다 먼저 푼다", () => {
    const s = src("src/components/ActionForm.tsx");
    expect(s).toMatch(/if \(pending\) \{[\s\S]*?f\.inert = true/);
    expect(s).toMatch(/f\.inert = false;[\s\S]*?dispatchEvent\(new CustomEvent<HTMLFormElement>\(SENT/);
  });
  it("팀장 승인이 풀렸다는 말은 다음 입력에 사라지는 안내(data-flash)에 두지 않는다", () => {
    const els = (Flash({ q: { msg: "삭제했습니다." + REOPEN_NOTE } }).props.children as { props: Record<string, unknown> }[]).filter(Boolean);
    expect(els[0].props.text).toBe(REOPEN_NOTE.trim());
    expect(els[1].props).toMatchObject({ "data-flash": "msg", children: "삭제했습니다." });
  });
  it("업체명 조회는 글자가 아니라 요청으로 최신인지 가린다", () => {
    const s = src("src/components/PartnerNames.tsx");
    expect(s).not.toMatch(/asked === q\)/);
    expect(s.match(/ctl === mine/g)).toHaveLength(3);
  });
  it("찍을 것이 없으면 그 까닭으로 인쇄를 막는다", () => {
    expect(printBlock(html({ [EMPTY_ATTR]: "항목이 없습니다" }) as never)).toBe("항목이 없습니다");
    expect(printBlock(html({ [UNSAVED_ATTR]: "" }) as never)).toBe(PRINT_BLOCKED);
    expect(printBlock(html({ [STALE_ATTR]: "", [UNSAVED_ATTR]: "" }) as never)).not.toBe(PRINT_BLOCKED);
    expect(printBlock(html({}) as never)).toBe("");
  });
});

describe("폼 밖에 있는 칸(form 속성으로 이은 칸)", () => {
  class El extends EventTarget { inert = false; dataset: Record<string, string> = {}; isConnected = true; constructor(public name = "") { super(); } focus = () => { (document as { activeElement: unknown }).activeElement = this; }; }
  class Form extends El { elements: El[] = []; inner: El[] = []; contains = (x: unknown) => this.inner.includes(x as El); }
  afterEach(() => { send.pending = false; vi.unstubAllGlobals(); });
  function open() {
    for (const k of ["HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLElement"]) vi.stubGlobal(k, El);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { body: new El("body"), activeElement: null });
    const form = new Form("form"), inside = new El("in"), date = new El("due_date");
    form.inner = [inside];
    form.elements = [inside, date];
    const Busy = mount(ActionForm, {}).all().find((e) => "form" in e.props)!.type as (p: object) => unknown;
    const on = mount(Busy, { form: { current: form } });
    return { form, inside, date, set: (pending: boolean) => { send.pending = pending; on.update({ form: { current: form } }); }, leave: on.unmount };
  }
  it("보내는 동안 함께 잠그고, 끝나면 알리기 전에 풀고 초점을 돌려놓는다. 보낼 자료에서 빠지는 disabled 는 쓰지 않는다", () => {
    const a = open();
    a.date.focus();
    a.set(true);
    expect([a.form.inert, a.date.inert, a.inside.inert]).toEqual([true, true, false]); // 안의 칸은 폼째 잠긴다
    expect("disabled" in a.date).toBe(false);
    Object.assign(document, { activeElement: document.body }); // 잠기면 브라우저가 초점을 뺀다
    const seen: boolean[] = [];
    window.addEventListener(SENT, () => seen.push(a.date.inert));
    a.set(false);
    expect([a.form.inert, a.date.inert]).toEqual([false, false]);
    expect(seen).toEqual([false]);
    expect(document.activeElement).toBe(a.date);
  });
  it("보내는 중에 폼이 화면에서 빠져도 남은 칸은 풀린다. 다른 까닭으로 잠겨 있던 칸은 건드리지 않는다", () => {
    const a = open(), other = new El("other");
    other.inert = true;
    a.form.elements.push(other);
    a.set(true);
    a.leave();
    expect([a.date.inert, other.inert]).toEqual([false, true]);
  });
});
