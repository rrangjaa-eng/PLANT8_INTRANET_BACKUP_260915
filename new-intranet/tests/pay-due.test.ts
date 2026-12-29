/** 지급예정일을 두 사람이 함께 다룰 때(lib/payDue) */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => {
  const react = await real<typeof import("react")>();
  const { hooks, mounting } = await import("./runHooks");
  // renderToStaticMarkup 으로 그리는 시험에서는 진짜 훅을 쓴다
  return { ...react, ...Object.fromEntries(Object.entries(hooks).map(([k, f]) => [k, (...a: never[]) => ((mounting() ? f : react[k as "useState"]) as (...a: never[]) => unknown)(...a)])) };
});

import { ClashNote } from "@/components/ClashNote";
import { DateInput } from "@/components/DateInput";
import { FORM_SAVED, groupsOf, keptOf } from "@/components/keepGroup";
import { leftNow } from "@/components/leftOver";
import { PayDueField } from "@/components/PayDueField";
import { decideDue, dueLateText } from "@/lib/payDue";
import { mount } from "./runHooks";

describe("지급예정일 저장·승인", () => {
  const A = "2026-12-10", B = "2026-12-20", C = "2026-12-24";
  it("그사이 바뀌지 않았으면 보낸 날짜(지우기 포함)", () => {
    expect(decideDue(A, { iso: B, seen: A, shown: A })).toEqual({ iso: B, kept: false });
    expect(decideDue(A, { iso: "", seen: A, shown: A })).toEqual({ iso: "", kept: false });
    expect(decideDue("", { iso: A, seen: "", shown: A })).toEqual({ iso: A, kept: false }); // 희망일을 미리 넣은 것 그대로 저장
  });
  it("다른 사람이 바꿨고 나는 칸을 안 고쳤으면 새 날짜를 둔다(예전엔 승인만 눌러도 옛 날짜로 되돌렸다)", () => {
    expect(decideDue(B, { iso: A, seen: A, shown: A })).toEqual({ iso: B, kept: true });
    expect(decideDue(B, { iso: A, seen: "", shown: A })).toEqual({ iso: B, kept: true });
    expect(decideDue("", { iso: A, seen: A, shown: A })).toEqual({ iso: "", kept: true });
  });
  it("둘이 다르게 고쳤으면 저장하지 않고 두 날짜를 알린다. 같은 날짜면 그대로 저장", () => {
    expect(() => decideDue(B, { iso: C, seen: A, shown: A })).toThrow(/2026\.12\.20.*2026\.12\.24/);
    expect(decideDue(B, { iso: B, seen: A, shown: A })).toEqual({ iso: B, kept: false });
  });
  it("먼저 끝난 결재: 내가 고친 날짜가 저장되지 않았을 때만 두 날짜를 알린다", () => {
    expect(dueLateText(B, { iso: C, seen: "", shown: A })).toMatch(/2026\.12\.24.*저장하지 않았습니다.*2026\.12\.20/);
    expect(dueLateText(B, { iso: "", seen: A, shown: A })).toMatch(/미입력.*2026\.12\.20/);
    expect(dueLateText("", { iso: C, seen: A, shown: A })).toMatch(/2026\.12\.24.*미입력/);
    expect(dueLateText(B, { iso: A, seen: "", shown: A })).toBe(""); // 고치지 않음
    expect(dueLateText(B, { iso: B, seen: "", shown: A })).toBe(""); // 저장된 날짜와 같음
  });
  it("칸에 처음 넣는 날짜는 한 곳(rules.duePrefill, 규칙 시험은 payment-review)이 정하고, 「저장 전」도 칸이 붙인다. 화면이 따로 정하지 않는다", () => {
    const src = (f: string) => fs.readFileSync(f, "utf8");
    for (const f of ["src/components/PayCells.tsx", "src/components/PaymentButtons.tsx", "src/app/(app)/payments/request/page.tsx"]) {
      expect(src(f), f).toMatch(/<PayDueField [^>]*wish=\{duePrefill\(/);
      expect(src(f), f).not.toMatch(/>저장 전</);
    }
  });
  it("저장된 날짜와 미리 넣은 날짜를 제 폼에 하나씩 함께 보낸다", () => {
    const html = renderToStaticMarkup(createElement(PayDueField, { seen: "3/", saved: "", wish: A, form: "due-7" }));
    for (const [name, value] of [["_due_seen", "3/"], ["_due_shown", A]]) {
      const sent = html.match(/<input type="hidden"[^>]*>/g)!.filter((x) => x.includes(`name="${name}"`));
      expect(sent, name).toHaveLength(1);
      expect(sent[0]).toContain('form="due-7"');
      expect(sent[0]).toContain(`value="${value}"`); // _due_seen 은 미리 넣은 희망일이 아니라 저장된 값
    }
    expect(html).toContain("저장 전");
  });
  it("지급예정일 칸은 PayDueField 로만 그린다", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const at = walk("src").filter((f) => f.endsWith(".tsx") && fs.readFileSync(f, "utf8").includes('name="due_date"'));
    expect(at.map((f) => path.basename(f))).toEqual(["PayDueField.tsx"]);
  });
});

describe("요청이 거둬졌다가 다시 올라왔을 때 적던 지급예정일", () => {
  class Field { constructor(public form: unknown) {} }
  afterEach(() => void vi.unstubAllGlobals());
  const open = (seen: string, saved = "", wish = "") => {
    vi.stubGlobal("HTMLInputElement", Field);
    vi.stubGlobal("window", new EventTarget());
    const form = {} as HTMLFormElement;
    const p = { seen, saved, wish, approve: true, label: "P.NO 7 지급예정일" };
    const on = mount(PayDueField, p, new Field(form));
    const date = () => on.part(DateInput)!.props;
    const other = {} as HTMLFormElement;
    const send = (f = form) => window.dispatchEvent(Object.defineProperty(new Event("submit"), "target", { value: f }));
    const done = (f = form) => window.dispatchEvent(new CustomEvent(FORM_SAVED, { detail: f }));
    return { ...on, p, other, send, done, group: () => groupsOf(form)[0], now: () => date().value, write: (v: string) => date().onChange({ target: { value: v } }) };
  };
  it("적던 날짜를 새 요청에 붙이지 않고 글로 남긴다. 칸은 새 요청의 날짜로 시작한다", () => {
    const a = open("3/");
    a.write("2026-12-20");
    a.update({ ...a.p, seen: "5/", wish: "2027-01-05" });
    expect(a.now()).toBe("2027-01-05");
    expect(leftNow().map((x) => x.text)).toContain("P.NO 7 지급예정일: 2026.12.20");
  });
  it("보관했던 날짜도 다른 차례의 요청에는 넣지 않는다. 같은 차례면 넣는다", () => {
    const a = open("3/");
    a.write("2026-12-20");
    const k = keptOf(a.group().it)!;
    const other = open("5/");
    expect(other.group().g.put(k.orig, k.mine, k.open)).toBeNull();
    expect(other.now()).toBe("");
    const same = open("3/");
    expect(same.group().g.put(k.orig, k.mine, k.open)).toBe(true);
    expect(same.now()).toBe("2026-12-20");
  });
  it("같은 요청에서 다른 사람이 날짜를 바꾼 것은 예전처럼 두 날짜를 보이고 고르게 한다", () => {
    const a = open("3/");
    a.write("2026-12-20");
    a.update({ ...a.p, seen: "3/2026-12-24", saved: "2026-12-24" });
    expect(a.now()).toBe("2026-12-20");
    const note = a.part(ClashNote)!.props;
    expect(note.other).toBe("2026.12.24");
    note.onTake();
    expect(a.now()).toBe("2026-12-24");
  });
  it("지운 날짜가 저장되면 들고 있지 않는다: 그 뒤 다른 사람이 적은 날짜와 겹쳤다고 하지 않는다", () => {
    const a = open("3/2026-12-10", "2026-12-10", "2026-12-08");
    a.write("");
    a.send();
    a.update({ ...a.p, seen: "3/", saved: "" });
    a.done();
    expect(keptOf(a.group().it)).toBeNull();
    a.update({ ...a.p, seen: "3/2026-12-24", saved: "2026-12-24" });
    expect(a.now()).toBe("2026-12-24");
    expect(a.part(ClashNote)).toBeUndefined();
  });
  it("다른 줄을 저장해도 이 줄에서 적던 날짜는 그대로 들고 있다", () => {
    const a = open("3/2026-12-10", "2026-12-10");
    a.write("2026-12-20");
    a.send(a.other);
    a.done(a.other);
    expect(a.now()).toBe("2026-12-20");
    expect(keptOf(a.group().it)?.mine).toBe("2026-12-20");
    // 그 저장으로 화면이 새로 그려지며 다른 사람 날짜가 함께 왔다
    a.send(a.other);
    a.update({ ...a.p, seen: "3/2026-12-24", saved: "2026-12-24" });
    const orig = keptOf(a.group().it)!.orig;
    a.done(a.other);
    expect(keptOf(a.group().it)).toMatchObject({ orig, mine: "2026-12-20" });
    expect(a.part(ClashNote)!.props.other).toBe("2026.12.24");
  });
});
