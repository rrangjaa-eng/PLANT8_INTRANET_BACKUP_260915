import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => ({ pending: false }));
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks, useId: () => "id" }));
vi.mock("react-dom", async (real) => ({ ...(await real<typeof import("react-dom")>()), useFormStatus: () => send }));

import { ActionForm, SENT } from "@/components/ActionForm";
import { EMPTY_ATTR, PRINT_BLOCKED, printBlock, STALE_ATTR, UNSAVED_ATTR } from "@/lib/unsaved";
import { REOPEN_NOTE } from "@/lib/rules";
import { ClashNote } from "@/components/ClashNote";
import { isEl } from "@/components/formDom";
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
    expect(els[1].props).toMatchObject({ text: "삭제했습니다.", failed: false });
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

describe("승인요청 차례가 바뀐 결재 폼", () => {
  it("폼이 새로 서서 부품이 쥔 반려 사유도 남지 않는다. 같은 차례면 그대로 둔다", () => {
    const key = (p: object) => mount(ActionForm, p).all()[0].key;
    expect(key({ round: 3 })).not.toBe(key({ round: 5 }));
    expect(key({ round: 3 })).toBe(key({ round: 3 }));
    expect(key({ ver: "v" })).toBe("v");
  });
});

describe("묶음의 「그 값으로」", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("누르면 묶음 표시(box) 바로 뒤의 첫 칸으로 초점을 옮기고, 그 칸이 안내를 가리킨다", () => {
    class In { type = "text"; attr: Record<string, string> = {}; focus = vi.fn(); form: { elements: In[] } | null = null;
      hasAttribute = (k: string) => k in this.attr; getAttribute = (k: string) => this.attr[k] ?? null; setAttribute = (k: string, v: string) => void (this.attr[k] = v); removeAttribute = (k: string) => void delete this.attr[k]; }
    class Other {}
    vi.stubGlobal("HTMLInputElement", In);
    vi.stubGlobal("HTMLSelectElement", Other);
    vi.stubGlobal("HTMLTextAreaElement", Other);
    const [before, box, bank, account] = [new In(), new In(), new In(), new In()];
    box.type = "hidden";
    const form = { elements: [before, box, bank, account] };
    for (const el of form.elements) el.form = form;
    const onTake = vi.fn();
    const on = mount(ClashNote, { label: "입금 계좌", other: "가", onTake, box: { current: box as never } });
    expect(Object.keys(bank.attr)).toContain("aria-describedby");
    on.all().find((e) => e.type === "button")!.props.onClick();
    expect([bank.focus.mock.calls.length, account.focus.mock.calls.length, before.focus.mock.calls.length, onTake.mock.calls.length]).toEqual([1, 0, 0, 1]);
  });
});

describe("폼 밖에 있는 칸(form 속성으로 이은 칸)", () => {
  /** 칸이 아닌 요소(단추·폼). 진짜 화면처럼 칸(El)만 HTMLInputElement 다: 같은 것으로 두면 단추를 칸으로 세어, 단추를 빠뜨려도 시험이 통과했다 */
  class Any extends EventTarget { inert = false; dataset: Record<string, string> = {}; isConnected = true; constructor(public name = "") { super(); } focus = () => { (document as { activeElement: unknown }).activeElement = this; }; }
  class El extends Any {}
  class Form extends Any { elements: Any[] = []; inner: El[] = []; contains = (x: unknown) => this.inner.includes(x as El); }
  class Button extends Any { type = "button"; }
  afterEach(() => { send.pending = false; vi.unstubAllGlobals(); });
  function open() {
    for (const k of ["HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement"]) vi.stubGlobal(k, El);
    vi.stubGlobal("HTMLElement", Any);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { body: new El("body"), activeElement: null });
    const form = new Form("form"), inside = new El("in"), date = new El("due_date");
    form.inner = [inside];
    form.elements = [inside, date];
    const Busy = mount(ActionForm, {}).all().find((e) => "form" in e.props)!.type as (p: object) => unknown;
    // 폼을 다시 그리면(look) 그때의 바른 상태(real)를 읽는다. set 의 둘째 값은 부품만 다시 그려질 때 React 가 하는 말이다
    const ref = { current: form };
    let turn = 0, real = false, asked = false;
    const props = () => ({ form: ref, turn, look: () => { asked = true; } });
    const on = mount(Busy, props());
    const set = (pending: boolean, said = pending) => {
      real = pending;
      send.pending = said;
      on.update(props());
      while (asked) { asked = false; turn++; send.pending = real; on.update(props()); }
    };
    const trash = Object.assign(new El("trash"), { textContent: "삭제" });
    return { form, inside, date, trash, set, leave: on.unmount };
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
  it("보내는 중에 폼 안의 부품만 다시 그려져 React 가 끝났다고 잘못 알려도 풀지 않는다(겹친 칸이 있는 폼). 정말 끝나면 한 번만 알리고, 다음 전송도 잠근다", () => {
    const a = open(), sent = vi.fn();
    window.addEventListener(SENT, sent);
    for (let n = 1; n <= 2; n++) {
      a.set(true);
      a.set(true, false);
      a.set(true, false);
      expect([a.form.inert, a.date.inert, a.form.dataset.busy, sent.mock.calls.length]).toEqual([true, true, "1", n - 1]);
      a.set(false);
      expect([a.form.inert, a.date.inert, a.form.dataset.busy, sent.mock.calls.length]).toEqual([false, false, undefined, n]);
    }
  });
  it("폼 밖 칸의 값을 바꾸는 단추(「그 값으로」)도 함께 잠그고 푼다", () => {
    const a = open(), take = new Button(), gone = Object.assign(new Button(), { type: "submit" });
    expect(isEl(take)).toBe(false);
    a.form.elements.push(take, gone);
    a.set(true);
    expect([take.inert, gone.inert]).toEqual([true, false]);
    a.set(false);
    expect(take.inert).toBe(false);
    // 단추를 칸과 같은 폼에 잇는 곳은 둘이다
    expect(src("src/components/FormKeeper.tsx")).toMatch(/btn\.setAttribute\("form", el\.getAttribute\("form"\)!\)/);
    expect(src("src/components/ClashNote.tsx")).toMatch(/btn\.current\?\.setAttribute\("form", form\)/);
  });
  it("보내는 중에 폼이 화면에서 빠져도 남은 칸은 풀린다. 다른 까닭으로 잠겨 있던 칸은 건드리지 않는다", () => {
    const a = open(), other = new El("other");
    other.inert = true;
    a.form.elements.push(other);
    a.form.dispatchEvent(Object.assign(new Event("submit"), { submitter: a.trash }));
    a.set(true);
    expect(a.trash.dataset.wait).toBe("처리 중");
    a.leave();
    expect([a.date.inert, other.inert]).toEqual([false, true]);
    expect(a.trash.dataset).not.toHaveProperty("wait"); // 폼 밖 휴지통에 「처리 중」이 남아 멈춘 것처럼 보이던 것
  });
});
