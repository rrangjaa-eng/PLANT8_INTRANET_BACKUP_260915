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
vi.mock("@/lib/session", () => ({ requireUser: async () => me.now, currentUser: async () => me.now, requireAdminTeam: async () => me.now, requireMgmt: async () => { const m = me.now as Member; if (!isMgmt(m)) throw new Moved("/denied?to=mgmt"); return m; } }));

import { dbUp } from "./dbUp";
import { readXlsx } from "./readXlsx";
import { exec, rows } from "@/lib/db";
import { isMgmt, type Member } from "@/lib/roles";
import ProjectsPage from "@/app/(app)/projects/page";
import PaymentsPage from "@/app/(app)/payments/page";
import CardsPage from "@/app/(app)/cards/page";
import CarryPage from "@/app/(app)/projects/carry/page";
import PartnersPage from "@/app/(app)/partners/page";
import ClientsPage from "@/app/(app)/clients/page";
import SearchPage from "@/app/(app)/search/page";
import QuotationPage from "@/app/(app)/projects/[id]/quotation/page";
import { EmptyList } from "@/components/EmptyList";
import { paymentQuery, projectQuery } from "@/lib/listQuery";
import { firstYear, firstYearText, readYear, yearAsked } from "@/lib/settingsRules";
import { kstTodayIso, kstYear } from "@/lib/dates";
import { weekOf } from "@/lib/calendarRules";
import { GET as paymentsXlsx } from "@/app/(app)/payments/xlsx/route";
import { GET as projectsXlsx } from "@/app/(app)/projects/xlsx/route";
import { countProjects, listProjects, projectTotals } from "@/lib/repo/projects";

const src = (p: string) => readFileSync(p, "utf8");
const who = (id: string, sub: string, over: Partial<Member> = {}): Member => ({ neo_no: 0, neo_id: id, neo_name: id, neo_team: "경영관리", neo_subteam: sub, neo_manager: "staff", neo_auth: 1, neo_mail: null, ...over });
const admin = who("__t_admin", "관리팀", { neo_manager: "admin" });
const staff = who("__nl_staff", "기획1팀", { neo_team: "기획실" });
const Y = kstYear();

let up = false;
beforeAll(async () => { up = await dbUp(); });

