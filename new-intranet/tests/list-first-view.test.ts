/**
 * 목록의 처음 화면과 검색 조건(보고서 5번부터 16번). 주소를 조건으로 읽는 곳은 listQuery.ts 하나이고,
 * 프로젝트·페이먼트의 처음 보일 해는 settingsRules.firstYear 하나다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { createElement, type ReactNode } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const me = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }), usePathname: () => "/projects", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => me.now, currentUser: async () => me.now, requireMgmt: async () => { const m = me.now as Member; if (!isMgmt(m)) throw new Moved("/denied?to=mgmt"); return m; } }));

import { dbUp } from "./dbUp";
import { exec } from "@/lib/db";
import { isMgmt, type Member } from "@/lib/roles";
import ProjectsPage from "@/app/(app)/projects/page";
import PaymentsPage from "@/app/(app)/payments/page";
import CardsPage from "@/app/(app)/cards/page";
import PartnersPage from "@/app/(app)/partners/page";
import ClientsPage from "@/app/(app)/clients/page";
import SearchPage from "@/app/(app)/search/page";
import QuotationPage from "@/app/(app)/projects/[id]/quotation/page";
import { EmptyList } from "@/components/EmptyList";
import { paymentQuery, projectQuery } from "@/lib/listQuery";
import { firstYear, firstYearText, readYear } from "@/lib/settingsRules";
import { kstYear } from "@/lib/dates";
import { countProjects, listProjects, projectTotals } from "@/lib/repo/projects";

const src = (p: string) => readFileSync(p, "utf8");
const who = (id: string, sub: string, over: Partial<Member> = {}): Member => ({ neo_no: 0, neo_id: id, neo_name: id, neo_team: "경영관리", neo_subteam: sub, neo_manager: "staff", neo_auth: 1, neo_mail: null, ...over });
const admin = who("__t_admin", "관리팀", { neo_manager: "admin" });
const staff = who("__nl_staff", "기획1팀", { neo_team: "기획실" });
const Y = kstYear();

let up = false;
beforeAll(async () => { up = await dbUp(); });

const wipe = async () => {
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num IN (SELECT pro_num FROM fone_project WHERE writeid = '__nl_staff')");
  await exec("DELETE FROM fone_project WHERE writeid = '__nl_staff'");
};
beforeEach(async () => { if (up) await wipe(); });
afterAll(async () => { if (up) await wipe(); });

/** 표에 한 줄 넣고 번호를 돌려준다 */
const insert = async (table: string, row: Record<string, unknown>) => Number(((await exec(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row))) as { insertId: number }).insertId);
const project = (year: number, ceo: string | null, over: Record<string, unknown> = {}) => insert("fone_project", {
  project_name: `[${String(year).slice(2)}999] __nl 행사`, writeid: staff.neo_id, team: "기획실", subteam: "기획1팀", client_kor: "__nl", client: "__nl",
  project_date: `${year}.03.01-${year}.03.02`, project_edate: `${year}-03-01`, confirm_ceo: ceo, project_appdate: `${year}-01-05 09:00:00`, ...over,
});

/** 스스로 DB 를 읽는 부품까지 다 그린 뒤의 글자 */
const htmlOf = (el: ReactNode) => new Promise<string>((done, fail) => {
  const parts: Buffer[] = [];
  const out = new Writable({ write(b, _e, next) { parts.push(Buffer.from(b)); next(); }, final(next) { done(Buffer.concat(parts).toString("utf8").replaceAll("<!-- -->", "")); next(); } });
  const s = renderToPipeableStream(el, { onAllReady: () => s.pipe(out), onError: fail, onShellError: fail });
});
type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
const show = async (page: Page, m: Member, q: Record<string, string>) => { me.now = m; return htmlOf(await page({ searchParams: Promise.resolve(q) })); };

