/**
 * 여러 명이 함께 쓸 때 보이는 화면(12-28)의 모양 규칙이 다시 어긋나지 않게.
 * 결재 대기 묶음은 실제 부품을 그려서, 화면 폭·인쇄에 따라 갈리는 모양은 globals.css 의 규칙으로 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { rulesOf } from "./css-dup.test";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams(), redirect: () => {} }));

import { exec } from "@/lib/db";
import { dbUp } from "./dbUp";
import { loadInbox } from "@/app/(app)/inbox/load";
import * as parts from "@/app/(app)/inbox/parts";
import { PayDueCell } from "@/components/PayCells";
import { projectTurnText } from "@/components/Turn";
import type { Member } from "@/lib/roles";

const { InFlightSection, PaySection, ProSection } = parts;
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
const leave = { id: 9, neo_id: "ceo1", name: "나", kind: "연차", start_date: "2026-12-30", end_date: "2026-12-31", start_time: null, reason: "쉼", q: 8, status: "반려", turn: null, end_name: "팀장", end_reason: "행사와 겹침", lead_id: null, ceo_id: null };
const gonePay = { num: 8, pro_num: 3, project_name: "[26001]행사", com_name: "업체", pay_money: "1000", pay_wirteid: "x", writer_name: "퇴사자", returned: true, reason: "금액 확인", can: true };
const box = {
  payReason: new Map([[7, "증빙 없음"]]), returnedLeaves: [leave], proDrafts: { list: [pro], total: 130 }, seen: new Map([[3, "지문"]]), sums: new Map(), inFlightLeaves: [{ ...leave, status: "대기", turn: "팀장" }], approved: { n: 2, href: "/payments?confirm=D" },
  gone: { pays: { list: [gonePay], total: 130 }, pros: { list: [{ p: pro, can: true }], total: 130 } },
  pays: [{ p: pay, show: ["ceoApprove"] }], payCount: 130, paySum: 1000, accDiff: new Map(), why: new Map(), writerName: new Map(), signs: new Map(), dueMoved: new Map(),
  pros: [{ p: pro, acts: ["ceo", "ceoReject"], seen: "" }], proCount: 130, inFlight: { list: [pay], total: 130 },
  returned: { list: [pay], total: 130 }, drafts: { list: [pay], total: 130 }, returnedPros: { list: [pro], total: 130 }, inFlightPros: { list: [pro], total: 130 }, leaders: new Map(),
  stuck: { list: [pro], total: 130 }, stuckPays: { list: [pay], total: 130 },
};
const html = (S: (c: never) => ReactElement | null, sort?: { key: string; dir: "asc" }, more: object = {}) =>
  renderToStaticMarkup(createElement(S as never, { me, st: { taxRules: [], rejectReasons: ["사유"], poReasons: [], projectRejectReasons: ["프로젝트 사유"] }, box, sc: { base: "/inbox", params: {}, sort }, ...more } as never));

describe("반려 사유 창", () => {
  it("표 안이든 밖이든, PC 든 휴대폰이든 떠 있는 창이다(놓인 자리로 고르지 않는다)", () => {
    expect(decl("details.reject[open] > form").position).toBe("fixed");
    expect(decl("details.reject[open] > form", PHONE)).toMatchObject({ position: "fixed", bottom: "0" });
    expect(rules.flatMap((r) => r.sel).filter((s) => /\S (details)?\.reject\b[^ ]* (> )?form/.test(s))).toEqual([]);
  });
  it("프로젝트 목록의 「결재 차례」 한 칸에서도 승인·반려를 위아래로 쌓는다", () => {
    expect(decl(".m-projects td:is(.m-step, .step-now) .row-actions.tight")["flex-direction"]).toBe("column");
  });
  it("목록의 「대기」도 같은 부품으로 띄워 칸을 넓히지 않는다", () => {
    expect(read("src/components/Turn.tsx")).toMatch(/<FloatDetails className="turn">/);
    expect(decl("details.turn[open] > .sub", PC).position).toBe("fixed");
  });
  it("Esc 는 떠 있는 창 두 가지를 모두 닫는다", () => {
    const sel = read("src/components/InputGuard.tsx").match(/querySelector<HTMLDetailsElement>\("([^"]+)"\)/)?.[1];
    expect(sel).toBe("details:is(.reject, .turn)[open]");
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
  it("정렬할 수 있거나 모두 고르는 표의 머리줄은 숨기지 않는다: 정렬은 한 칸(SortPick)이 맡는다", () => {
    expect(decl(".m-cards thead", PHONE).display).toBe("none");
    expect(decl(".m-cards thead:is(:has(.sort-row > td:not(:empty)), :has(input[type=checkbox]))", PHONE).display).toBe("flex");
    expect(rules.flatMap((r) => r.sel)).not.toContain(".inbox .m-cards thead");
  });
  it("제목·금액처럼 스스로 드러나는 칸과 단추만 있는 칸 말고는 모두 이름표(data-l)가 있다", () => {
    const src = read("src/app/(app)/inbox/parts.tsx") + read("src/components/PayCells.tsx");
    const cells = [...src.matchAll(/<td([^>]*)>\s*(<PopLink kind="report"|<div className="row-actions)?/g)];
    expect(cells.length).toBeGreaterThan(25);
    expect(cells.filter((m) => !/data-l=/.test(m[1]) && !/\bm-(title|client|date|sub|money)\b/.test(m[1]) && !m[2]).map((m) => m[0])).toEqual([]);
    expect(html(InFlightSection as never)).toMatch(/<td class="c step m-step m-first" data-l="결재 차례">/);
  });
  it("이름표 없는 칸의 단추 묶음은 옆 칸 단추와 윗줄이 맞고, 여러 단추는 좁으면 아래로 내려간다", () => {
    expect(decl(".m-cards td.m-step:not([data-l]) > .row-actions.tight:first-child", PHONE)["margin-top"]).toBe("0");
    expect(decl(".m-page div.row-actions:not(.tight) > *", PHONE).flex).toBe("1 1 110px");
    expect(decl(".m-page :not(.pay-head) > div.row-actions:not(.tight) > .btn", PHONE)).toMatchObject({ flex: "1 1 auto", "min-width": "110px" }); // flex: 1 이면 한 줄에 눌러 담긴다
  });
  it("페이먼트 목록의 지급예정일 칸에는 고르는 체크박스가 없고 날짜와 「저장」만 있다(2026-12-29 일괄 저장 없앰)", () => {
    const p = { num: 7, round: 3, due_date: null, pay_date: null } as never;
    const html = renderToStaticMarkup(createElement(PayDueCell, { p, editable: true, approveForm: false, back: "/payments" }));
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('name="due_date"');
    expect(html).toContain('aria-label="P.NO 7 지급예정일 저장"');
  });
  it("지급예정일 칸: 날짜와 「저장」이 한 줄, 다른 사람 값은 그 아래 줄(옆에 두면 휴대폰에서 날짜 칸이 사라진다)", () => {
    expect(decl("td.due .due-edit").display).toBe("grid");
    expect(decl("td.due .due-edit :is(.due-unsaved, .clash-note)")).toMatchObject({ "grid-column": "1 / -1", order: "1" });
    expect(decl("td.due .due-edit form").position).toBe("absolute"); // 빈 폼이 한 칸을 차지하면 날짜와 「저장」이 밀린다
    expect(decl("td.due .clash-note")).toMatchObject({ width: "0", "min-width": "100%", "white-space": "normal" }); // 긴 안내가 칸을 넓히지 않는다
    expect(decl(".m-cards td.due .due-edit", PHONE)["grid-template-columns"]).toBe("minmax(0, 1fr) auto");
  });
  it("누르는 자리는 손가락 크기", () => {
    expect(decl("details.turn > summary::before", PHONE).inset).toBe("-12px"); // 글 줄 20px + 위아래 12px = 44px
    expect(decl("details.more > summary", PHONE)["line-height"]).toBe("var(--touch)");
  });
});

describe("결재 대기 안내", () => {
  it("「오래 기다린 것부터」는 그 표를 따로 정렬하지 않았을 때만 적는다", () => {
    const old = "모두 130건 가운데 대기 기간이 긴 순으로 1건만";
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
  it("모든 묶음이 전체 건수를 적고, 다 못 보이면 보이는 건수와 나머지를 볼 곳을 알린다", () => {
    // 연차·휴가는 줄이지 않고 모두 그린다(tests/inbox-leave.test.ts). 등록자가 처리할 수 없는 건은 나머지를 이 화면에서 연다
    const all = Object.entries(parts).filter(([k]) => k.endsWith("Section") && !/Leave|Gone/.test(k));
    expect(all).toHaveLength(10);
    for (const [S, id] of [[parts.GonePaySection, "inbox-gone-pay"], [parts.GoneProSection, "inbox-gone-pro"]] as const) {
      expect(html(S as never)).toContain(`모두 130건 가운데 1건만 표시됩니다. <a href="/inbox?gone=1#${id}">더 보기</a>`);
      expect(html(S as never)).toMatch(/<span class="count">130건/);
    }
    for (const [k, S] of all) {
      const h = html(S as never);
      expect(h, k).toMatch(/<span class="count">130건/);
      expect(h, k).toMatch(/모두 130건 가운데 (대기 기간이 긴 순으로 )?1건만 표시됩니다\. 나머지는 [^<]*<a href="\/(payments|projects)\?gyear=all&amp;confirm=/);
    }
    expect(html(parts.StuckSection as never, undefined, { box: { ...box, stuck: { list: [pro], total: 1 } } })).not.toContain("나머지는");
  });
  it("맨 위 바로가기가 화면의 모든 묶음을 담는다", () => {
    const ids = [...read("src/app/(app)/inbox/parts.tsx").matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(15);
    for (const id of ids) expect(read("src/app/(app)/inbox/page.tsx")).toContain(`id: "${id}"`);
  });
});

describe("내 건과 등록자가 처리할 수 없는 건", () => {
  it("반려된 페이먼트와 연차에도 사유를 적는다", () => {
    expect(html(parts.ReturnedSection as never)).toContain('<td class="wrap m-full" data-l="사유">증빙 없음</td>');
    expect(html(parts.ReturnedLeaveSection as never)).toContain('<td class="wrap m-full" data-l="사유">행사와 겹침</td>');
  });
  it("반려된 프로젝트의 「수정」은 고칠 것이 있는 실행가 화면으로, 「다시 신청」은 그 신청이 채워진 신청 창으로 간다", () => {
    expect(html(parts.ReturnedProSection as never)).toMatch(/<a class="btn mini" href="\/projects\/3\/lines">수정/);
    expect(html(parts.ReturnedLeaveSection as never)).toMatch(/<a class="btn mini" href="\/leave\?new=1&amp;from=9">다시 신청/);
  });
  it("승인요청 전 프로젝트는 팀장이 있어야 단추가 눌린다", () => {
    const at = (leaders: Map<string, string>) => html(parts.DraftProSection as never, undefined, { box: { ...box, leaders, proDrafts: { list: [{ ...pro, subteam: "가팀" }], total: 1 } } });
    expect(at(new Map())).toMatch(/<button[^>]*disabled=""[^>]*>요청/);
    expect(at(new Map([["가팀", "l1"]]))).toContain('name="action" value="manager"');
  });
  it("등록자가 처리할 수 없는 건: 할 수 있는 사람에게만 「수정」·승인요청, 팀장은 「보기」", () => {
    expect(html(parts.GonePaySection as never)).toMatch(/>수정<span class="sr"> P\.NO 8/);
    expect(html(parts.GonePaySection as never, undefined, { box: { ...box, gone: { ...box.gone, pays: { list: [{ ...gonePay, can: false }], total: 1 } } } })).toMatch(/>보기<span class="sr"> P\.NO 8/);
    expect(html(parts.GoneProSection as never)).toContain('name="action" value="manager"');
    const no = html(parts.GoneProSection as never, undefined, { box: { ...box, gone: { ...box.gone, pros: { list: [{ p: pro, can: false }], total: 1 } } } });
    expect(no).not.toContain('value="manager"');
    expect(no).toMatch(/href="\/projects\/3\/lines">수정/);
  });
  it("승인이 완료되어 지급을 기다리는 건은 결재 중인 건이 없어도 건수와 목록 링크로 보인다", () => {
    const at = (n: number) => html(InFlightSection as never, undefined, { box: { ...box, inFlight: { list: [], total: 0 }, approved: { n, href: "/payments?confirm=D" } } });
    expect(at(2)).toContain('<a class="btn small" href="/payments?confirm=D">승인 완료 · 지급 예정 2건<');
    expect(at(2)).not.toContain("<table");
    expect(at(0)).toBe("");
  });
  it("프로젝트 반려 창은 프로젝트 반려 사유를 쓴다", () => {
    expect(html(ProSection as never)).toContain("프로젝트 사유");
  });
});

describe("한 건에서 두 단계를 결재하는 사람", () => {
  const boss = { ...me, neo_id: "a1", neo_subteam: "관리팀", neo_leader: "Y" };
  const both = { ...pay, pay_wirteid: "x", leader_now: "a1", PAY_STATUS: "Y", REQ_MANAGER: "N", REQ_ADMIN: "N" };
  const draw = (show: string[]) => html(PaySection as never, undefined, { me: boss, box: { ...box, pays: [{ p: both, show }] } });
  it("승인·반려 한 벌마다 앞에 단계 이름을 적는다", () => {
    const h = draw(["leaderApprove", "leaderReject", "adminApprove", "adminReject"]);
    const cell = h.slice(h.indexOf('data-l="결재"'));
    const at = ['<span class="sub">팀장</span>', 'value="leaderApprove"', 'value="leaderReject"', '<span class="sub">관리팀 · 팀장 승인 전</span>', 'value="adminApprove"', 'value="adminReject"'].map((x) => cell.indexOf(x));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(cell.match(/class="step-set"/g)).toHaveLength(2);
    expect(cell.match(/id="adm-7"/g)).toHaveLength(1);
  });
  it("결재할 팀장이 없으면 「팀장 승인 전」이 아니라 팀장을 정하는 화면으로 잇는 「팀장 없음」이다", () => {
    const h = html(PaySection as never, undefined, { me: boss, box: { ...box, pays: [{ p: { ...both, leader_now: "" }, show: ["adminApprove", "adminReject"] }] } });
    expect(h).not.toContain("팀장 승인 전");
    expect(h).toMatch(/<a class="chip danger"[^>]*href="\/members"[^>]*>팀장 없음<\/a>/);
  });
  it("한 단계뿐이면 적지 않는다", () => expect(draw(["leaderApprove", "leaderReject"])).not.toContain('<span class="sub">팀장</span>'));
});

describe("결재 중인 내 프로젝트", () => {
  const names = new Map([["l1", "김팀장"]]);
  it("지금 누구 차례인지 말한다", () => {
    const at = (kj: string, adm: string) => ({ ...pro, confirm_kuckjang: kj, confirm_admin: adm }) as never;
    expect(projectTurnText(at("N", "N"), "l1", names)).toBe("김팀장 팀장 차례");
    expect(projectTurnText(at("N", "N"), null, names)).toBe("결재할 팀장 없음");
    expect(projectTurnText(at("Y", "N"), "l1", names)).toBe("관리팀 차례");
    expect(projectTurnText(at("Y", "Y"), "l1", names)).toBe("대표 차례");
    expect(html(parts.InFlightProSection as never)).toMatch(/data-l="결재 차례"><div class="step-set"><span>대표 차례<\/span>/);
  });
});

describe("결재 중인 내 프로젝트(로컬 DB)", async () => {
  const up = await dbUp();
  const nums: number[] = [];
  afterAll(async () => { if (nums.length) await exec(`DELETE FROM fone_project WHERE pro_num IN (${nums.map(() => "?").join(",")})`, nums); });
  it.skipIf(!up)("팀장·관리팀·대표 차례인 것이 모두 한 번씩 나오고, 요청 전·완료·남의 것은 나오지 않는다", async () => {
    const add = async (writer: string, f: string) =>
      nums.push((await exec("INSERT INTO fone_project (project_name, project_date, writeid, subteam, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo) VALUES ('__s행사', '2026.12.01', ?, '__s팀', ?, ?, ?, ?)", [writer, ...f])).insertId);
    for (const f of ["YNNN", "YYNN", "YYYN", "NNNN", "YYYY"]) await add("__s_me", f);
    await add("__s_other", "YNNN");
    const who = { ...me, neo_id: "__s_me", neo_name: "나", neo_team: "", neo_subteam: "__s팀", neo_manager: "" } as Member;
    const { inFlightPros } = await loadInbox(who);
    expect(inFlightPros.total).toBe(3);
    expect(inFlightPros.list.map((p) => p.pro_num)).toEqual(nums.slice(0, 3));
  });
});

describe("열 수 없는 페이먼트", () => {
  it("올린 사람을 눈에 보이는 글자로 적고, 이름은 madeBy 한 곳에서 가져온다", () => {
    const s = read("src/app/(app)/projects/[id]/lines/page.tsx");
    expect(s).not.toContain("다른 사람이 올린");
    expect(s).toMatch(/await madeBy\(x\)/);
    expect(s).toMatch(/<span className="sub">\{madeByOf\.get\(payNum\)\}<\/span>/);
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
    const s = read("src/components/OopsBody.tsx"); // app/error.tsx·global-error.tsx 가 함께 쓰는 안내
    expect(s).not.toMatch(/저장은 되지 않았/);
    expect(s).toMatch(/확인하지 못했습니다[^<]*목록에서[^<]*확인/);
  });
});
