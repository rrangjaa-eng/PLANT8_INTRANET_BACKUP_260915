/**
 * 리저브 등록 양식이 하는 일 (점검 43~47번). 부품을 실제로 움직여 본다(runHooks).
 */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

import { UseKind } from "@/components/UseKind";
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
