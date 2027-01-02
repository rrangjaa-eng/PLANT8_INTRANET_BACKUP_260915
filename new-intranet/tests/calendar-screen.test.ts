/** 캘린더 화면이 실제로 그리는 것: 팀을 옮긴 등록자의 일정, 볼 수 없는 일정의 안내, 휴대폰 날짜별 목록. 로컬 DB 에 닿지 않으면 건너뛴다 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/inbox" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`redirect ${u}`); }, unstable_rethrow: () => undefined, useRouter: () => ({}), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => null }));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules");
  return { ...(await orig<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...DEFAULTS, leaveOn: true }) };
});

import { CalendarTab, legendOf } from "@/app/(app)/inbox/calendar";
import type { CalItem } from "@/lib/repo/calendar";
import { exec, pool } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";

const T1 = "__t캘화면1", T2 = "__t캘화면2";
const who = (id: string, sub: string): Member => ({ neo_no: 0, neo_id: `__t_cs_${id}`, neo_name: `시험${id}`, neo_team: "", neo_subteam: sub, neo_manager: "", neo_auth: 1, neo_mail: null });
const a = who("가", T1), b = who("나", T2), ids = [a, b].map((m) => m.neo_id), moved = { ...a, neo_subteam: T2 };
let up = false;
const clean = async () => {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id IN (?)", [ids]);
  await exec("DELETE FROM app_leave_request WHERE neo_id IN (?)", [ids]);
  await exec("DELETE FROM app_calendar WHERE by_id IN (?)", [ids]);
  await exec("DELETE FROM fone_member WHERE neo_id IN (?)", [ids]);
};
const add = async (title: string, start: string, end = start, times = ["", ""]) =>
  (await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, start_time, end_time, team, memo, by_id, by_name, created_at, updated_at) VALUES ('일정', ?, ?, ?, ?, ?, ?, '', ?, ?, NOW(), NOW())", [title, start, end, ...times, T1, a.neo_id, a.neo_name])).insertId;
const rest = async (kind: string, day: string, status: string) => {
  const { insertId } = await exec("INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())", [a.neo_id, a.neo_name, T1, kind, day, day, status]);
  await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES (?, ?, 4)", [insertId, day]);
};
const show = async (me: Member, q: Record<string, string>) => renderToStaticMarkup(await CalendarTab({ me, q }));
/** 휴대폰 목록의 날짜마다 나오는 줄 */
const sections = (html: string) => new Map([...html.slice(html.indexOf('class="cal-list')).matchAll(/<section id="d-([\d-]+)">([\s\S]*?)<\/section>/g)].map((m) => [m[1], m[2]]));
const line = (html: string, day: string, title: string) => (sections(html).get(day) ?? "").split(/(?=<(?:a|div)[^>]*class="r)/).find((x) => x.includes(title)) ?? "";

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  for (const m of [a, b]) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, '', 1)", [m.neo_id, m.neo_name, m.neo_subteam]);
});
afterAll(async () => { if (up) await clean(); await pool().end(); });

describe("등록한 사람이 팀을 옮긴 일정(1-1 점검 35번)", () => {
  it("등록한 사람에게는 수정 창이 열리고, 다른 팀에는 삭제됐다고 하지 않고 볼 권한이 없다고 알린다", async (t) => {
    if (!up) return t.skip();
    const id = String(await add("__t옮김", "2031-06-10"));
    const mine = await show(moved, { ym: "2031-06", open: id });
    expect(mine).toMatch(/일정 수정[\s\S]*value="__t옮김"/);
    const other = await show(b, { ym: "2031-06", open: id });
    expect(other).toContain("이 일정을 볼 권한이 없습니다.");
    expect(other).not.toContain("이미 삭제된 일정입니다.");
    expect(await show(b, { ym: "2031-06", open: "999999999" })).toContain("이미 삭제된 일정입니다.");
  });
});

