/** 서버가 거절할 것을 화면이 이미 아는 단추는 꺼져 있다 (사용자 지시 2026-12-31: 화면 요소가 행동을 유도한다) */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/projects/actions", () => ({ projectApprove: async () => undefined }));
const unsaved = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/components/unsavedRows", () => ({ useUnsavedCount: () => unsaved.n }));
import { ConfirmButton } from "@/components/Confirm";
import { DelButton } from "@/components/DelButton";
import { PayDueField } from "@/components/PayDueField";
import { ProjectApprove } from "@/components/ProjectApprove";
import { RequestBar } from "@/components/RequestBar";
import { projectNext, type ProjectAction } from "@/lib/rules";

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
it("저장하지 않은 항목이 있는 동안 견적서·실행가 화면의 「요청」은 PO 번호가 있든 없든 막힌 단추다", () => {
  for (const po_number of ["1", ""]) {
    const r = { returned: null, ask: { round: 1, seen: "", proxy: false, off: false, sums: { lines: 1, expect: 1, execute: 1, noExec: 0, noPay: 0 } } };
    const bar = () => html(RequestBar, { r, p: { pro_num: 1, project_name: "가", po_number }, back: "/", st: { projectRejectReasons: [], poReasons: [] } });
    unsaved.n = 0;
    expect(bar()).not.toContain("disabled");
    unsaved.n = 1;
    expect(bar()).toMatch(/<button[^>]*disabled=""[^>]*>요청<\/button><span hidden="">/); // 창은 감추기만 해 적던 사유가 남는다
  }
});
it("프로젝트 목록은 다음에 할 일 하나만 강조한다", () => {
  const flags = (s: string) => ({ confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3] });
  const next = (s: string, acts: ProjectAction[] = [], more = {}) => projectNext(flags(s), { acts, lines: 2, noLeader: false, payable: false, ...more });
  expect(next("NNNN", ["manager"], { lines: 0 })).toBe("quote");
  expect(next("NNNN")).toBe("lines"); // 행사가 끝나기 전
  expect(next("NNNN", ["manager"], { payable: true })).toBe("request");
  expect(next("NNNN", ["manager"], { noLeader: true })).toBeNull();
  for (const s of ["YNNN", "YYNN", "YYYN", "YYYY"]) expect([next(s), next(s, [], { payable: true })]).toEqual([null, "lines"]);
  expect(next("YYYY", ["ceoCancel"], { payable: true })).toBe("lines");
  // 내가 승인할 차례면 승인 단추가 이미 민트다
  expect(next("YNNN", ["leader", "leaderReject"], { payable: true })).toBeNull();
  const ask = (go: boolean) => html(ProjectApprove, { p: { pro_num: 1, project_name: "가", po_number: "", round: 1 }, a: "manager", seen: "", back: "/", reasons: [], poReasons: [], sums: null, go });
  expect([ask(true), ask(false)].map((h) => /<summary class="([^"]*)"/.exec(h)![1])).toEqual(["btn mini go", "btn mini primary"]);
});
