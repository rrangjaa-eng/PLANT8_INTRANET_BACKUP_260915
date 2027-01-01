/** 페이먼트·승인요청 화면의 부품: 세금 고르기, 결재할 목록의 세부사항, 덧붙일 말, 승인요청 창의 숫자, 요청 취소, 다음 항목 올리기 */
import fs from "node:fs";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: () => undefined }));

import { PayLeadCells, PayMoneyCell } from "@/components/PayCells";
import { ProjectApprove, ProjectCancel } from "@/components/ProjectApprove";
import { RequestBar } from "@/components/RequestBar";
import { ReasonPick } from "@/components/ReasonPick";
import { TaxMoney } from "@/components/TaxMoney";
import { nextOf } from "@/lib/afterSave";
import type { TaxRule } from "@/lib/taxFormula";

const html = (c: unknown, props: object) => renderToStaticMarkup(createElement(c as FunctionComponent, props as never));
const value = (h: string, name: string) => /value="([^"]*)"/.exec(new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(h)![0])![1];

describe("지급요청서 금액 칸", () => {
  const rules = [{ id: "a", name: "세금계산서", mode: "add", formula: "공급가 * 0.1" }] as unknown as TaxRule[];
  const base = { of: "1000", supply: 1000, pay: null, options: ["세금계산서"], rules };
  it("새 요청서는 세금을 직접 고른다: 고르기 전에는 세액과 지급 금액이 비어 있다", () => {
    const h = html(TaxMoney, { ...base, tax: "" });
    expect(h).toMatch(/<select name="tax" required=""><option value="" selected="">선택<\/option>/);
    expect([value(h, "supply"), value(h, "tax_amount"), value(h, "pay_money")]).toEqual(["1,000", "", ""]);
    expect(h).not.toContain("자동 계산");
  });
  it("저장된 요청서에는 「선택」이 없다", () => {
    expect(html(TaxMoney, { ...base, tax: "세금계산서", pay: 1100 })).not.toContain(">선택<");
  });
  it("계산식이 바뀐 금액은 결재자와 고치는 사람 모두에게 알린다", () => {
    for (const locked of [true, false]) expect(html(TaxMoney, { ...base, tax: "세금계산서", amount: 100, pay: 1100, locked, nowPay: "지금 계산식이면 1,200원" })).toContain("지금 계산식이면 1,200원");
  });
});

describe("페이먼트 목록의 칸", () => {
  const p = { num: 7, pro_num: 1, com_name: "예시무대", remark: "무대 설치 2일\n둘째 줄", tax: "", pay_money: "1,100", REQ_CEO: null, supply: 1000, app_date: "2026-12-01", file_n: 0 };
  it("결재할 목록에만 세부사항 첫 줄과 세금 구분을 보인다", () => {
    expect(html(PayLeadCells, { p, waiting: true })).toContain(">무대 설치 2일</span>");
    expect(html(PayLeadCells, { p, detail: true })).toContain('title="무대 설치 2일\n둘째 줄"');
    expect(html(PayLeadCells, { p })).not.toContain("무대 설치");
    expect(html(PayMoneyCell, { p: { ...p, tax: "사업소득" }, detail: true })).toContain("사업소득");
    expect(html(PayMoneyCell, { p: { ...p, tax: "사업소득" } })).not.toContain("사업소득");
  });
  it("지금 계산식의 금액은 결재가 끝나지 않고 공급가를 아는 건에만 붙는다", () => {
    // 세금 없음: 공급가 1,000원이면 지금 식의 금액도 1,000원인데 1,100원으로 저장돼 있다
    expect(html(PayMoneyCell, { p, rules: [] })).toContain("지금 계산식이면 1,000원");
    for (const q of [{ REQ_CEO: "Y" }, { supply: null }, { pay_money: "1,000" }]) expect(html(PayMoneyCell, { p: { ...p, ...q }, rules: [] })).not.toContain("지금 계산식");
    expect(html(PayMoneyCell, { p })).not.toContain("지금 계산식");
  });
});

