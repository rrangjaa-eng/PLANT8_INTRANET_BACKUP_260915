/** 연차 화면이 실제로 그리는 것: 결재 단추, 다음 결재자, 창 안의 거절 안내, 쪽 넘김. 로컬 DB 에 닿지 않으면 건너뛴다 */
import { flashSig } from "@/lib/flashSign";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ me: null as unknown, on: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Error(`redirect ${u}`); }, notFound: () => { throw new Error("notFound"); }, unstable_rethrow: () => undefined,
  useRouter: () => ({}), usePathname: () => "/leave", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => h.me, requireMgmt: async () => h.me, requireAdminTeam: async () => h.me, currentUser: async () => h.me }));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules");
  return { ...(await orig<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...DEFAULTS, leaveOn: h.on }) };
});

import { addDaysIso, kstTodayIso, yearOfDate } from "@/lib/dates";
import { exec, one, pool } from "@/lib/db";
import { PlanRows } from "@/app/(app)/leave/LeaveForm";
import { DAY, leaveInput, planOf, type LeaveKind } from "@/lib/leaveRules";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";

const T = "__t화면팀", today = kstTodayIso(), day = addDaysIso(today, 20), y = yearOfDate(today)!;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: `__t_sc_${id}`, neo_name: `시험${id}`, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const staff = who("가", T), lead = who("팀장", T, T), adm = who("관리", "관리팀", "admin"), ceo = who("대표", "대표", "ceo"), all = [staff, lead, adm, ceo], ids = all.map((m) => m.neo_id);
let up = false, no = 0;
const id: Record<string, number> = {};
const clean = async () => {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id IN (?)", [ids]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id IN (?)`, [ids]);
};
const ask = async (v: { status?: string; memo?: string; why?: string; at?: string }) => {
  const at = v.at ?? day, { insertId } = await exec("INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, reason, late, status, end_name, end_at, end_reason, memo, created_at, updated_at) VALUES (?,?,?,'기타휴가',?,?,'',0,?,?,?,?,?,NOW(),NOW())",
    [staff.neo_id, staff.neo_name, T, at, at, v.status ?? "대기", v.why ? lead.neo_name : null, v.why ? `${today} 09:00:00` : null, v.why ?? "", v.memo ?? ""]);
  await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES (?,?,?)", [insertId, at, DAY]);
  return insertId;
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  for (const m of all) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,'',?,?,1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager]);
  no = Number((await one<{ n: number }>("SELECT neo_no n FROM fone_member WHERE neo_id = ?", [staff.neo_id]))!.n);
  await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?, '2020-01-02', NULL, 'x', 'x', NOW())", [staff.neo_id]);
  id.lot = (await exec("INSERT INTO app_leave_lot (neo_id, kind, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '추가', ?, ?, ?, 'x', 'x', 'x', NOW())", [staff.neo_id, `${y}-01-01`, `${y}-12-31`, 5 * DAY])).insertId;
  id.wait = await ask({ memo: "첫 줄\n둘째 줄" });
  id.no = await ask({ status: "반려", why: "그날은 행사가 있음" });
});
afterAll(async () => { if (up) await clean(); await pool().end(); });

const PAGE = { mine: () => import("@/app/(app)/leave/page"), one: () => import("@/app/(app)/leave/[id]/page"), all: () => import("@/app/(app)/leave/all/page"), people: () => import("@/app/(app)/leave/members/page"), member: () => import("@/app/(app)/leave/members/[no]/page") };
const show = async (page: keyof typeof PAGE, me: Member, q: Record<string, string> = {}, params: object = {}) => {
  h.me = me;
  const Page = (await PAGE[page]()).default as (p: object) => Promise<React.ReactElement>;
  return renderToStaticMarkup(await Page({ params: Promise.resolve(params), searchParams: Promise.resolve(q) }));
};
/** 창 안과 창 밖 */
const split = (html: string) => { const a = html.indexOf("<dialog"), b = html.indexOf("</dialog>"); return a < 0 ? { win: "", page: html } : { win: html.slice(a, b), page: html.slice(0, a) + html.slice(b) }; };
const row = (html: string, n: number) => html.split("<tr").find((x) => x.includes(`href="/leave/${n}"`)) ?? "";

