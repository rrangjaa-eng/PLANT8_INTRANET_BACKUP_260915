/** 사용촉진 화면과 시스템 설정이 실제로 그리는 것. 오늘은 2027-07-14 로 정해 둔다. 로컬 DB 에 닿지 않으면 건너뛴다 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ me: null as unknown, on: true, mail: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Error(`redirect ${u}`); }, notFound: () => { throw new Error("notFound"); }, unstable_rethrow: (e: unknown) => { if (e instanceof Error && e.message.startsWith("redirect ")) throw e; },
  useRouter: () => ({}), usePathname: () => "/leave", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => h.me, requireMgmt: async () => h.me, requireAdminTeam: async () => h.me, currentUser: async () => h.me }));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules"), st = async () => ({ ...DEFAULTS, leaveOn: h.on, mailOn: h.mail });
  const real = await orig<typeof import("@/lib/settings")>(), inMenuLock: typeof real.inMenuLock = (menu, fn, first) => real.inMenuLock(menu, (c) => fn(c, h.on), first);
  return { ...real, inMenuLock, getSettings: st, readSettingsNow: st };
});

import { sendPaperAction } from "@/app/(app)/leave/promo/actions";
import { exec, one, pool } from "@/lib/db";
import { withMsg } from "@/lib/form";
import { DAY } from "@/lib/leaveRules";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";

const who = (id: string, sub: string): Member => ({ neo_no: 0, neo_id: `__t_ps_${id}`, neo_name: `시험${id}`, neo_team: "", neo_subteam: sub, neo_manager: "", neo_auth: 1, neo_mail: null });
const late = who("가", "__t촉진화면"), due = who("나", "__t촉진화면"), fresh = who("다", "__t촉진화면"), adm = who("관리", "관리팀"), all = [late, due, fresh, adm], ids = all.map((m) => m.neo_id);
const YEAR = 2027, END = "2027-12-31";
let up = false, paper = 0;
const clean = async () => {
  await exec("DELETE D FROM app_leave_paper_day D JOIN app_leave_paper P ON P.id = D.paper_id WHERE P.neo_id IN (?)", [ids]);
  for (const t of ["app_leave_paper", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id IN (?)`, [ids]);
  await exec("DELETE FROM app_audit_log WHERE actor_id IN (?)", [ids]); // 남은 문서번호는 다음 발송 번호에 이어진다
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-14T10:00:00+09:00") });
  for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,'',?,'',1)", [m.neo_id, m.neo_name, m.neo_subteam])).insertId;
  await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?, '2020-01-02', '2027-01-01', 'x', 'x', NOW())", [late.neo_id]);
  await exec("INSERT INTO app_leave_lot (neo_id, kind, grant_key, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '시작', ?, '2027-01-01', ?, ?, '', 'x', 'x', NOW())", [late.neo_id, `S${END}`, END, 2 * DAY]);
  paper = (await exec("INSERT INTO app_leave_paper (neo_id, name, hire_date, grp, expires, step, q, doc_year, doc_no, sent_at, read_at, mail) VALUES (?, ?, '2020-01-02', '정기', ?, 1, ?, ?, 9001, '2027-07-02 09:00', '2027-07-02 10:00', 'unknown')", [late.neo_id, late.neo_name, END, 2 * DAY, YEAR])).insertId;
  // 첫해 매월분을 한 번도 부여하지 않은 직원: 입사 2026-10-13 → 1차는 2027-07-13 부터다
  await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?, '2026-10-13', NULL, 'x', 'x', NOW())", [due.neo_id]);
});
afterAll(async () => { vi.useRealTimers(); if (up) await clean(); await pool().end(); });

const PAGE = { promo: () => import("@/app/(app)/leave/promo/page"), paper: () => import("@/app/(app)/leave/papers/[id]/page"), settings: () => import("@/app/(app)/settings/page"), people: () => import("@/app/(app)/leave/members/page") };
const show = async (page: keyof typeof PAGE, me: Member, q: Record<string, string> = {}, params: object = {}) => {
  h.me = me;
  const Page = (await PAGE[page]()).default as unknown as (p: object) => Promise<React.ReactElement>;
  return renderToStaticMarkup(await Page({ params: Promise.resolve(params), searchParams: Promise.resolve(q) }));
};
const rows = (html: string, name: string) => html.split("<tr").filter((x) => x.includes(name));

describe("사용촉진 화면", () => {
  it("없는 문서와 볼 수 없는 문서의 주소는 안내와 함께 연차 화면으로 보낸다: 전환으로 비운 문서의 링크가 메일에 남는다", async (t) => {
    if (!up) return t.skip();
    const to = `redirect ${withMsg("/leave", "문서가 없습니다.", "error")}`;
    await expect(show("paper", adm, {}, { id: "999999999" })).rejects.toThrow(to);
    await expect(show("paper", fresh, {}, { id: String(paper) })).rejects.toThrow(to);
    // 대표의 /leave 는 안내를 버리고 직원별 연차로 넘기므로 바로 그 화면으로 보낸다
    await expect(show("paper", who("대표", "대표"), {}, { id: "999999999" })).rejects.toThrow(`redirect ${withMsg("/leave/members", "문서가 없습니다.", "error")}`);
  });
  it("부여 전이거나 남은 연차를 입력하기 전인 직원은 고를 수 없고 그 직원 화면으로 잇는다. 회신 기한이 지난 직원은 지났다고 보인다", async (t) => {
    if (!up) return t.skip();
    const blank = rows(await show("promo", adm), due.neo_name!)[0];
    expect(blank).toMatch(new RegExp(`입력 전.*href="/leave/members/${due.neo_no}".*남은 연차 입력`));
    await exec("UPDATE app_leave_member SET start_date = '2026-10-20' WHERE neo_id = ?", [due.neo_id]);
    const s = await show("promo", adm), d = rows(s, due.neo_name!)[0];
    await exec("UPDATE app_leave_member SET start_date = NULL WHERE neo_id = ?", [due.neo_id]);
    expect(d).toMatch(/<input[^>]*name="pick"[^>]*>/);
    expect(d.match(/<input[^>]*name="pick"[^>]*>/)![0]).toMatch(/disabled/);
    expect(d).toMatch(new RegExp(`부여 전.*href="/leave/members/${due.neo_no}"`));
    const l = rows(s, late.neo_name!).join("");
    expect(l).toContain("회사 지정일");
    expect(l).toMatch(/회신 기한.*지남/);
    expect(l).toContain("메일 확인 안 됨");
  });
  it("메일 다시 보내기: 끊긴 문서는 누를 수 있고, 보내는 중이면 누를 수 없으며, 메일 발송이 꺼져 있으면 단추 대신 「메일 꺼짐」이 보인다", async (t) => {
    if (!up) return t.skip();
    const button = async () => /<button([^>]*)>메일 다시 보내기/.exec(await show("promo", adm, { view: String(paper) }))![1];
    expect(await button()).not.toContain("disabled");
    h.mail = false;
    const offView = await show("promo", adm, { view: String(paper) });
    expect(offView).not.toContain("메일 다시 보내기");
    expect(offView).toContain("메일 꺼짐");
    h.mail = true;
    await exec("UPDATE app_leave_paper SET mail = '', mail_at = '2027-07-14 09:58:00' WHERE id = ?", [paper]);
    expect(await button()).toContain("disabled");
    expect(await show("promo", adm)).toContain("메일 보내는 중");
    await exec("UPDATE app_leave_paper SET mail = 'unknown' WHERE id = ?", [paper]);
  });
  it("고른 칸의 값에는 직원과 묶음만 있고 본 값은 따로 보낸다. 메일 발송이 꺼져 있으면 보낸 뒤 그렇다고 알린다", async (t) => {
    if (!up) return t.skip();
    vi.setSystemTime(new Date("2027-07-05T10:00:00+09:00"));
    h.mail = false;
    try {
      await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?, '2020-01-02', '2027-01-01', 'x', 'x', NOW())", [fresh.neo_id]);
      await exec("INSERT INTO app_leave_lot (neo_id, kind, grant_key, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '시작', ?, '2027-01-01', ?, ?, '', 'x', 'x', NOW())", [fresh.neo_id, `S${END}`, END, 2 * DAY]);
      const row = rows(await show("promo", adm), fresh.neo_name!)[0], val = (n: string) => new RegExp(`name="${n}"[^>]*value="([^"]+)"`).exec(row)![1];
      expect(val("_seen").startsWith(`${val("pick")}|`)).toBe(true);
      const f = new FormData();
      for (const [k, v] of [["step", "1"], ["pick", val("pick")], ["_seen", val("_seen")]]) f.set(k, v);
      const to = await sendPaperAction(f).then(() => "", (e: Error) => decodeURIComponent(e.message.replace(/\+/g, " ")));
      expect(to).toContain("1명에게 1차를 보냈습니다. 메일 발송이 꺼져 있어 1명에게는 메일이 발송되지 않았습니다.");
      expect(await one("SELECT mail FROM app_leave_paper WHERE neo_id = ?", [fresh.neo_id])).toEqual({ mail: "off" });
    } finally { h.mail = true; vi.setSystemTime(new Date("2027-07-14T10:00:00+09:00")); }
  });
  it("직원이 낸 계획서를 확인할 차례면 「사용계획서 확인」이 강조 글자이고, 그 줄의 「보기」는 계획서를 바로 연다", async (t) => {
    if (!up) return t.skip();
    vi.setSystemTime(new Date("2027-07-05T10:00:00+09:00"));
    try {
      const sent = async () => rows(await show("promo", adm), late.neo_name!).find((x) => x.includes(`view=${paper}`))!;
      expect(await sent()).not.toMatch(/사용계획서 확인|doc=plan/);
      await exec("UPDATE app_leave_paper SET plan_at = '2027-07-04 09:00:00' WHERE id = ?", [paper]);
      expect(await sent()).toContain('<b class="chip info">사용계획서 확인</b>');
      expect(await sent()).toMatch(new RegExp(`href="[^"]*view=${paper}[^"]*doc=plan`));
    } finally {
      await exec("UPDATE app_leave_paper SET plan_at = NULL WHERE id = ?", [paper]);
      vi.setSystemTime(new Date("2027-07-14T10:00:00+09:00"));
    }
  });
  it("문서 화면의 「출력」은 다른 화면으로 옮기지 않고 단추다", async (t) => {
    if (!up) return t.skip();
    const s = await show("paper", late, {}, { id: String(paper) });
    expect(s).toMatch(/<button[^>]*>[^<]*출력/);
    expect(s).not.toMatch(/<a[^>]*>[^<]*출력/);
  });
});

it("시스템 설정: 메뉴가 닫혀 있어도 직원별 연차로 갈 수 있고, 메일 설정은 촉진 문서까지 적는다", async (t) => {
  if (!up) return t.skip();
  h.on = false;
  const s = await show("settings", adm);
  expect(s).toMatch(/id="leave"[\s\S]*href="\/leave\/members"[^>]*>직원별 연차/);
  expect(s).toContain("연차 사용촉진 문서");
  expect(s).not.toContain("반려 메일");
  expect(await show("people", adm)).toContain(late.neo_name!);
  h.on = true;
});
