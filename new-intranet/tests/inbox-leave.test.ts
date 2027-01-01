/**
 * 결재 대기의 「연차·휴가」 묶음: 결재할 사람에게만, 남은 연차와 같은 날 일정과 함께. 메뉴·탭 건수도 같은 수다.
 * 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ on: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules"), real = await orig<typeof import("@/lib/settings")>();
  const inMenuLock: typeof real.inMenuLock = (menu, fn, first) => real.inMenuLock(menu, (c) => fn(c, h.on), first);
  return { ...real, inMenuLock, getSettings: async () => ({ ...DEFAULTS, leaveOn: h.on }) };
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LeaveSection } from "@/app/(app)/inbox/parts";
import { DEFAULTS } from "@/lib/settingsRules";
import { loadInbox } from "@/app/(app)/inbox/load";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, pool } from "@/lib/db";
import { DAY } from "@/lib/leaveRules";
import { awaitingCount } from "@/lib/repo/awaiting";
import { approveLeave, getLeave, LEAVE_STALE, leaveVer } from "@/lib/repo/leave";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

midYear();
const T = "__t대기팀", T2 = "__t다른팀";
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: `__t_il_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const staff = who("a", T), mate = who("b", T), lead = who("lead", T, T), lead2 = who("lead2", T, T), other = who("o", T2), otherLead = who("ol", T2, T2), adm = who("adm", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
const all = [staff, mate, lead, lead2, other, otherLead, adm, ceo];
const day = addDaysIso(kstTodayIso(), 10), y = kstTodayIso().slice(0, 4);
let up = false;
const clean = async () => {
  await exec("DELETE FROM app_leave_day WHERE request_id IN (SELECT id FROM app_leave_request WHERE neo_id LIKE ?)", [likeStart("__t_il_")]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_il_")]);
  await exec("DELETE FROM app_calendar WHERE title LIKE ?", [likeStart("__t_il_")]);
};
const leave = async (m: Member, kind: string, q: number, status = "대기", leadDone = false) => {
  const { insertId } = await exec("INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, reason, late, status, lead_id, lead_name, lead_at, created_at, updated_at) VALUES (?,?,?,?,?,?,'',0,?,?,?,?,NOW(),NOW())",
    [m.neo_id, m.neo_name, m.neo_subteam, kind, day, day, status, leadDone ? lead.neo_id : null, leadDone ? "lead" : null, leadDone ? `${day} 09:00:00` : null]);
  await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES (?,?,?)", [insertId, day, q]);
  return insertId;
};
const plan = (team: string, title: string, kind = "일정") =>
  exec("INSERT INTO app_calendar (kind, title, start_date, end_date, team, memo, by_id, by_name, created_at, updated_at) VALUES (?,?,?,?,?,'','x','x',NOW(),NOW())", [kind, `__t_il_${title}`, day, day, team]);
let ids: Record<string, number> = {};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  for (const m of all) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,'',?,?,1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager]);
  await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, by_id, by_name, updated_at) VALUES (?, '2020-01-02', ?, 'x', 'x', NOW())", [staff.neo_id, `${y}-01-01`]);
  await exec("INSERT INTO app_leave_lot (neo_id, kind, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '추가', ?, ?, ?, 'x', 'x', 'x', NOW())", [staff.neo_id, `${y}-01-01`, `${Number(y) + 1}-12-31`, 5 * DAY]);
  ids = { year: await leave(staff, "연차", DAY), home: await leave(mate, "재택", DAY), ceo: await leave(other, "연차", DAY, "대기", true) };
  await plan(T, "우리"); await plan(T2, "남의"); await plan(T, "쉼", "휴일");
});
afterAll(async () => { if (up) await clean(); await pool().end(); });
const titles = (x: { near: { title: string }[] }) => x.near.map((i) => i.title).filter((t) => t.startsWith("__t_il_"));

describe("결재 대기의 연차·휴가", () => {
  it("팀장에게 자기 팀 신청만, 남은 연차와 우리 팀의 같은 날 일정과 함께 보인다", async (t) => {
    if (!up) return t.skip();
    const { leaves } = await loadInbox(lead);
    expect(leaves.map((x) => [x.r.id, x.r.turn, x.left])).toEqual([[ids.year, "팀장", 4 * DAY], [ids.home, "팀장", null]]);
    expect(titles(leaves[0])).toEqual(["__t_il_우리"]);
    expect(await awaitingCount(lead)).toBe(2);
  });
  it("같은 날 일정은 캘린더와 같은 색·모양이고, 아직 승인되지 않은 연차에는 「승인 전」을 적는다", async (t) => {
    if (!up) return t.skip();
    const box = await loadInbox(lead), html = renderToStaticMarkup(createElement(LeaveSection, { st: DEFAULTS, box, sc: { sort: null } } as never));
    expect(html).toMatch(/<i class="cal-home cal-wait[^"]*cal-dot"><\/i>b 재택 [\d.]+ 승인 전</);
    expect(html).toMatch(/<i class="cal-add[^"]*cal-dot"><\/i>__t_il_우리 [\d.]+</);
  });
  it("대표에게는 팀장이 승인한 것이, 신청자 팀의 일정만과 함께 보인다", async (t) => {
    if (!up) return t.skip();
    const mine = (await loadInbox(ceo)).leaves.filter((x) => x.r.neo_id.startsWith("__t_il_"));
    expect(mine.map((x) => x.r.id)).toEqual([ids.ceo]);
    expect(titles(mine[0])).toEqual(["__t_il_남의"]);
  });
  it("신청자·관리팀에게는 없고, 메뉴를 닫으면 팀장에게도 없다", async (t) => {
    if (!up) return t.skip();
    for (const m of [staff, adm]) expect((await loadInbox(m)).leaves).toEqual([]);
    h.on = false;
    expect([(await loadInbox(lead)).leaves, await awaitingCount(lead)]).toEqual([[], 0]);
    h.on = true;
  });
  it("두 팀장이 같은 신청을 함께 승인하면 한 번만 되고, 늦은 사람에게 바뀌었다고 알린다", async (t) => {
    if (!up) return t.skip();
    const ver = leaveVer((await getLeave(ids.year))!), log = async () => {};
    const got = await Promise.allSettled([approveLeave(lead, ids.year, ver, log), approveLeave(lead2, ids.year, ver, log)]);
    expect(got.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((got.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toBe(LEAVE_STALE);
    expect((await loadInbox(lead)).leaves.map((x) => x.r.id)).toEqual([ids.home]);
  });
});
