/**
 * 여러 명이 함께 쓸 때 보이는 화면(12-28)의 모양 규칙이 다시 어긋나지 않게.
 * 결재 대기 묶음은 실제 부품을 그려서, 화면 폭·인쇄에 따라 갈리는 모양은 globals.css 의 규칙으로 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { rulesOf } from "./css-dup.test";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams(), redirect: () => {} }));

import { InFlightSection, PaySection, ProSection } from "@/app/(app)/inbox/parts";
import type { Member } from "@/lib/roles";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const rules = rulesOf(read("src/app/globals.css"));
/** 이 @media(없으면 맨 바깥)에 있는 이 선택자의 선언 */
const decl = (sel: string, ctx: string | RegExp = "") =>
  Object.fromEntries(rules.filter((r) => r.sel.includes(sel) && (typeof ctx === "string" ? r.ctx === ctx : ctx.test(r.ctx))).flatMap((r) => r.decls.map((d) => [d.p, d.v])));
const PHONE = /^@media screen and \(max-width: 760px\)$/;
const PC = /^@media screen and \(min-width: 761px\)$/;

const me = { neo_no: 1, neo_id: "ceo1", neo_name: "대표", neo_subteam: "대표", neo_leader: "N", neo_auth: "1" } as unknown as Member;
const pay = { num: 7, pro_num: 3, project_name: "[26001]행사", com_name: "업체", app_date: "2026.12.01", project_date: "2026.12.05", pay_money: "1000", pay_wirteid: "ceo1", REQ_WRITER: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" };
const pro = { pro_num: 3, project_name: "[26001]행사", project_date: "2026.12.05", client_kor: "가", writeid: "a", subteam: "", confirm_manager: "Y", confirm_kuckjang: "Y", confirm_admin: "Y", confirm_ceo: "N" };
const box = {
  pays: [{ p: pay, show: ["ceoApprove"] }], payCount: 130, payMore: true, paySum: 1000, accDiff: new Map(), why: new Map(), writerName: new Map(), dueMoved: new Map(),
  pros: [{ p: pro, acts: ["ceo", "ceoReject"], seen: "" }], proCount: 130, proMore: true, inFlight: { list: [pay], total: 1 },
};
const html = (S: (c: never) => ReactElement | null, sort?: { key: string; dir: "asc" }) =>
  renderToStaticMarkup(createElement(S as never, { me, st: { taxRules: [], rejectReasons: ["사유"] }, box, sc: { base: "/inbox", params: {}, sort } } as never));

describe("반려 사유 창", () => {
  it("표의 어느 칸에서 열어도 떠 있는 창이다(칸 이름으로 고르지 않는다)", () => {
    expect(decl("td details.reject[open] > form").position).toBe("fixed");
    expect(rules.flatMap((r) => r.sel).filter((s) => /step[^ ]* details\.reject\[open\] > form/.test(s))).toEqual([]);
  });
  it("프로젝트 목록의 「결재 차례」 한 칸에서도 승인·반려를 위아래로 쌓는다", () => {
    expect(decl(".m-projects td:is(.m-step, .step-now) .row-actions.tight")["flex-direction"]).toBe("column");
  });
  it("목록의 「대기」도 같은 부품으로 띄워 칸을 넓히지 않는다", () => {
    expect(read("src/components/Turn.tsx")).toMatch(/<FloatDetails className="turn">/);
    expect(decl("td details.turn[open] > .sub", PC).position).toBe("fixed");
  });
});

describe("메뉴의 결재 대기 건수", () => {
  it("팝업이 닫히면 원래 화면과 함께 다시 묻고, 창으로 돌아올 때도 다시 묻는다", () => {
    const pop = read("src/components/Pop.tsx");
    expect(pop).toMatch(/router\.refresh\(\);\s*window\.dispatchEvent\(new Event\(AWAITING_CHANGED\)\);/);
    expect(pop.match(/router\.refresh\(\)/g)).toHaveLength(1); // 팝업 두 가지(링크·양식)가 한 곳을 쓴다
    const count = read("src/components/Awaiting.tsx");
    for (const on of ["AWAITING_CHANGED", '"focus"']) for (const f of ["add", "remove"]) expect(count).toContain(`window.${f}EventListener(${on}, ask)`);
  });
  it("접힌 메뉴의 이름은 화면 읽기에 남는다(display: none 으로 없애지 않는다)", () => {
    expect(rules.filter((r) => r.sel.some((s) => /data-rail="mini"\].*\.label$/.test(s)) && r.decls.some((d) => d.p === "display" && d.v === "none"))).toEqual([]);
  });
});