describe("신청 상세", () => {
  const open = (me: Member, n: number) => show("one", me, {}, { id: String(n) });
  it("없는 신청의 주소는 안내와 함께 연차 첫 화면으로 보낸다. 대표는 직원별 연차가 첫 화면이다", async (t) => {
    if (!up) return t.skip();
    for (const [me, home] of [[staff, "/leave?"], [adm, "/leave?"], [ceo, "/leave/members?"]] as const) {
      const e = await open(me, 999999999).then(() => "", (x: Error) => decodeURIComponent(x.message.replace(/\+/g, " ")));
      expect(e.startsWith(`redirect ${home}`), e).toBe(true);
      expect(e).toContain("신청 내역이 없습니다.");
    }
  });
  it("결재할 차례인 사람에게만 승인·반려 단추가 있다", async (t) => {
    if (!up) return t.skip();
    for (const [me, on] of [[lead, true], [staff, false], [adm, false], [ceo, false]] as const) {
      const s = await open(me, id.wait);
      expect([/>승인<\/button>/.test(s), /반려 보내기/.test(s)], me.neo_name!).toEqual([on, on]);
    }
    expect(await open(lead, id.no)).not.toMatch(/반려 보내기/);
  });
  it("누를 것이 없으면 단추 줄을 그리지 않고, 끝난 신청은 화면을 그대로 인쇄한다", async (t) => {
    if (!up) return t.skip();
    expect((await open(staff, id.wait)).match(/row-actions/g)).toHaveLength(2);
    const s = await open(staff, id.no);
    expect(s.match(/row-actions/g)).toHaveLength(1); // 머리의 단추뿐
    expect(s).not.toMatch(/has-print|print-doc/);
    expect(s).toContain('<div class="head"><h1>연차·휴가 신청');
  });
  it("관리팀이 취소하는 칸의 단추는 「신청 취소」이고, 반려 칸과 취소 칸의 이름표가 다르다", async (t) => {
    if (!up) return t.skip();
    const s = await open(adm, id.wait);
    expect(s).toContain(">신청 취소</button>");
    expect(s).toContain(`data-keep="leave-cancel:${id.wait}"`);
    expect(await open(lead, id.wait)).toContain(`data-keep="leave-reject:${id.wait}"`);
  });
});

describe("반려된 신청을 다시 신청", () => {
  const field = (win: string, name: string) => new RegExp(`name="${name}"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="${name}"`).exec(win)?.slice(1).find((x) => x !== undefined) ?? "";
  it("내 연차의 반려된 줄에 「다시 신청」이 있고, 그 신청의 날짜·구분·시각·사유가 채워진 창이 열린다. 남의 신청은 채우지 않는다", async (t) => {
    if (!up) return t.skip();
    const far = addDaysIso(day, 90); // 결재 중인 신청과 겹치지 않는 날
    const n = await ask({ status: "반려", why: "행사와 겹침", at: far });
    await exec("UPDATE app_leave_request SET kind = '반반차', start_time = '10:00', reason = '병원' WHERE id = ?", [n]);
    try {
      expect(row(await show("mine", staff, { year: String(yearOfDate(far)) }), n)).toContain(`href="/leave?new=1&amp;from=${n}"`);
      expect(row(await show("mine", staff, { year: String(yearOfDate(day)) }), id.no)).not.toContain("다시 신청"); // 같은 날로 다시 신청해 결재 중이다
      const { win } = split(await show("mine", staff, { new: "1", from: String(n) }));
      expect([field(win, "start_date"), field(win, "reason")]).toEqual([far, "병원"]);
      expect(win).toMatch(/<option value="반반차" selected="">/);
      expect(win).toMatch(/<option selected="">10:00</);
      expect(field(split(await show("mine", adm, { new: "1", from: String(n) })).win, "reason")).toBe("");
    } finally {
      for (const [from, key] of [["app_leave_day", "request_id"], ["app_leave_request", "id"]]) await exec(`DELETE FROM ${from} WHERE ${key} = ?`, [n]);
    }
  });
});

