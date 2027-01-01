/** 캘린더 화면이 실제로 그리는 것: 팀을 옮긴 등록자의 일정, 볼 수 없는 일정의 안내. 로컬 DB 에 닿지 않으면 건너뛴다 */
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

import { CalendarTab } from "@/app/(app)/inbox/calendar";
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
const show = async (me: Member, q: Record<string, string>) => renderToStaticMarkup(await CalendarTab({ me, q }));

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