describe("결재 대기 휴대폰 카드", () => {
  it("정렬할 칸이 있는 표의 머리줄은 숨기지 않는다", () => {
    expect(decl(".m-cards thead:not(:has(th.sortable))", PHONE).display).toBe("none");
    expect(rules.flatMap((r) => r.sel)).not.toContain(".inbox .m-cards thead");
  });
  it("제목·금액처럼 스스로 드러나는 칸과 단추만 있는 칸 말고는 모두 이름표(data-l)가 있다", () => {
    const src = read("src/app/(app)/inbox/parts.tsx") + read("src/components/PayCells.tsx");
    const cells = [...src.matchAll(/<td([^>]*)>\s*(<PopLink kind="report"|<div className="row-actions)?/g)];
    expect(cells.length).toBeGreaterThan(25);
    expect(cells.filter((m) => !/data-l=/.test(m[1]) && !/\bm-(title|client|date|sub|money)\b/.test(m[1]) && !m[2]).map((m) => m[0])).toEqual([]);
    expect(html(InFlightSection as never)).toMatch(/<td class="c step m-step m-first" data-l="지금 차례">/);
  });
  it("이름표 없는 칸의 단추 묶음은 옆 칸 단추와 윗줄이 맞고, 여러 단추는 좁으면 아래로 내려간다", () => {
    expect(decl(".m-cards td.m-step:not([data-l]) > .row-actions.tight:first-child", PHONE)["margin-top"]).toBe("0");
    expect(decl(".m-page div.row-actions:not(.tight) > *", PHONE).flex).toBe("1 1 110px");
    expect(decl(".m-page div.row-actions:not(.tight) > .btn", PHONE)).toMatchObject({ flex: "1 1 auto", "min-width": "110px" }); // flex: 1 이면 한 줄에 눌러 담긴다
  });
  it("누르는 자리는 손가락 크기", () => {
    expect(decl("details.turn > summary::before", PHONE).inset).toBe("-12px"); // 글 줄 20px + 위아래 12px = 44px
    expect(decl("details.more > summary", PHONE)["line-height"]).toBe("var(--touch)");
    expect(decl(".due-many label", PHONE)["min-height"]).toBe("var(--touch)");
    expect(decl(".due-edit label.pick", PHONE)["min-height"]).toBe("var(--touch)");
  });
});

describe("결재 대기 안내", () => {
  it("「오래 기다린 것부터」는 그 표를 따로 정렬하지 않았을 때만 적는다", () => {
    const old = "오래 기다린 것부터 한 번에";
    expect(html(PaySection as never)).toContain(old);
    expect(html(PaySection as never, { key: "money", dir: "asc" })).not.toContain(old);
    expect(html(PaySection as never, { key: "pro-code", dir: "asc" })).toContain(old);
    expect(html(ProSection as never)).toContain(old);
    expect(html(ProSection as never, { key: "pro-code", dir: "asc" })).not.toContain(old);
    expect(html(ProSection as never, { key: "money", dir: "asc" })).toContain(old);
  });
  it("나머지를 찾는 목록 주소는 모든 해와 기다리는 단계로 연다", () => {
    expect(html(PaySection as never)).toContain('href="/payments?gyear=all&amp;confirm=Y"');
    expect(html(ProSection as never)).toContain('href="/projects?gyear=all&amp;confirm=Y"');
  });
  it("맨 위 바로가기가 화면의 모든 묶음을 담는다", () => {
    const ids = [...read("src/app/(app)/inbox/parts.tsx").matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(7);
    for (const id of ids) expect(read("src/app/(app)/inbox/page.tsx")).toContain(`id: "${id}"`);
  });
});

describe("인쇄", () => {
  it("단추가 빠지는 결재 칸에 「대기」가 남는다", () => {
    expect(decl("td.step:has(.row-actions) .chip.no")).toEqual({});
    expect(decl("td.step:has(.row-actions) .chip.no", "@media screen").display).toBe("none");
    for (const S of [PaySection, ProSection]) expect(html(S as never)).toContain('<span class="printonly">대표 대기</span>');
    // 화면에서는 결재 칸의 다른 규칙이 인쇄 전용 글자를 드러내지 않는다
    expect(rules.flatMap((r) => r.sel)).not.toContain("td.step > *");
  });
  it("목록의 건수·합계 줄은 종이 폭과 상관없이 찍힌다", () => {
    const at = (ctx: RegExp) => rules.map((r) => r.sel.includes(".f-count-m") && ctx.test(r.ctx)).lastIndexOf(true);
    expect(rules[at(/print/)]?.decls).toEqual([{ p: "display", v: "revert" }]);
    expect(at(/print/)).toBeGreaterThan(at(/min-width: 761px/));
  });
});

describe("오류 화면", () => {
  it("저장되지 않았다고 단정하지 않고 목록에서 먼저 확인하게 한다", () => {
    const s = read("src/app/error.tsx");
    expect(s).not.toMatch(/저장은 되지 않았/);
    expect(s).toMatch(/확인하지 못했습니다[^<]*목록에서[^<]*확인/);
  });
});