describe("5번: 처음 보일 해", () => {
  it("규칙은 한 곳이고, 프로젝트와 페이먼트가 같은 값으로 연다", () => {
    expect(firstYear(2027)).toBe("2027+");
    expect(firstYearText(2027)).toBe("2027 + 미완료 건");
    expect(readYear("2027+")).toEqual({ year: "2027", open: true });
    expect(readYear("2027")).toEqual({ year: "2027", open: false });
    for (const v of ["all", "", undefined, "20271", "2027++"]) expect(readYear(v), String(v)).toBeNull();
    expect(projectQuery(staff, {}).f.gyear).toBe(firstYear(Y));
    expect(paymentQuery({}).f.gyear).toBe(firstYear(Y));
    expect(projectQuery(staff, { writer: staff.neo_id }).f.gyear).toBe(firstYear(Y)); // 「내 등록」
  });
  it("행사일 기간·클라이언트 한 곳·결재 대기는 지금처럼 모든 해에서, 고른 해는 그 해만", () => {
    expect(projectQuery(admin, { start_date: "2026-01-01" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { client_id: "x" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { view: "turn" }).f.gyear).toBe("all");
    expect(projectQuery(admin, { gyear: "2026" }).f.gyear).toBe("2026");
    expect(projectQuery(admin, { gyear: "" }).f.gyear).toBe("all");
  });
  it("지난 해 행사는 대표 승인이 안 끝났을 때만 함께 나오고, 목록·건수·합계가 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const now = await project(Y, "Y"), open = await project(Y - 1, "N"), blank = await project(Y - 2, null), done = await project(Y - 1, "Y");
    await insert("QUOTATION_LINE", { pro_num: open, quo_expect: 1000, quo_execute: 700 });
    await insert("QUOTATION_LINE", { pro_num: done, quo_expect: 50, quo_execute: 50 });
    for (const me of [admin, staff]) {
      const f = { ...projectQuery(me, {}).f, client: "__nl" };
      const { list, total } = await listProjects(f, me, 0, 100);
      expect(list.map((p) => p.pro_num).sort()).toEqual([now, open, blank].sort());
      expect(total).toBe(3);
      expect(await countProjects(f, me)).toBe(3);
      expect((await projectTotals(f, me, false)).expect).toBe(1000);
      expect((await listProjects({ ...f, gyear: String(Y) }, me, 0, 100)).list.map((p) => p.pro_num)).toEqual([now]);
    }
  });
});

describe("10번: 승인이 끝난 프로젝트의 견적서", () => {
  it("목록의 「견적」은 잠겨도 눌리고(「실행가·페이먼트 등록」은 그대로 꺼짐), 견적서는 보기·인쇄만 되며 추가할 수 없다는 안내는 한 번만 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(Y, "Y", { confirm_manager: "Y", confirm_kuckjang: "Y", confirm_admin: "Y" });
    await insert("QUOTATION_LINE", { pro_num: pro, cate1_name: "장비", cate2_name: "음향", quo_price: 1000, quo_soo: 1, quo_day: 1, quo_expect: 1000, quo_execute: 1000, pay_status: "페이먼트등록" });
    const list = await show(ProjectsPage, staff, { client: "__nl" });
    expect(list).toMatch(new RegExp(`<a[^>]*href="/projects/${pro}/quotation"[^>]*>견적</a>`));
    expect(list).toMatch(/<button[^>]*disabled=""[^>]*>실행가·페이먼트 등록<\/button>/);
    me.now = staff;
    const doc = await htmlOf(await QuotationPage({ params: Promise.resolve({ id: String(pro) }), searchParams: Promise.resolve({}) }));
    expect(doc.match(/추가할 수 없습니다/g)).toHaveLength(1);
    expect(doc).not.toContain("quote-entry");
    expect(doc).not.toMatch(/>수정</);
    expect(doc).toMatch(/<button(?![^>]*disabled)[^>]*>[^<]*인쇄/);
  });
});