const wipe = async () => {
  for (const t of ["app_payment_due", "app_payment_account"]) await exec(`DELETE FROM ${t} WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pay_wirteid = '__nl_staff')`);
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE pay_wirteid = '__nl_staff'");
  await exec("DELETE FROM app_audit_log WHERE actor_id = '__t_admin' AND kind = 'payment' AND action = '열람'");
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
  it("지난해에 저장해 둔 「2026+」 주소도 올해의 처음 화면이고, 읽을 수 없는 연도는 모든 해다. 세 목록이 같다", () => {
    expect(["2026+", "2027+", "2026", "", "abc", "20271"].map((v) => yearAsked(v, "처음", 2027))).toEqual(["2027+", "2027+", "2026", "all", "all", "all"]);
    expect(yearAsked(undefined, "처음", 2027)).toBe("처음");
    expect([projectQuery(admin, { gyear: `${Y - 1}+` }).f.gyear, paymentQuery({ gyear: `${Y - 1}+` }).f.gyear]).toEqual([firstYear(Y), firstYear(Y)]);
    expect([projectQuery(admin, { gyear: "abc" }).f.gyear, paymentQuery({ gyear: "abc" }).f.gyear]).toEqual(["all", "all"]);
    for (const f of ["src/lib/listQuery.ts", "src/app/(app)/cards/page.tsx"]) expect(src(f), f).toContain("yearAsked(");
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
  it("이월 후보: 상태나 검색으로 0건이면 글로 시키지 않고 「모든 상태 보기」·「초기화」를 둔다. 처음 화면의 0건에는 「모든 상태 보기」만", async (ctx) => {
    if (!up) return ctx.skip();
    const boss = { ...admin }, at = (q: Record<string, string>) => show(CarryPage, boss, { year: "2031", ...q }).then((h) => empty(h));
    expect(await at({ search: "__nl없는말" })).toEqual(["맞는 프로젝트가 없습니다.", { "모든 상태 보기": "/projects/carry?year=2031&state=all&search=__nl없는말", 초기화: "/projects/carry?year=2031" }]);
    expect(await at({})).toEqual(["2031년에는 확인할 이월 후보가 없습니다.", { "모든 상태 보기": "/projects/carry?year=2031&state=all" }]);
    expect(await show(CarryPage, boss, { year: "2031", state: "all" })).toContain("2031년에는 이월 후보가 없습니다.</td>");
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

/** 승인이 끝난 페이먼트 한 건(지급예정일·계좌까지) */
const payment = async (pro: number, due: string | null, money: string, over: Record<string, unknown> = {}, acc: [string, string, string] | null = ["국민은행", "0123-45-678901", "김예금"]) => {
  const num = await insert("QUOTATION_PAYMENT", { pro_num: pro, pay_wirteid: staff.neo_id, com_name: "__nl 업체", pay_money: money, app_date: `${Y}-01-01 09:00:00`, PAY_STATUS: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "Y", ...over });
  if (due) await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?,?,'__nl_staff',NOW())", [num, due]);
  if (acc) await exec("INSERT INTO app_payment_account (pay_num, bank, account_no, holder, updated_at) VALUES (?,?,?,?,NOW())", [num, ...acc]);
  return num;
};
/** 머리의 단추·링크(이름 → 주소) */
const headLinks = (html: string) => Object.fromEntries([...(/<div class="head">.*?<\/h1>(.*?)<\/div><\/div>/.exec(html)?.[1] ?? "").matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[2], m[1].replaceAll("&amp;", "&")]));
const xlsxOf = async (get: (r: Request) => Promise<Response>, url: string) => {
  const r = await get(new Request("http://x" + url));
  return { r, ...readXlsx(Buffer.from(await r.arrayBuffer())) };
};

describe("8번: 오늘 지급·이번 주 지급", () => {
  it("관리팀·대표에게만 있고, 누르면 대표 승인이 끝난 그날(그 주)의 건과 합계가 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const today = kstTodayIso(), week = weekOf(today), other = week.find((d) => d !== today)!;
    const pro = await project(Y, "N");
    const a = await payment(pro, today, "1000"), b = await payment(pro, other, "200"), no = await payment(pro, today, "30", { REQ_CEO: "N" });
    const links = headLinks(await show(PaymentsPage, admin, {}));
    const of = (name: string) => Object.fromEntries(new URLSearchParams(links[name].split("?")[1]));
    expect(of("오늘 지급")).toEqual({ confirm: "D", due_from: today, due_to: today });
    expect(of("이번 주 지급")).toEqual({ confirm: "D", due_from: week[0], due_to: week[6] });
    const nums = async (q: Record<string, string>) => { const html = await show(PaymentsPage, admin, { ...q, company: "__nl 업체" }); return [[a, b, no].filter((n) => html.includes(`request?num=${n}"`)), /합계 ([\d,]+)원/.exec(html)?.[1]]; };
    expect(await nums(of("오늘 지급"))).toEqual([[a], "1,000"]);
    expect(await nums(of("이번 주 지급"))).toEqual([[a, b], "1,200"]);
    // 지금 보는 것이 어느 쪽인지
    expect(await show(PaymentsPage, admin, of("오늘 지급"))).toMatch(/<a [^>]*aria-current="page"[^>]*>오늘 지급</);
    const mine = await show(PaymentsPage, staff, {});
    for (const w of ["오늘 지급", "이번 주 지급", "엑셀로 받기"]) expect(mine).not.toContain(w);
  });
});

describe("14번: 페이먼트를 엑셀로", () => {
  it("검색한 그대로, 계좌번호의 앞 0이 남고 수식은 막힌다. 누가·몇 건을 받을 때마다 남기고 계좌번호는 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await project(Y, "N", { project_name: `[${String(Y).slice(2)}999] =1+1, 행사` });
    const due = `${Y}-03-05`;
    const a = await payment(pro, due, "1100000"), b = await payment(pro, due, "5000", { com_name: "=cmd()" }, ["신한은행", "110123456789", "+홍길동"]);
    const old = await payment(pro, due, "700", { pay_account: "계좌는 따로 연락" }, null);
    await payment(pro, due, "9", { REQ_CEO: "N" });
    await payment(pro, `${Y}-03-06`, "8");
    me.now = admin;
    const q = `confirm=D&due_from=${due}&due_to=${due}&project=행사&sort=num&dir=asc`;
    const links = headLinks(await show(PaymentsPage, admin, Object.fromEntries(new URLSearchParams(q))));
    expect(links["엑셀로 받기"]).toMatch(/^\/payments\/xlsx\?/);
    const { r, rows: got, formula } = await xlsxOf(paymentsXlsx, links["엑셀로 받기"]);
    expect(r.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(r.headers.get("Cache-Control")).toContain("no-store");
    expect(decodeURIComponent(r.headers.get("Content-Disposition")!)).toMatch(/페이먼트_\d{12}\.xlsx/);
    const day = due.replaceAll("-", "."), ev = `[${String(Y).slice(2)}999] =1+1, 행사`;
    expect(got).toEqual([
      ["P.NO", "업체", "은행", "계좌번호", "예금주", "지급 금액", "지급예정일", "행사명", "결재 상태", "계좌 확인"],
      ["합계", null, null, null, null, 1105700, null, null, null, null],
      [a, "__nl 업체", "국민은행", "0123-45-678901", "김예금", 1100000, day, ev, "승인 완료", "등록 계좌와 다름"],
      [b, "=cmd()", "신한은행", "110123456789", "+홍길동", 5000, day, ev, "승인 완료", "등록 계좌와 다름"],
      [old, "__nl 업체", null, "계좌는 따로 연락", null, 700, day, ev, "승인 완료", null],
    ]);
    // 수식은 우리가 넣은 합계 하나뿐
    expect(formula).toEqual({ F2: "SUM(F3:F5)" });
    await xlsxOf(paymentsXlsx, links["엑셀로 받기"]);
    const log = await rows<{ actor_id: string; detail: unknown; title: string }>("SELECT actor_id, title, CAST(detail AS CHAR) AS detail FROM app_audit_log WHERE actor_id = '__t_admin' AND kind = 'payment' AND action = '열람'");
    expect(log).toHaveLength(2); // 잇달아 받아도 받을 때마다
    expect(String(log[0].detail)).toContain("엑셀로 받기 3건");
    expect(JSON.stringify(log)).not.toMatch(/678901|456789/);
  });
  it("직원은 주소를 알아도 받지 못하고, 받을 것이 없으면 까닭을 말한다", async (ctx) => {
    if (!up) return ctx.skip();
    me.now = staff;
    await expect(paymentsXlsx(new Request("http://x/payments/xlsx"))).rejects.toThrow("/denied?to=mgmt");
    me.now = admin;
    for (const u of ["project=__nl없는말", `due_from=${Y}-02-31`]) {
      expect(await (await paymentsXlsx(new Request(`http://x/payments/xlsx?${u}&check=1`))).json()).toMatchObject({ ok: false, msg: "받을 페이먼트가 없습니다." });
      expect((await paymentsXlsx(new Request(`http://x/payments/xlsx?${u}`))).status).toBe(400);
    }
    expect(await rows("SELECT 1 FROM app_audit_log WHERE actor_id = '__t_admin' AND kind = 'payment' AND action = '열람'")).toHaveLength(0);
  });
});

describe("15번: 프로젝트 목록을 엑셀로", () => {
  it("지금 검색 조건 그대로 보이는 칸을, 볼 수 있는 자료만", async (ctx) => {
    if (!up) return ctx.skip();
    const a = await project(Y, "N", { confirm_manager: "Y", po_number: "0042", client_name: "=담당", project_quotation: "900" });
    await project(Y, "N", { subteam: "기획9팀", project_name: "__nl 남의 팀" });
    await project(Y - 1, "Y", { project_name: "__nl 지난해" });
    await insert("QUOTATION_LINE", { pro_num: a, quo_expect: 1000, quo_execute: 700 });
    const links = headLinks(await show(ProjectsPage, staff, { client: "__nl" }));
    expect(Object.keys(links)).toEqual(["엑셀로 받기", "프로젝트 등록"]);
    const { rows: got } = await xlsxOf(projectsXlsx, links["엑셀로 받기"]);
    const none = (n: number) => Array<null>(n).fill(null);
    expect(got).toEqual([
      ["번호", "클라이언트", "담당자(클라이언트)", "행사일", "행사명", "PO번호", "국", "팀", "등록자", "계산서", "사전견적", "견적금액", "실행금액", "수익률", "담당자 승인", "팀장 승인", "관리팀 승인", "대표 승인"],
      ["합계", ...none(8), 0, 900, 1000, 700, 0.3, ...none(4)],
      [`${String(Y).slice(2)}999`, "__nl", "=담당", `${Y}.03.01-${Y}.03.02`, `[${String(Y).slice(2)}999] __nl 행사`, "0042", "기획실", "기획1팀", "__nl_staff", 0, 900, 1000, 700, 0.3, "승인", "미승인", "미승인", "미승인"],
    ]);
    me.now = admin;
    expect((await xlsxOf(projectsXlsx, "/projects/xlsx?client=__nl&gyear=all")).rows).toHaveLength(5);
    me.now = staff;
    expect((await projectsXlsx(new Request("http://x/projects/xlsx?client=__nl없음"))).status).toBe(400);
  });
});
