/**
 * 「이미 등록된 리저브 계산서」 목록과 체크 칸을 실제로 움직여 본다(runHooks): 클라이언트가 정해지는 모든 길에서 목록이 나오고, 목록이 바뀌면 앞의 체크가 풀린다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("@/app/(app)/clients/actions", () => ({ registerClient: async () => ({ ok: true, msg: "등록했습니다.", pick: { code: "ef", name: "다" } }) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "", useSearchParams: () => new URLSearchParams() }));

import { CLIENT_SET } from "@/components/ActionForm";
import { InvoiceRows } from "@/components/InvoiceRows";
import { groupsOf, keptOf } from "@/components/keepGroup";
import { ClientFields } from "@/components/ProjectPairs";
import { AskDialog } from "@/components/AskDialog";
import { ClashNote } from "@/components/ClashNote";
import { SameBillBox, SameBillCheck } from "@/components/SameBills";
import { sameMark, type SameBill } from "@/lib/reserveRules";
import { mount } from "./runHooks";

const bill = (id: number, x: Partial<SameBill> = {}): SameBill => ({ id, client_num: 1, client_code: "ab", client: "가", date: "2026-12-01", total: 100, reserves: [{ po: "", amount: 100 }], pros: [], from: "직접 등록", ...x });
/** 폼 흉내: 클라이언트 칸 하나 */
class Form extends EventTarget {
  client = new Field(this, "");
  elements = { namedItem: (n: string) => (n === "client" ? this.client : null) };
}
class Field {
  constructor(public form: Form, public value: string) {}
  closest() { return this.form; }
  focus() {}
}
beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("HTMLInputElement", Field);
  vi.stubGlobal("HTMLSelectElement", Field);
});

describe("리저브로 전환: 관련된 계산서 목록", () => {
  const rows = [{ money: "5,000", date: "2026-12-01" }];
  const open = (list: SameBill[]) => {
    const form = new Form();
    const on = mount(InvoiceRows, { rows, cut: { pro: 9, list } }, form.client);
    on.all().find((e) => e.type === "button" && e.props.children === "리저브로 전환")!.props.onClick();
    on.field("invoice_cut").props.onValue("1,000");
    const pick = (code: string) => { form.client.value = code; form.dispatchEvent(new Event(CLIENT_SET)); };
    const box = () => on.part(SameBillBox)?.props as { hits: SameBill[] } | undefined;
    const check = () => on.all().find((e) => e.props.type === "checkbox")!.props;
    return { on, form, pick, box, check, ok: () => on.field("invoice_ok").props.value };
  };
  it("클라이언트가 정해지면 목록과 필수 체크가 나오고, 체크한 값은 본 계산서의 것이다", () => {
    const a = open([bill(1), bill(2, { client_code: "cd" })]);
    expect(a.box()).toBeUndefined();
    a.pick("ab");
    expect(a.box()!.hits.map((b) => b.id)).toEqual([1]);
    expect([a.check().required, a.check().checked, a.ok()]).toEqual([true, false, ""]);
    a.check().onChange({ target: { checked: true } });
    expect([a.check().checked, a.ok()]).toEqual([true, sameMark([bill(1)])]);
    a.check().onChange({ target: { checked: false } });
    expect(a.ok()).toBe("");
  });
  it("체크한 뒤 클라이언트를 바꾸거나 계산서가 새로 등록되면 체크가 풀린다", () => {
    const a = open([bill(1), bill(2, { client_code: "cd" })]);
    a.pick("ab");
    a.check().onChange({ target: { checked: true } });
    a.pick("cd");
    expect([a.box()!.hits.map((b) => b.id), a.check().checked]).toEqual([[2], false]);
    a.pick("ab");
    expect(a.check().checked).toBe(true); // 이미 확인한 목록 그대로다
    a.on.update({ rows, cut: { pro: 9, list: [bill(1), bill(3)] } });
    expect([a.box()!.hits.length, a.check().checked]).toEqual([2, false]);
  });
});
describe("프로젝트의 클라이언트 칸은 값이 정해질 때마다 알린다", () => {
  const open = (client: string) => {
    const form = new Form();
    let said = 0;
    form.addEventListener(CLIENT_SET, () => said++);
    const on = mount(ClientFields, { client, name: "", clients: [{ code: "ab", name: "가" }, { code: "cd", name: "나" }] }, form.client);
    return { on, form, said: () => said };
  };
  it("직접 고를 때와, 저장이 거절되어 다시 채울 때", () => {
    const a = open("ab");
    const first = a.said();
    a.on.type("client", "cd");
    expect(a.said()).toBe(first + 1);
    const g = groupsOf(a.form as never)[0], kept = keptOf(g.it)!;
    const b = open("ab"), was = b.said();
    expect(groupsOf(b.form as never)[0].g.put(kept.orig, kept.mine, kept.open)).toBe(true);
    expect([b.on.field("client").props.value, b.said()]).toEqual(["cd", was + 1]);
    // 그사이 남이 다른 클라이언트로 바꿨을 때 「그 값으로」
    const c = open("");
    groupsOf(c.form as never)[0].g.put(kept.orig, kept.mine, kept.open);
    const at = c.said();
    c.on.part(ClashNote)!.props.onTake();
    expect([c.on.field("client").props.value, c.said()]).toEqual(["", at + 1]);
  });
  it("「새로 등록」한 클라이언트가 골라질 때", async () => {
    const a = open("ab"), first = a.said();
    a.on.all().find((e) => e.type === "button" && e.props.children === "새로 등록")!.props.onClick();
    a.on.part(AskDialog)!.props.actions.props.onClick();
    await vi.waitFor(() => expect(a.on.field("client").props.value).toBe("ef"));
    expect(a.said()).toBe(first + 1);
  });
});
it("「계산서 등록」·「계산서 수정」의 체크 칸: 이름은 same_ok 값 그대로 서버가 읽고, 체크해야 저장된다", async () => {
  const { SAME_OK, SAME_LABEL } = await import("@/lib/reserveRules");
  const html = renderToStaticMarkup(createElement(SameBillCheck, { hits: [bill(1), bill(2)] }));
  const box = /<input[^>]*type="checkbox"[^>]*>/.exec(html)![0];
  expect(box).toContain(`name="${SAME_OK}"`);
  expect(box).toContain("required");
  expect(box).not.toContain("checked");
  expect(box.replace(/&quot;/g, '"')).toContain(`value="${sameMark([bill(1), bill(2)])}"`);
  expect(html).toContain(SAME_LABEL.bill);
  // 목록이 바뀌면 새 칸이 되어 체크가 풀린다
  const key = (hits: SameBill[]) => (SameBillCheck({ hits }).props as { children: { key: string } }).children.key;
  expect(key([bill(1)])).not.toBe(key([bill(1), bill(2)]));
});