describe("12번: 0건일 때 다음에 할 일은 단추로", () => {
  /** 0건 안내의 글과 단추들(이름 → 주소) */
  const empty = (html: string) => {
    const acts = /([^<>]*없습니다\.)<span class="empty-acts noprint">(.*?)<\/span><\/(?:td|div)>/.exec(html);
    return acts ? [acts[1], Object.fromEntries([...acts[2].matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[2], decodeURIComponent(m[1].replaceAll("&amp;", "&"))]))] : [];
  };
  it("프로젝트·페이먼트·법인카드: 「모든 연도에서 검색」은 다른 조건을 그대로 두고, 「초기화」는 처음 화면으로", async (ctx) => {
    if (!up) return ctx.skip();
    const no = "__nl없는말";
    for (const [page, base, key, word, what] of [[ProjectsPage, "/projects", "search", "gyear", "맞는 프로젝트가 없습니다."], [PaymentsPage, "/payments", "project", "gyear", "맞는 페이먼트가 없습니다."], [CardsPage, "/cards", "text", "year", "맞는 사용 내역이 없습니다."]] as const) {
      const [text, acts] = empty(await show(page, staff, { [key]: no, [word]: "2020" })) as [string, Record<string, string>];
      expect(text).toBe(what);
      expect(Object.keys(acts)).toEqual(["모든 연도에서 검색", "초기화"]);
      const q = new URLSearchParams(acts["모든 연도에서 검색"].split("?")[1]);
      expect(Object.fromEntries(q)).toEqual({ [key]: no, [word]: "all" });
      expect(acts["초기화"]).toBe(base);
      // 이미 모든 해면 「초기화」만
      expect(Object.keys(empty(await show(page, staff, { [key]: no, [word]: "all" }))[1] as object)).toEqual(["초기화"]);
    }
  });
  it("처음 화면이 0건이면 눌러도 그대로인 「초기화」는 없다. 모든 해가 0건이면 단추도 없다", () => {
    const of = (params: Record<string, string>, turn = false) => renderToStaticMarkup(createElement(EmptyList, { what: "프로젝트", base: "/projects", params, yearKey: "gyear", first: "2027+", turn }));
    const html = of({ gyear: "2027+", sort: "code", dir: "asc" });
    expect(html).toContain("맞는 프로젝트가 없습니다.");
    expect(html).toContain("모든 연도에서 검색");
    expect(html).not.toContain("초기화");
    expect(of({ gyear: "all" })).toBe("등록된 프로젝트가 없습니다.");
    expect(of({ gyear: "all", view: "turn" }, true)).toBe("현재 내 결재 차례인 프로젝트가 없습니다.");
    expect(of({ gyear: "2025" })).toContain("초기화"); // 고른 해만 걸려 있어도 처음 화면으로 돌아갈 수 있다
  });
  it("업체·클라이언트·통합 검색: 찾던 이름이 채워진 등록 양식을 연다. 번호로 찾은 말에는 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const name = "__nl 새이름";
    expect(empty(await show(PartnersPage, admin, { q: name }))).toEqual([`「${name}」에 맞는 업체가 없습니다.`, { [`「${name}」 등록`]: `/partners?q=${name.replace(" ", "+")}&new=${name.replace(" ", "+")}` }]);
    expect(empty(await show(ClientsPage, admin, { q: name }))).toEqual([`「${name}」에 맞는 클라이언트가 없습니다.`, { [`「${name}」 등록`]: `/clients?q=${name.replace(" ", "+")}&new=${name.replace(" ", "+")}` }]);
    expect(empty(await show(SearchPage, admin, { q: name }))).toEqual([`「${name}」에 맞는 자료가 없습니다.`, { [`「${name}」 업체 등록`]: `/partners?new=${name.replace(" ", "+")}` }]);
    expect(empty(await show(PartnersPage, admin, { q: "999-00-99999" }))).toEqual([]);
    for (const [page, field] of [[PartnersPage, "company"], [ClientsPage, "partner_name"]] as const) {
      const form = await show(page, admin, { q: name, new: name });
      expect(form).toMatch(new RegExp(`<input[^>]*name="${field}"[^>]*value="${name}"|<input[^>]*value="${name}"[^>]*name="${field}"`));
      expect(empty(form)).toEqual([]); // 양식이 열려 있으면 단추는 없다
    }
  });
});
