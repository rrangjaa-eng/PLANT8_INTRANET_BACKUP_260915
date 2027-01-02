/**
 * 리저브 등록 양식이 하는 일 (점검 43~47번). 부품을 실제로 움직여 본다(runHooks).
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

import { UseKind } from "@/components/UseKind";
import { AmountInput } from "@/components/AmountInput";
import { FollowMoney } from "@/components/FollowMoney";
import { ClientFirstPick } from "@/components/ClientFirstPick";
import { ProjectPick } from "@/components/ProjectPick";
import { ConfirmButton } from "@/components/Confirm";
import { OriginSubmit, ProjectSubmit, UseSubmit } from "@/components/ReserveSubmit";
import { clientAsk, clientFirst } from "@/lib/reserveRules";
import { CHANGED_BEHIND, setSureHost } from "@/lib/sure";
import { mount } from "./runHooks";

const page = readFileSync("src/app/(app)/reserve/[id]/page.tsx", "utf8");

it("46번: 「사용」일 때만 프로젝트·예정·확정 칸이 보이고, 환불·조정이면 그 칸을 꺼서 보내지도 않는다", () => {
  const on = mount(UseKind, { start: "사용", money: "금액", children: "프로젝트" });
  const box = () => on.part("fieldset")!.props;
  expect([on.field("kind").props.value, box().hidden, box().disabled]).toEqual(["사용", false, false]);
  for (const k of ["환불", "조정"]) {
    on.type("kind", k);
    expect([k, box().hidden, box().disabled]).toEqual([k, true, true]);
  }
  on.type("kind", "사용");
  expect([box().hidden, box().disabled]).toEqual([false, false]);
  // 셋 다 고를 수 있다(잔액이 없어도 막지 않는다)
  expect(on.all().filter((e) => e.type === "option").map((e) => e.props.children)).toEqual(["사용", "환불", "조정"]);
});
it("46번: 잔액이 없으면 「조정」으로 열려 처음부터 금액과 근거만 보인다", () => {
  expect(mount(UseKind, { start: "조정", money: "금액", children: "프로젝트" }).part("fieldset")!.props.hidden).toBe(true);
});
it("46번: 칸 이름에 「(사용만)」을 쓰지 않고, 프로젝트와 예정·확정 칸이 그 안에 있다", () => {
  expect(page).not.toContain("사용만");
  const inside = page.slice(page.indexOf("<UseKind"), page.indexOf("</UseKind>"));
  for (const n of ['name="use_amount"', 'name="state"', 'name="pro_num"']) expect(inside).toContain(n);
  expect(inside).not.toContain('name="basis"');
});

/** 계산서 금액 칸이 든 양식 흉내 */
function billForm(total: string) {
  const box = { name: "total", value: total };
  const form = Object.assign(new EventTarget(), { elements: { namedItem: (n: string) => (n === "total" ? box : null) } });
  return { type: (v: string) => { box.value = v; form.dispatchEvent(Object.defineProperty(new Event("input"), "target", { value: box })); }, dom: { closest: () => form } };
}
it("45번: 배정액은 손대지 않은 동안 계산서 금액을 따라가고, 고친 뒤에는 그대로 둔다", () => {
  vi.stubGlobal("window", new EventTarget());
  const f = billForm("");
  const on = mount(FollowMoney, { name: "amount", label: "배정액", of: "total", start: "" }, f.dom);
  const now = () => on.part(AmountInput)!.props.value;
  const write = (v: string) => on.part(AmountInput)!.props.onValue(v);
  expect(now()).toBe("");
  f.type("10000000"); // 칸이 쉼표를 넣기 전의 글자로 온다
  expect(now()).toBe("10,000,000");
  f.type("12,000,000");
  expect(now()).toBe("12,000,000");
  write("7,000,000");
  f.type("15,000,000");
  expect(now()).toBe("7,000,000");
  // 다시 같은 금액이면 따라간다(거절된 저장이 두 칸을 되채운 것도 이 모습이다)
  write("15,000,000");
  f.type("16,000,000");
  expect(now()).toBe("16,000,000");
  // 지운 칸을 도로 채우지 않는다
  write("");
  f.type("17,000,000");
  expect(now()).toBe("");
});
it("45번: 이관할 금액이 있으면 처음부터 그 금액이다", () => {
  vi.stubGlobal("window", new EventTarget());
  expect(mount(FollowMoney, { name: "amount", label: "배정액", of: "total", start: 15000 }, billForm("15,000").dom).part(AmountInput)!.props.value).toBe("15,000");
});

