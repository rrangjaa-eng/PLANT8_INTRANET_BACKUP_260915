/**
 * 리저브 등록 양식이 하는 일 (점검 43~47번). 부품을 실제로 움직여 본다(runHooks).
 */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

import { UseKind } from "@/components/UseKind";
import { AmountInput } from "@/components/AmountInput";
import { FollowMoney } from "@/components/FollowMoney";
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
  const box = { value: total };
  const form = Object.assign(new EventTarget(), { elements: { namedItem: (n: string) => (n === "total" ? box : null) } });
  return { type: (v: string) => { box.value = v; form.dispatchEvent(new Event("input")); }, dom: { closest: () => form } };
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
    expect(s, f).toMatch(/<td className="m-title"><Link href=\{`\/reserve\/\$\{r\.id\}`\}>\{r\.po_no/);
    expect(s, f).toMatch(/<td className="n m-money" data-l="잔액"><b className="amt">\{won\(r\.left\)\}<\/b><\/td>/);
    expect(s, f).toMatch(/<td className="m-no"><ReserveState/);
  }
});
