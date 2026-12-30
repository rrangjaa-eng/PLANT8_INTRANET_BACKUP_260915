/** 서버가 거절할 것을 화면이 이미 아는 단추는 꺼져 있다 (사용자 지시 2026-12-31: 화면 요소가 행동을 유도한다) */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/projects/actions", () => ({ projectApprove: async () => undefined }));
import { ConfirmButton } from "@/components/Confirm";
import { DelButton } from "@/components/DelButton";
import { PayDueField } from "@/components/PayDueField";
import { ProjectApprove } from "@/components/ProjectApprove";

const html = (f: unknown, p: object, kids?: string) => renderToStaticMarkup(createElement(f as never, p as never, kids as never));
const off = (s: string, text: string) => [...s.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].find((m) => m[2].includes(text) || m[1].includes(text))![1].includes("disabled");

it("삭제와 확인 단추", () => {
  for (const x of [true, false]) {
    expect(off(html(ConfirmButton, { message: "하시겠습니까?", off: x }, "저장"), "저장")).toBe(x);
    expect(off(html(DelButton, { message: "하시겠습니까?", what: "가업체", off: x }), "가업체")).toBe(x);
  }
});
it("지급예정일은 저장된 날짜와 다를 때만 저장할 수 있다", () => {
  const due = (saved: string, wish: string) => off(html(PayDueField, { seen: `1/${saved}`, saved, wish, save: { action: async () => undefined, className: "btn", text: "저장" } }), "저장");
  expect([due("2027-01-05", "2027-01-05"), due("", "2027-01-05"), due("", "")]).toEqual([true, false, true]);
});
it("팀장이 없는 팀의 프로젝트는 승인요청할 수 없다", () => {
  const ask = (x: boolean) => html(ProjectApprove, { p: { pro_num: 1, project_name: "가", po_number: "1", round: 1 }, a: "manager", seen: "", back: "/", reasons: [], off: x });
  expect(off(ask(true), "요청")).toBe(true);
  expect(ask(true)).not.toContain("<form");
  expect(off(ask(false), "요청")).toBe(false);
});