it("47번: 리저브 표는 모두 휴대폰에서 카드가 되고, PO가 제목이며 잔액과 상태가 첫 줄에 있다", () => {
  const at = "src/app/(app)/reserve";
  const files = ["page.tsx", "[id]/page.tsx", "bill/[id]/page.tsx", "new/page.tsx"].map((f) => [f, readFileSync(`${at}/${f}`, "utf8")] as const);
  for (const [f, s] of files) {
    expect(s, f).not.toContain('className="tbl-wrap"');
    // 카드에서는 머리글이 없어 칸마다 이름(data-l)이나 자리(m-…)가 있어야 한다. 「없습니다」 줄은 온 폭을 쓴다
    for (const tbl of s.match(/<tbody>[\s\S]*?<\/tbody>/g)!) for (const [td] of tbl.matchAll(/<td(?=[\s>])[^>]*>/g)) expect(td, f).toMatch(/data-l="|className="[^"]*\bm-(title|no|money|acts|full)\b/);
  }
  for (const f of ["page.tsx", "bill/[id]/page.tsx"]) {
    const s = files.find(([n]) => n === f)![1];
    expect(s, f).toMatch(/<td className="l m-title"><Link href=\{`\/reserve\/\$\{r\.id\}`\}>\{r\.po_no/);
    expect(s, f).toMatch(/<td className="n m-money" data-l="잔액"><b className="amt">\{won\(r\.left\)\}<\/b><\/td>/);
    expect(s, f).toMatch(/<td className="m-no"><ReserveState/);
  }
});

describe("44번: 다른 클라이언트의 프로젝트", () => {
  const A = { code: "EXE", name: "예시전자" }, B = { code: "SMP", name: "샘플제약" };
  const p = (value: string, client: typeof A) => ({ value, label: value, client });
  it("아이디가 서로 다를 때만 「A → B」로 묻는다. 모르는 클라이언트는 묻지 않는다", () => {
    expect(clientAsk(A, B)).toBe("클라이언트가 다릅니다: 예시전자 → 샘플제약");
    expect([clientAsk(A, { code: " exe ", name: "예시전자(주)" }), clientAsk(A, { code: "", name: "샘플제약" }), clientAsk(undefined, B)]).toEqual(["", "", ""]);
    expect(clientAsk(A, { code: "EX2", name: "예시전자" })).toBe("클라이언트가 다릅니다: 예시전자(EXE) → 예시전자(EX2)");
  });
  it("같은 클라이언트의 프로젝트가 맨 위에 오고 나머지 차례는 그대로다", () => {
    const list = [p("5", B), p("4", A), p("3", B), p("2", A)];
    expect(clientFirst(list, "exe").map((x) => x.value)).toEqual(["4", "2", "5", "3"]);
    expect(clientFirst(list, "").map((x) => x.value)).toEqual(["5", "4", "3", "2"]);
  });
  it("계산서 등록: 고른 클라이언트의 프로젝트가 맨 위로 오고, 프로젝트를 고른 뒤에는 차례가 바뀌지 않는다", () => {
    const v: Record<string, { value: string }> = { client_num: { value: "" }, from_pro_num: { value: "" } };
    const form = Object.assign(new EventTarget(), { elements: { namedItem: (n: string) => v[n] } });
    vi.stubGlobal("window", new EventTarget());
    const on = mount(ClientFirstPick, { name: "from_pro_num", options: [p("3", A), p("2", B), p("1", A)], empty: "없음", clients: { "10": A, "20": B }, start: "" }, { closest: () => form });
    const order = () => on.part(ProjectPick)!.props.options.map((o: { value: string }) => o.value);
    const pick = (n: string, x: string) => { v[n].value = x; form.dispatchEvent(new Event("input")); };
    expect(order()).toEqual(["3", "2", "1"]);
    pick("client_num", "20");
    expect(order()).toEqual(["2", "3", "1"]);
    pick("from_pro_num", "2");
    pick("client_num", "10");
    expect(order()).toEqual(["2", "3", "1"]);
  });
  /** 저장 단추를 누른다. 확인 창(lib/sure)에 뜬 글(안 떴으면 null)과 저장이 나갔는지 */
  const press = async (part: { props: Record<string, any> }, form: any, yes = true, behind?: () => void) => {
    let stopped = false, sent = false;
    const said: string[] = [];
    setSureHost((ask, done) => { said.push(ask.text ?? ""); if (said.length === 1) behind?.(); done(yes); });
    const b = { form: { ...form, requestSubmit: () => { sent = true; } }, isConnected: true };
    mount(ConfirmButton, part.props as never).part("button")!.props.onClick({ currentTarget: b, preventDefault: () => { stopped = true; } });
    await new Promise((r) => setTimeout(r));
    setSureHost(null);
    return { said: said[0] ?? null, sent: sent || !stopped, then: said[1] };
  };
  class Box { type = "select-one"; off = false; constructor(public value: string, public defaultValue = "") {} matches() { return this.off; } }
  const formOf = (o: Record<string, Box>) => ({ boxes: o, reportValidity: () => true, elements: { namedItem: (n: string) => o[n] ?? null } });
  const parties = { "1": A, "2": B };
  beforeEach(() => { vi.stubGlobal("HTMLInputElement", Box); vi.stubGlobal("HTMLSelectElement", class {});
    vi.stubGlobal("FormData", class { constructor(private f: { boxes: Record<string, Box> }) {} *[Symbol.iterator]() { for (const [k, v] of Object.entries(this.f.boxes)) yield [k, v.value]; } });
  });

  it("사용 등록: 리저브의 클라이언트와 다른 프로젝트면 한 번 묻고, 취소하면 저장하지 않는다. 환불·조정이나 같은 클라이언트면 묻지 않는다", async () => {
    const b = UseSubmit({ client: A, parties, children: "등록" }) as never;
    expect(await press(b, formOf({ pro_num: new Box("2") }))).toMatchObject({ said: "클라이언트가 다릅니다: 예시전자 → 샘플제약\n등록하시겠습니까?", sent: true });
    expect((await press(b, formOf({ pro_num: new Box("2") }), false)).sent).toBe(false);
    expect(await press(b, formOf({ pro_num: new Box("1") }))).toMatchObject({ said: null, sent: true });
    const off = new Box("2"); off.off = true;
    expect(await press(b, formOf({ pro_num: off }))).toMatchObject({ said: null, sent: true });
  });
  it("119번: 확인 창이 떠 있는 사이 뒤 화면의 값이 바뀌었으면 「예」라고 해도 보내지 않고 알린다", async () => {
    const b = UseSubmit({ client: A, parties, children: "등록" }) as never, pro = new Box("2");
    expect(await press(b, formOf({ pro_num: pro }), true, () => { pro.value = "1"; })).toMatchObject({ sent: false, then: CHANGED_BEHIND });
  });
  it("43번: 전환 뒤 대표가 완료 승인한 프로젝트면 매출 연도·합계 전→후·삭제할 수 없음을 보이고, 승낙한 프로젝트 번호를 함께 보낸다", async () => {
    const done = { "1": { head: "[26002] 행사 · 매출 연도 2026년", billed: 59_000_000 } };
    const b = UseSubmit({ client: A, parties, done, children: "등록" }) as never;
    const f = (pro: string) => ({ pro_num: new Box(pro), use_amount: new Box("2,000,000"), done_ok: new Box("9") });
    const yes = f("1");
    expect((await press(b, formOf(yes))).said).toBe("[26002] 행사 · 매출 연도 2026년\n계산서 합계 59,000,000원 → 61,000,000원 (+2,000,000원)\n대표가 완료 승인한 프로젝트라 바로 확정되고, 등록하면 삭제할 수 없습니다.\n등록하시겠습니까?");
    expect(yes.done_ok.value).toBe("1");
    const no = f("1");
    expect([(await press(b, formOf(no), false)).sent, no.done_ok.value]).toEqual([false, "1"]);
    // 승인 전 프로젝트는 묻지 않고, 앞서 승낙한 번호도 남지 않는다
    const plain = f("");
    expect([(await press(b, formOf(plain))).said, plain.done_ok.value]).toEqual([null, ""]);
    // 클라이언트까지 다르면 한 창에서 묻는다
    const both = UseSubmit({ client: B, parties, done, children: "등록" }) as never;
    expect((await press(both, formOf(f("1")))).said).toMatch(/^클라이언트가 다릅니다: 샘플제약 → 예시전자\n\[26002\]/);
  });
  it("발생 프로젝트·이관 원본: 프로젝트 → 고른 클라이언트로 묻는다. 이미 저장된 그대로면 묻지 않는다", async () => {
    const b = OriginSubmit({ pros: ["moved_from", "from_pro_num"], clients: { "10": A, "20": B }, parties, ask: "저장하시겠습니까?", children: "저장" }) as never;
    const said = async (client: Box, moved: Box, from = new Box("")) => (await press(b, formOf({ client_num: client, moved_from: moved, from_pro_num: from }))).said;
    expect(await said(new Box("20", "10"), new Box("1", "1"))).toBe("클라이언트가 다릅니다: 예시전자 → 샘플제약\n저장하시겠습니까?");
    expect(await said(new Box("20", "20"), new Box("1", "1"))).toBeNull();
    expect(await said(new Box("20", "20"), new Box("1", ""))).toContain("예시전자 → 샘플제약");
    // 두 칸이 같은 까닭이면 한 번만 적는다
    expect((await said(new Box("20"), new Box("1"), new Box("1")))!.split("\n")).toHaveLength(2);
    const fixed = OriginSubmit({ pros: ["from_pro_num"], client: B, parties, ask: "등록하시겠습니까?", children: "등록" }) as never;
    expect((await press(fixed, formOf({ from_pro_num: new Box("1") }))).said).toContain("예시전자 → 샘플제약");
  });
  it("계산서의 클라이언트를 바꾸면 이미 이어진 프로젝트와도 견준다. 안 바꿨으면 묻지 않는다", async () => {
    const b = OriginSubmit({ pros: ["moved_from"], linked: ["1", "2"], clients: { "10": A, "20": B }, parties, ask: "저장하시겠습니까?", children: "저장" }) as never;
    const said = async (client: Box) => (await press(b, formOf({ client_num: client, moved_from: new Box("") }))).said;
    expect(await said(new Box("20", "10"))).toBe("클라이언트가 다릅니다: 예시전자 → 샘플제약\n저장하시겠습니까?");
    expect(await said(new Box("20", "20"))).toBeNull();
  });
  it("프로젝트의 클라이언트를 바꾸면 이어진 리저브 계산서와 견준다. 그대로이거나 같은 클라이언트면 묻지 않는다", async () => {
    const b = (bills: typeof A[]) => ProjectSubmit({ now: A.code, bills, children: "저장" }) as never;
    const said = async (bills: typeof A[], to: string) => (await press(b(bills), formOf({ client: Object.assign(new Box(to), { selectedOptions: [{ textContent: { [A.code]: A.name, [B.code]: B.name, NEW: "새로 등록한 곳" }[to] }] }) }))).said;
    expect(await said([A], B.code)).toBe("리저브 계산서와 클라이언트가 다릅니다: 예시전자 → 샘플제약\n저장하시겠습니까?");
    expect(await said([A], "NEW")).toContain("예시전자 → 새로 등록한 곳");
    expect([await said([A], A.code), await said([B], A.code), await said([B], B.code)]).toEqual([null, null, null]);
  });
  it("발행일을 바꿔 확정된 매출이 다른 해로 옮겨지면 무엇이 옮겨지는지 묻고, 본 글을 함께 보낸다", async () => {
    const uses = [{ name: "[26002] 행사", event: 2026, amount: 3_000_000 }, { name: "[27001] 행사", event: 2027, amount: 1_000 }];
    const b = OriginSubmit({ pros: [], clients: {}, parties, year: { from: "2026-12-20", uses }, ask: "저장하시겠습니까?", children: "저장" }) as never;
    const go = async (date: string) => { const f = { issue_date: new Box(date), year_ok: new Box("옛것") }; return [(await press(b, formOf(f))).said, f.year_ok.value]; };
    const line = "[26002] 행사 3,000,000원 · 매출 연도 2026년 → 발행일 기준 2027년, 행사일 기준 2026년";
    expect(await go("2027-01-05")).toEqual([`${line}\n저장하시겠습니까?`, line]);
    expect(await go("2026-12-21")).toEqual([null, ""]);
    const two = OriginSubmit({ pros: [], clients: {}, parties, year: { from: "2026-12-20", uses: [uses[0], uses[0]] }, ask: "저장하시겠습니까?", children: "저장" }) as never;
    expect((await press(two, formOf({ issue_date: new Box("2027-01-05"), year_ok: new Box("") }))).said, "같은 금액의 두 건은 두 줄이다").toBe(`${line}\n${line}\n저장하시겠습니까?`);
  });
  it("세 화면의 저장 단추가 모두 이 확인을 거친다", async () => {
    const src = (f: string) => readFileSync(`src/app/(app)/reserve/${f}`, "utf8");
    expect([src("[id]/page.tsx").match(/<(Use|Origin)Submit /g)?.length, src("bill/[id]/page.tsx").match(/<OriginSubmit /g)?.length, src("new/page.tsx").match(/<OriginSubmit /g)?.length]).toEqual([2, 2, 1]);
  });
});