describe("신청 표", () => {
  it("다음 결재자 이름과 반려 사유, 메모의 줄바꿈이 보인다", async (t) => {
    if (!up) return t.skip();
    const s = await show("all", adm, { team: T });
    expect(row(s, id.wait)).toMatch(/data-l="결재">시험팀장</);
    expect(row(s, id.wait)).toMatch(/class="pre"[^>]*>첫 줄\n둘째 줄</);
    expect(row(s, id.no)).toContain("그날은 행사가 있음");
    expect(row(await show("mine", staff, { year: String(yearOfDate(day)) }), id.wait)).toMatch(/data-l="결재">시험팀장</);
  });
  it("그리지 않는 칸은 칸 폭 정의도 없다: 머리글 수와 col 수가 같다", async (t) => {
    if (!up) return t.skip();
    for (const [page, me, p] of [["all", adm, {}], ["all", ceo, {}], ["member", adm, { no: String(no) }], ["member", ceo, { no: String(no) }], ["people", ceo, {}]] as const) {
      const s = await show(page, me, page === "all" ? { team: T } : {}, p);
      for (const [, table] of s.matchAll(/<table class="cols-leave[\s\S]*?(<colgroup[\s\S]*?<\/thead>)/g)) {
        const n = (table.match(/<th\b/g) ?? []).length - (table.match(/colSpan/gi) ?? []).length;
        expect((table.match(/<col /g) ?? []).length, `${page} ${me.neo_name}`).toBe(n);
      }
      expect(s, page).toContain('class="cols-leave');
    }
  });
  it("신청이 많으면 쪽을 나누고, 거른 조건이 쪽을 넘겨도 남는다", async (t) => {
    if (!up) return t.skip();
    const more: number[] = [];
    for (let i = 0; i < 50; i++) more.push(await ask({ at: addDaysIso(day, i) }));
    const one = await show("all", adm, { team: T }), two = await show("all", adm, { team: T, page: "2" }), far = await show("all", adm, { team: T, page: "99" });
    const n = (s: string) => (s.match(/data-l="기간"/g) ?? []).length;
    expect([n(one), n(two), n(far)]).toEqual([50, 2, 2]);
    expect(one).toContain(`/leave/all?team=${encodeURIComponent(T)}&amp;page=2`);
    expect(one).toContain("52건");
    await exec("DELETE FROM app_leave_day WHERE request_id IN (?)", [more]);
    await exec("DELETE FROM app_leave_request WHERE id IN (?)", [more]);
  });
  it("직원별 연차는 팀으로 거르고, 직원이 없으면 없다고 보인다. 닫힌 메뉴의 탭에는 건수가 없다", async (t) => {
    if (!up) return t.skip();
    const s = await show("people", adm, { team: T });
    expect(s).toContain("시험가");
    expect(s).not.toContain("시험관리");
    expect(await show("people", adm, { team: "__t없는팀" })).toContain("직원이 없습니다.");
    h.on = false;
    try { expect(await show("people", adm)).toMatch(/>사용촉진(?! \d)/); } finally { h.on = true; }
  });
});

describe("입력 창", () => {
  it("저장이 거절된 까닭은 창 안에 한 번만 보인다", async (t) => {
    if (!up) return t.skip();
    const p = { no: String(no) }, error = "시험 거절 까닭";
    for (const [page, me, q, params] of [
      ["member", adm, { adjust: "공제" }, p], ["member", adm, { memo: `lot${id.lot}` }, p], ["member", adm, { memo: `request${id.wait}` }, p],
      ["all", adm, { team: T, memo: `request${id.wait}` }, {}], ["mine", staff, { new: "1" }, {}],
    ] as const) {
      const { win, page: rest } = split(await show(page, me, { ...q, error, sig: flashSig("", error) }, params));
      expect([win.split(error).length, rest.split(error).length], JSON.stringify(q)).toEqual([2, 1]);
    }
    // 메모할 내역이 없어져 창이 열리지 않으면 화면에 보인다
    expect(await show("member", adm, { memo: "lot999999999", error, sig: flashSig("", error) }, p)).toContain(error);
  });
  it("「이 날짜로 신청」으로 열면 시작일·종료일·구분이 채워져 있고, 받을 수 없는 날짜면 빈 창이다(1-1 점검 33번)", async (t) => {
    if (!up) return t.skip();
    const to = addDaysIso(day, 2), val = (s: string, k: string) => /value="([^"]*)"/.exec([...s.matchAll(/<input[^>]*>/g)].map((x) => x[0]).find((x) => x.includes(`name="${k}"`))!)?.[1] ?? "";
    const a = split(await show("mine", staff, { new: "1", start: day, end: to, kind: "연차" })).win;
    expect([val(a, "start_date"), val(a, "end_date")]).toEqual([day, to]);
    const b = split(await show("mine", staff, { new: "1", start: day, end: day, kind: "오전 반차" })).win;
    expect([val(b, "start_date"), val(b, "end_date"), /<option[^>]*selected=""[^>]*>오전 반차/.test(b)]).toEqual([day, "", true]);
    for (const bad of ["2000-01-03", "가나다"]) expect(val(split(await show("mine", staff, { new: "1", start: bad, end: bad })).win, "start_date")).toBe("");
  });
  it("폼 이름표는 직원과 내역마다 다르다: 다른 직원의 창에 적던 값을 채우지 않는다", async (t) => {
    if (!up) return t.skip();
    const p = { no: String(no) }, keep = async (q: Record<string, string>) => /data-keep="([^"]+)"/.exec(split(await show("member", adm, q, p)).win)?.[1];
    expect(await Promise.all([keep({ adjust: "추가" }), keep({ adjust: "공제" })])).toEqual([`leave-adjust:${no}:추가`, `leave-adjust:${no}:공제`]);
    expect([await keep({ memo: `lot${id.lot}` }), await keep({ memo: `request${id.wait}` })]).toEqual([`leave-memo:lot${id.lot}`, `leave-memo:request${id.wait}`]);
    expect(await show("member", adm, {}, p)).toContain(`data-keep="leave-hire:${no}"`);
  });
});