describe("사유 창", () => {
  it("「덧붙일 말」은 어느 사유를 골라도 나오고 비워도 된다", () => {
    const o = { name: "reason_pick", textName: "reason", options: ["가"], required: true, label: "반려 사유", textLabel: "직접", maxLength: 9 };
    expect(html(ReasonPick, { ...o, moreName: "reason_more" })).toMatch(/<label>덧붙일 말<input maxLength="9" name="reason_more"\/><\/label>$/i);
    expect(html(ReasonPick, o)).not.toContain("덧붙일 말");
  });
});

describe("프로젝트 승인요청 창", () => {
  const p = { pro_num: 1, project_name: "가", po_number: "", round: 1 }, o = { p, a: "manager", seen: "", back: "/", reasons: [], poReasons: [] };
  const sums = { lines: 3, expect: 9000000, execute: 8000000, noExec: 2, noPay: 0 };
  it("견적·실행·수익률과 남은 건수를 보인다. 0건은 적지 않는다", () => {
    const h = html(ProjectApprove, { ...o, sums });
    expect(h).toContain("견적금액 9,000,000원 · 실행금액 8,000,000원 · 수익률 11.11%");
    expect(h).toContain("<p>실행가 미입력 2건</p>");
    expect(h).not.toContain("페이먼트 미등록");
  });
  it("견적 항목이 없으면 승인요청 대신 견적서로 보낸다", () => {
    const h = html(ProjectApprove, { ...o, sums: { ...sums, lines: 0 } });
    expect(h).toContain('href="/projects/1/quotation"');
    expect(h).not.toContain("<form");
  });
  it("PO 없음 사유는 어느 화면에서나 목록에서 고른다", () => {
    expect(html(ProjectApprove, { ...o, poReasons: ["발주서 추후 발행"] })).toMatch(/<select name="po_reason_pick" required="">.*발주서 추후 발행.*name="po_reason_more"/);
  });
  it("견적서·실행가 화면의 승인요청도 목록과 같은 숫자와 PO 사유를 보인다", () => {
    const h = html(RequestBar, { r: { ask: { round: 1, seen: "", proxy: false, off: false, sums } }, p, back: "/", st: { projectRejectReasons: [], poReasons: ["발주서 추후 발행"] } });
    expect(h).toContain("수익률 11.11%");
    expect(h).toContain("발주서 추후 발행");
  });
  it("「요청 취소」는 아무도 승인하지 않은 내 요청에만 보인다", () => {
    const me = { neo_id: "w1", neo_name: "가", neo_team: "기획실", neo_subteam: "1팀", neo_manager: "" };
    const q = { ...p, writeid: "w1", confirm_manager: "Y", confirm_kuckjang: null, confirm_admin: null, confirm_ceo: null, project_date: "2026.01.01" };
    const see = (x: object, m = me) => html(ProjectCancel, { me: m, p: { ...q, ...x }, leaderId: "lead", back: "/" });
    expect(see({})).toMatch(/name="action" value="requestCancel".*>요청 취소</);
    for (const x of [{ confirm_manager: null }, { confirm_kuckjang: "Y" }, { confirm_kuckjang: "Y", confirm_admin: "Y" }]) expect(see(x)).toBe("");
    expect(see({}, { ...me, neo_id: "w2" })).toBe("");
  });
});

describe("지급요청서 화면", () => {
  const src = fs.readFileSync("src/app/(app)/payments/request/page.tsx", "utf8");
  it("안내는 서명된 것만 보인다(sp). 주소로 아무 글이나 띄울 수 없다", () => {
    expect(src).toContain("const q = sp(raw);");
    expect(src).not.toMatch(/raw\.(msg|error)/);
  });
  it("등록 계좌는 번호로 이은 지금 업체와 견준다", () => {
    expect(src).toMatch(/coNow = existing \? await companyNowOf\(existing\)/);
    expect(src).toContain("registeredAccountCheck(coNow, savedAcc)");
  });
  it("저장한 뒤의 「다음 항목 올리기」는 항목 번호만으로 새 요청서를 연다", () => {
    expect(nextOf("more-12")).toEqual({ label: "다음 항목 올리기", href: "/payments/request?line=12" });
  });
});