describe("휴대폰 날짜별 목록", () => {
  it("월별에서 여러 날 일정은 시작하는 날에 기간과 함께 한 번만 나오고, 지난달부터 이어지면 1일에 나온다(36번)", async (t) => {
    if (!up) return t.skip();
    await add("__t긴것", "2031-08-05", "2031-10-04");
    await add("__t사이", "2031-08-12");
    const days = async (d: string) => [...sections(await show(a, { ym: d.slice(0, 7) }))].filter(([, s]) => s.includes("__t긴것")).map(([k]) => k);
    expect([await days("2031-08-20"), await days("2031-09-20"), await days("2031-10-20")]).toEqual([["2031-08-05"], ["2031-09-01"], ["2031-10-01"]]);
    const aug = await show(a, { ym: "2031-08" });
    expect(line(aug, "2031-08-05", "__t긴것")).toContain("8월 5일~10월 4일");
    expect(line(aug, "2031-08-12", "__t사이")).not.toContain("8월 12일~");
    // 달력에서 그날을 누르면 모두 보인다: 아래 목록에 다 있으면 그리로, 빠진 것이 있으면 일별로
    expect(aug).toMatch(/class="cal-go down"[^>]*href="#d-2031-08-05"/);
    for (const d of ["2031-08-12", "2031-08-13"]) expect(aug, d).toMatch(new RegExp(`<a (?=[^>]*class="cal-go down")(?=[^>]*href="/inbox[^"]*${d})`));
    // 주별·일별은 지금처럼 날마다
    const week = [...sections(await show(a, { view: "week", d: "2031-08-12" }))].filter(([, s]) => s.includes("__t긴것"));
    expect(week).toHaveLength(7);
  });
  it("연차·재택 앞에 달력과 같은 표시가 있다: 승인 전은 점선, 승인되면 채운 네모. 글자는 더하지 않는다(38번)", async (t) => {
    if (!up) return t.skip();
    await rest("연차", "2031-07-01", "대기");
    await rest("연차", "2031-07-02", "승인");
    await rest("재택", "2031-07-03", "대기");
    const s = await show(a, { view: "week", d: "2031-07-01" }), dot = (d: string) => /<i class="([^"]*dot)"/.exec(line(s, d, "시험가"))?.[1];
    expect(["2031-07-01", "2031-07-02", "2031-07-03"].map(dot)).toEqual(["cal-leave cal-wait cal-dot", "cal-leave cal-dot", "cal-home cal-wait cal-dot"]);
    expect(line(s, "2031-07-01", "시험가").replace(/<span class="sr">[^<]*<\/span>/g, "")).not.toContain("승인 전");
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.cal-dot \{[^}]*background: var\(--mark\); \}/);
    expect(css).toMatch(/^:is\(\.cal-ev, \.cal-ev\.at, \.cal-dot\)\.cal-wait \{ background: var\(--surface\); border: var\(--ln-1\) dashed currentColor;/m);
  });
});

describe("색 안내(01-01 사용자 결정)", () => {
  const item = (o: Partial<CalItem>): CalItem => ({ key: "k", kind: "일정", title: "가", start: "2031-06-10", end: "2031-06-10", time: "", team: "", dim: false, open: null, ...o });
  const names = (l: CalItem[]) => { const { teams, kinds } = legendOf(["기획1팀", "기획2팀"], l); return [teams, kinds].map((x) => x.map(([, n]) => n)); };
  it("그려진 종류만 적고, 팀 색이 있으면 행사 대신 팀 이름을 적는다", () => {
    expect(names([])).toEqual([[], []]);
    expect(names([item({ kind: "재택" }), item({ kind: "연차", wait: true }), item({ kind: "행사" })])).toEqual([[], ["행사", "연차·휴가", "재택"]]);
    expect(names([item({ kind: "행사", dim: true })])).toEqual([[], ["다른 팀"]]);
    expect(names([item({ kind: "연차", paper: 1 })])).toEqual([[], []]);
    expect(names([item({ kind: "행사", hue: "기획2팀" }), item({ hue: "기획1팀" }), item({ kind: "공지" })])).toEqual([["기획1팀", "기획2팀"], ["추가 일정", "공지"]]);
    expect(legendOf(["기획1팀", "기획2팀"], [item({ kind: "행사", hue: "기획2팀" })]).teams).toEqual([["cal-pro cal-t2", "기획2팀"]]);
  });
  it("월별은 PC 위 줄과 휴대폰 달력 아래에 같은 안내가 나오고, 번호는 행사명과 따로 나뉜다", async (t) => {
    if (!up) return t.skip();
    await add("[31001] __t번호", "2031-11-05");
    const html = await show(a, { ym: "2031-11" }), [bar, under] = ["cal-key", "cal-key cal-under"].map((c) => html.split(`<span class="${c}">`)[1]?.match(/^(?:<span>[\s\S]*?<\/span>)+/)?.[0]);
    expect(bar).toContain('<i class="cal-add"></i>추가 일정');
    expect(under).toBe(bar);
    expect(html).toMatch(/<span class="no">\[31001\] <\/span><span class="nm">__t번호<\/span>/);
    expect(await show(a, { ym: "2031-11", view: "week", d: "2031-11-05" })).not.toContain("cal-key cal-under");
  });
});