describe("내년 연차", () => {
  it("신청 창은 올해와 내년을 나눠 보인다: 줄어드는 해의 것만", () => {
    const lot = (n: number, year: number, q: number) => ({ id: n, from: `${year}-01-01`, to: `${year}-12-31`, q: q * DAY, legal: true });
    const facts = { hired: true, ready: true, lots: [lot(1, 2026, 3), lot(-2027, 2027, 15)], cuts: [], taken: [], off: [], blind: [] };
    const see = (kind: LeaveKind, start: string, end: string) => {
      const p = planOf(facts, leaveInput(kind, start, end, ""), "2026-12-01");
      if (typeof p === "string") throw new Error(p);
      return [...renderToStaticMarkup(PlanRows({ p, kind, span: "" })).matchAll(/<span>(신청 뒤[^<]*)<\/span><b>([^<]*)</g)].map((x) => `${x[1]} ${x[2]}`);
    };
    expect(see("연차", "2026-12-02", "2026-12-02")).toEqual(["신청 뒤 남은 연차 2일"]);
    expect(see("연차", "2027-02-02", "2027-02-02")).toEqual(["신청 뒤 내년 남은 연차 14일"]);
    expect(see("연차", "2026-12-31", "2027-01-04")).toEqual(["신청 뒤 남은 연차 2일", "신청 뒤 내년 남은 연차 14일"]);
    expect(see("재택", "2027-02-02", "2027-02-02")).toEqual([]);
  });
  it("신청 상세와 신청서: 올해와 내년을 나눠 적고, 팀장에게는 신청 뒤 남은 연차만 보인다", async (t) => {
    if (!up) return t.skip();
    const n = await ask({ at: `${y + 1}-03-03` });
    await exec("UPDATE app_leave_request SET kind = '연차', given_q = ?, left_q = ?, next_given_q = ?, next_q = ?, next_use_q = ?, team = '__t옛팀' WHERE id = ?", [3 * DAY, 3 * DAY, 15 * DAY, 14 * DAY, DAY, n]);
    const see = async (me: Member) => (await show("one", me, {}, { id: String(n) })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const mine = await see(staff), boss = await see(lead);
    for (const x of ["신청 뒤 내년 남은 연차 14일", "내년 남은 연차 부여", "입사일 2020.01.02", "팀 __t옛팀"]) expect(mine).toContain(x);
    expect(boss.match(/신청 뒤 내년 남은 연차 14일/g)).toHaveLength(2); // 화면과 신청서
    for (const x of ["입사일", "2020.01.02", "신청 전 사용", "사용 기한"]) expect(boss).not.toContain(x);
    await exec("DELETE FROM app_leave_day WHERE request_id = ?", [n]);
    await exec("DELETE FROM app_leave_request WHERE id = ?", [n]);
  });
  it("로그인을 막은 직원도 연차 기록이 있으면 직원별 연차에 남는다", async (t) => {
    if (!up) return t.skip();
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id IN (?)", [[staff.neo_id, lead.neo_id]]);
    try {
      const s = await show("people", adm, { team: T });
      expect([s.includes("시험가"), s.includes("시험팀장")]).toEqual([true, false]);
    } finally { await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_id IN (?)", [[staff.neo_id, lead.neo_id]]); }
  });
  it("내 연차 요약의 내년 남은 연차는 내년 연차를 신청했을 때만 보인다", async (t) => {
    if (!up) return t.skip();
    const lot = (await exec("INSERT INTO app_leave_lot (neo_id, kind, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '추가', ?, ?, ?, 'x', 'x', 'x', NOW())", [staff.neo_id, `${y + 1}-01-01`, `${y + 1}-12-31`, 5 * DAY])).insertId;
    expect(await show("mine", staff)).not.toContain("내년 남은 연차");
    const n = await ask({ at: `${y + 1}-03-03` });
    await exec("UPDATE app_leave_request SET kind = '연차' WHERE id = ?", [n]);
    expect(await show("mine", staff)).toMatch(/내년 남은 연차<\/span><b>[\d.]+일</);
    await exec("DELETE FROM app_leave_day WHERE request_id = ?", [n]);
    await exec("DELETE FROM app_leave_request WHERE id = ?", [n]);
    await exec("DELETE FROM app_leave_lot WHERE id = ?", [lot]);
  });
});

describe("내 연차의 신청 내역(1-1 점검 34번)", () => {
  it("처음 화면은 올해 것과 해와 관계없이 끝나지 않은 것을 보이고, 연도를 고르면 그 해만 보인다", async (t) => {
    if (!up) return t.skip();
    const made: number[] = [], put = async (at: string, status: string) => { const n = await ask({ at, status, why: status === "반려" || status === "취소" ? "까닭" : undefined }); made.push(n); return n; };
    try {
      const next = await put(`${y + 1}-03-04`, "대기"), okNext = await put(`${y + 1}-03-05`, "승인"), noNext = await put(`${y + 1}-03-08`, "반려"), cut = await put(`${y + 1}-03-09`, "취소");
      const oldWait = await put(`${y - 1}-11-03`, "대기"), oldOk = await put(`${y - 1}-11-04`, "승인"), oldNo = await put(`${y - 1}-11-05`, "반려"), thisCut = await put(`${y}-01-04`, "취소");
      const seen = (s: string) => made.filter((n) => row(s, n));
      const first = await show("mine", staff);
      expect(seen(first).sort()).toEqual([next, okNext, noNext, oldWait, thisCut].sort());
      expect(first).toMatch(/<option value="" selected="">올해·진행 중<\/option>/);
      expect(seen(await show("mine", staff, { year: String(y + 1) }))).toEqual([next, okNext, noNext, cut]);
      expect(seen(await show("mine", staff, { year: String(y) }))).toEqual([thisCut]);
      expect(seen(await show("mine", staff, { year: String(y - 1) }))).toEqual([oldWait, oldOk, oldNo]);
    } finally {
      await exec("DELETE FROM app_leave_day WHERE request_id IN (?)", [made]);
      await exec("DELETE FROM app_leave_request WHERE id IN (?)", [made]);
    }
  });
});

describe("남은 연차를 입력하기 전인 직원(29번)", () => {
  it("직원별 연차에 「남은 연차 입력」 단추가 있고, 어디서나 0일이 아니라 「입력 전」이다. 입력하면 숫자로 바뀐다", async (t) => {
    if (!up) return t.skip();
    const line = async (me: Member) => (await show("people", me)).split("<tr").find((x) => x.includes("시험가"))!;
    const put = (d: string | null) => exec("UPDATE app_leave_member SET start_date = ? WHERE neo_id = ?", [d, staff.neo_id]);
    expect(await line(adm)).toMatch(/남은 연차 입력<\/a>.*<b>입력 전<\/b>/);
    expect(await line(ceo)).not.toContain("남은 연차 입력");
    expect([await show("mine", staff), await show("member", adm, {}, { no: String(no) })].map((s) => /남은 연차<\/span><b class="key">([^<]*)</.exec(s)![1])).toEqual(["입력 전", "입력 전"]);
    await put(today);
    try {
      expect(await line(adm)).not.toMatch(/남은 연차 입력|입력 전/);
      expect(await show("mine", staff)).toMatch(/남은 연차<\/span><b class="key">[\d.]+일</);
    } finally { await put(null); }
  });
});
