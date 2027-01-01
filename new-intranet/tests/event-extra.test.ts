/**
 * 행사 시간과 참여 직원(sql/109, 12-30 사용자 요청): 프로젝트 저장(시간), 캘린더의 참여 직원 저장, 참여 직원에게 보이는 범위, 동시 수정·삭제, 직원 삭제·차단과 이어진 곳.
 * 저장은 화면이 부르는 동작을 그대로 부른다. 로컬 DB 에 닿지 않으면 그 묶음만 건너뛴다.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const { acting } = vi.hoisted(() => ({ acting: { m: null as unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/inbox" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", async () => {
  const { noteActing } = await import("@/lib/once");
  return { requireUser: async () => { const m = { ...(acting.m as object) }; noteActing(m as never); return m; } };
});

import { removeEvent, saveEvent, saveProjectMembers } from "@/app/(app)/inbox/actions";
import { removeProject, saveProject } from "@/app/(app)/projects/actions";
import { applySchema } from "@/lib/schema";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { overnightEnd, readTimes } from "@/lib/eventTime";
import { newOnceToken } from "@/lib/onceToken";
import { calVer, getCalProject, getEvent, listCalendar, memberVer } from "@/lib/repo/calendar";
import { memberPicks, membersOf, PROJECT_MEMBER, projectTimes, saveMembers, CAL_MEMBER } from "@/lib/repo/eventExtra";
import { idsWithRecords } from "@/lib/repo/members";
import { eventTimesOf, getProject, projectDeleteMessage, projectDeleteSeen, PROJECT_VER } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

type Vals = Record<string, string | number | string[]>;
const form = (o: Vals) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, String(x));
  return f;
};

describe("시간 칸", () => {
  const read = (start_time: string, end_time: string, oneDay = true) => { try { return readTimes(form({ start_time, end_time }), oneDay, "행사 "); } catch (e) { return (e as Error).message; } };
  it("하루짜리는 거꾸로 된 시간을 막고, 여러 날이면 받는다. 종료 시간만은 받지 않는다", () => {
    expect(read("09:00", "18:00")).toEqual({ start_time: "09:00", end_time: "18:00" });
    expect(read("", "")).toEqual({ start_time: "", end_time: "" });
    expect(read("22:00", "02:00", false)).toEqual({ start_time: "22:00", end_time: "02:00" });
    expect(read("22:00", "02:00")).toContain("빠릅니다");
    expect(read("", "18:00")).toContain("시작 시간을 입력");
    expect(read("24:10", "")).toContain("다시 입력");
  });
});

it("종료 시간이 더 이르면 끝나는 날은 다음 날이다: 달과 해를 넘는다. 시간이 다 차지 않았거나 이르지 않으면 정하지 않는다(1-1 점검 37번)", () => {
  expect([overnightEnd("2027-01-20", "22:00", "02:00"), overnightEnd("2027-12-31", "22:00", "00:00")]).toEqual(["2027-01-21", "2028-01-01"]);
  expect([["2027-01-20", "09:00", "18:00"], ["2027-01-20", "09:00", "09:00"], ["2027-01-20", "", "02:00"], ["2027-01-20", "22:00", ""], ["", "22:00", "02:00"]].map(([d, a, b]) => overnightEnd(d, a, b))).toEqual(["", "", "", "", ""]);
});

describe("저장", () => {
  let up = false, pro = 0;
  const T1 = "__t참1", T2 = "__t참2", FROM = "2031-05-01", TO = "2031-05-31";
  const who = (id: string, neo_subteam: string): Member => ({ neo_no: 0, neo_id: `__t_ev_${id}`, neo_name: `시험${id}`, neo_team: "", neo_subteam, neo_manager: "", neo_auth: 1, neo_mail: null });
  const a1 = who("a1", T1), a2 = who("a2", T1), b1 = who("b1", T2), b2 = who("b2", T2), adm = who("adm", "관리팀");
  const all = [a1, a2, b1, b2, adm], ME = "__t_ev_";
  const as = async (m: Member, p: (f: FormData) => Promise<unknown>, f: FormData) => {
    acting.m = m;
    const e = await p(f).catch((x: unknown) => x);
    if (e instanceof Moved) { const u = new URL(e.url, "http://x"); return { msg: u.searchParams.get("msg"), error: u.searchParams.get("error") ?? "" }; }
    if (e instanceof Error) throw e;
    return { msg: null, error: (e as { error?: string } | undefined)?.error ?? JSON.stringify(e ?? "") };
  };
  const ver = async () => verOf((await getProject(pro))!, PROJECT_VER);
  const base = { client: "__ev", projectname: "__t_ev 행사", start_date: "2031-05-10", end_date: "", quotation: "0", po_gbn: "N", common_project: "team" };
  const save = async (m: Member, o: Vals = {}) => as(m, saveProject, form({ ...base, pro_num: pro, _ver: (o._ver as string) ?? (await ver()), ...o }));
  const times = async () => eventTimesOf(await getProject(pro));
  const members = async () => (await membersOf(PROJECT_MEMBER, [pro])).get(pro)!;
  /** 캘린더의 행사 창에서 참여 직원을 저장한다 */
  const people = async (m: Member, member: string[], o: Vals = {}) => as(m, saveProjectMembers, form({ pro_num: pro, _ver: memberVer({ members: await members() }), member, view: "month", seen_day: "2031-05-01", ...o }));
  const bar = async (m: Member, key = `p${pro}`) => (await listCalendar(m, FROM, TO)).find((i) => i.key === key)!;
  const log = async (kind: string, action: string) => {
    const r = (await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE kind = ? AND action = ? AND actor_id LIKE ? ORDER BY id DESC LIMIT 1", [kind, action, likeStart(ME)]))!;
    return JSON.stringify(JSON.parse(r.detail));
  };
  const clean = async () => {
    const nums = (await rows<{ n: number }>("SELECT pro_num n FROM fone_project WHERE writeid LIKE ?", [likeStart(ME)])).map((r) => r.n);
    for (const t of ["app_project_time", "app_project_member", "fone_project"]) if (nums.length) await exec(`DELETE FROM ${t} WHERE pro_num IN (?)`, [nums]);
    await exec("DELETE FROM app_calendar_member WHERE cal_id IN (SELECT id FROM app_calendar WHERE by_id LIKE ?)", [likeStart(ME)]);
    await exec("DELETE FROM app_calendar WHERE by_id LIKE ?", [likeStart(ME)]);
    await exec("DELETE FROM app_audit_log WHERE actor_id LIKE ?", [likeStart(ME)]);
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart(ME)]);
    await exec("DELETE FROM fone_client WHERE partner_id = '__ev'");
  };
  beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); });
  beforeEach(async (ctx) => {
    if (!up) return ctx.skip();
    await clean();
    for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, '', 1)", [m.neo_id, m.neo_name, m.neo_subteam])).insertId;
    await exec("INSERT INTO fone_client (partner_id, partner_name) VALUES ('__ev', '__ev')");
    pro = (await exec("INSERT INTO fone_project (writeid, project_name, client, client_kor, subteam, project_date, project_edate, common_project) VALUES (?, '__t_ev 행사', '__ev', '__ev', ?, '2031.05.10', '2031-05-10', 'team')", [a1.neo_id, T1])).insertId;
  });
  afterAll(async () => { if (up) await clean(); await pool().end(); });

  it("행사: 우리 팀과 참여하는 다른 팀 직원에게 시간까지 또렷하게, 참여하지 않는 다른 팀에는 이름과 팀만", async () => {
    expect((await save(a1, { start_time: "09:00", end_time: "18:00" })).error).toBe("");
    expect((await people(a1, [b1.neo_id, a2.neo_id, b1.neo_id])).msg).toBe("저장했습니다.");
    expect(await times()).toEqual({ start_time: "09:00", end_time: "18:00" });
    expect(await members()).toEqual([a2.neo_id, b1.neo_id]);
    expect(await bar(a1)).toMatchObject({ time: "09:00-18:00", dim: false, open: pro });
    // 또렷하게 보이고 창도 열리지만, 프로젝트를 여는 권한과 참여 직원을 고치는 권한은 그대로 없다
    expect(await bar(b1)).toMatchObject({ time: "09:00-18:00", dim: false, open: pro, team: T1 });
    expect(await getCalProject(pro, b1)).toMatchObject({ see: false, edit: false, start_time: "09:00", members: [a2.neo_id, b1.neo_id] });
    expect(await getCalProject(pro, a2)).toMatchObject({ see: true, edit: true });
    expect(await bar(b2)).toMatchObject({ time: "", dim: true, open: null, team: T1 });
    expect(JSON.stringify(await bar(b2))).not.toContain("09:00");
    expect(await getCalProject(pro, b2)).toBeNull();
    const said = await log("project", "수정");
    for (const w of ["시험a2, 시험b1"]) expect(said).toContain(w);
    // 모두 비우면 행이 남지 않는다
    expect((await save(a1)).error).toBe("");
    expect((await people(a1, [])).msg).toBe("저장했습니다.");
    for (const t of ["app_project_time", "app_project_member"]) expect(await one(`SELECT 1 x FROM ${t} WHERE pro_num = ?`, [pro]), t).toBeUndefined();
    expect((await getProject(pro))!.event_extra).toBeNull();
  });

  it("프로젝트를 저장해도 참여 직원은 그대로다: 화면에 칸이 없고, 보내도 받지 않는다", async () => {
    await people(a1, [b1.neo_id]);
    expect((await save(a1, { start_time: "10:00", place: "새 장소", member: [b2.neo_id] })).error).toBe("");
    expect(await members()).toEqual([b1.neo_id]);
    expect(await log("project", "수정")).toContain("10:00");
    expect(readFileSync("src/app/(app)/projects/ProjectForm.tsx", "utf8")).not.toContain("참여 직원");
  });

  it("참여 직원은 그 프로젝트를 수정할 수 있는 사람만 바꾼다: 다른 팀(참여 직원이어도)과, 승인이 끝난 뒤의 담당 팀은 막는다", async () => {
    await people(a1, [b1.neo_id]);
    for (const m of [b1, b2]) expect((await people(m, [b2.neo_id])).error).toContain("권한이 없습니다");
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pro]);
    expect(await getCalProject(pro, a1)).toMatchObject({ see: true, edit: false, members: [b1.neo_id] });
    expect((await people(a1, [])).error).toContain("관리팀 승인이 끝난 프로젝트입니다");
    expect(await members()).toEqual([b1.neo_id]);
    expect((await people(adm, [b1.neo_id, a1.neo_id])).msg).toBe("저장했습니다.");
    expect(await members()).toEqual([a1.neo_id, b1.neo_id]);
  });

  it("행사일이 없거나 삭제된 프로젝트의 번호로는 창이 열리지 않고, 창을 연 사이 삭제됐으면 알린다", async () => {
    await exec("UPDATE fone_project SET project_date = '', project_edate = NULL WHERE pro_num = ?", [pro]);
    expect(await getCalProject(pro, a1)).toBeNull();
    await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
    expect(await getCalProject(pro, a1)).toBeNull();
    expect((await people(a1, [b1.neo_id])).error).toContain("삭제되었거나 볼 수 없는 행사");
    expect(await members()).toEqual([]);
  });

  it("행사 시간이 어긋나면 저장하지 않는다", async () => {
    expect((await save(a1, { end_date: "2031-05-10", start_time: "18:00", end_time: "09:00" })).error).toContain("행사 종료 시간");
    expect((await save(a1, { end_time: "09:00" })).error).toContain("행사 시작 시간");
    expect((await save(a1, { end_date: "2031-05-11", start_time: "18:00", end_time: "02:00" })).error).toBe("");
  });

  it("종료일을 비운 채 밤을 넘기면 다음 날까지로 저장한다", async () => {
    expect((await save(a1, { start_time: "22:00", end_time: "02:00" })).error).toBe("");
    expect(await bar(a1)).toMatchObject({ start: "2031-05-10", end: "2031-05-11", time: "22:00-02:00" });
  });

  it("등록할 때도 함께 저장되고, 새 프로젝트를 지우면 함께 사라지며 기록에 남는다", async () => {
    expect((await as(a1, saveProject, form({ ...base, pro_num: "", _once: newOnceToken(), projectname: "__t_ev 새 행사", start_time: "10:00" }))).error).toBe("");
    pro = (await one<{ n: number }>("SELECT MAX(pro_num) n FROM fone_project WHERE writeid = ?", [a1.neo_id]))!.n;
    expect(await times()).toEqual({ start_time: "10:00", end_time: "" });
    expect(await log("project", "추가")).toContain("10:00");
    await people(a1, [b1.neo_id]);
    const seen = async () => (await projectDeleteSeen([(await getProject(pro))!])).get(pro)!.ver;
    const old = await seen();
    await exec("INSERT INTO app_project_member (pro_num, neo_id) VALUES (?, ?)", [pro, a2.neo_id]);
    expect((await as(a1, removeProject, form({ pro_num: pro, _ver: old }))).error).toBeTruthy();
    expect((await as(a1, removeProject, form({ pro_num: pro, _ver: await seen() }))).error).toBe("");
    for (const t of ["app_project_time", "app_project_member"]) expect(await one(`SELECT 1 x FROM ${t} WHERE pro_num = ?`, [pro]), t).toBeUndefined();
    const said = await log("project", "삭제");
    for (const w of ["10:00", "시험a2, 시험b1"]) expect(said).toContain(w);
    expect(said).not.toContain("event_extra");
  });

  it("두 사람이 함께 고치면 나중 저장을 막는다: 프로젝트의 시간도, 캘린더의 참여 직원도", async () => {
    const old = await ver();
    await save(a1, { start_time: "09:00" });
    expect((await save(a2, { _ver: old, place: "늦은 저장" })).error).toBeTruthy();
    const seen = memberVer({ members: await members() }), now = await ver();
    await people(a1, [b1.neo_id]);
    expect((await people(a2, [b2.neo_id], { _ver: seen })).error).toBeTruthy();
    expect(await members()).toEqual([b1.neo_id]);
    // 참여 직원만 바뀐 것은 프로젝트 화면이 고치는 내용이 아니라, 열어 둔 프로젝트 수정은 그대로 저장된다
    expect((await save(a2, { _ver: now, start_time: "09:00", place: "이어 저장" })).error).toBe("");
    expect(await members()).toEqual([b1.neo_id]);
  });

  it("차단된 직원은 새로 고를 수 없지만, 이미 참여하던 직원은 그대로 저장되고 뺄 수도 있다", async () => {
    await people(a1, [b1.neo_id]);
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id IN (?)", [[b1.neo_id, b2.neo_id]]);
    expect((await people(a1, [b1.neo_id, b2.neo_id])).error).toContain("「시험b2」는 퇴사했거나 로그인이 차단되어");
    expect((await people(a1, [b1.neo_id, "__t_ev_none"])).error).toContain("참여 직원");
    expect((await people(a1, [b1.neo_id, a2.neo_id])).error).toBe("");
    expect(await members()).toEqual([a2.neo_id, b1.neo_id]);
    const p = await memberPicks([a2.neo_id, b1.neo_id]);
    expect(p.options.find((o) => o.value === a2.neo_id)?.label).toBe(`시험a2 · ${T1}`);
    expect(p.options.some((o) => o.value === b1.neo_id)).toBe(false);
    expect(p.gone).toEqual([{ value: b1.neo_id, label: "시험b1" }]);
    expect((await people(a1, [a2.neo_id])).error).toBe("");
    // 참여한 기록이 있는 직원은 삭제되지 않는다(로그인 차단만)
    const used = await idsWithRecords();
    expect([a2, b1].map((m) => used.has(m.neo_id))).toEqual([true, false]);
  });

  it("추가한 일정: 참여하는 다른 팀 직원은 그대로 보고 열지만 고치지 못한다. 공지로 바꾸면 비운다", async () => {
    expect((await as(a1, saveEvent, form({ title: "답사", start_date: "2031-05-12", start_time: "14:00", memo: "비밀", member: [b1.neo_id], _once: newOnceToken() }))).msg).toBe("등록했습니다.");
    const id = (await one<{ id: number }>("SELECT id FROM app_calendar WHERE by_id = ?", [a1.neo_id]))!.id;
    expect(await bar(b1, `e${id}`)).toMatchObject({ time: "14:00", dim: false, open: id, team: T1 });
    expect(await bar(b2, `e${id}`)).toMatchObject({ time: "", dim: true, open: null });
    expect(await getEvent(id, b1)).toMatchObject({ memo: "비밀", members: [b1.neo_id] });
    expect(await getEvent(id, b2)).toBeNull();
    const now = async () => calVer((await getEvent(id, adm))!);
    const send = (m: Member, _ver: string, o: Vals = {}) => as(m, saveEvent, form({ id, _ver, kind: "일정", title: "답사", start_date: "2031-05-12", start_time: "14:00", memo: "비밀", ...o }));
    expect((await send(b1, await now(), { member: [b1.neo_id] })).error).toContain("권한이 없습니다");
    const old = await now();
    expect((await send(a2, old, { member: [b1.neo_id, b2.neo_id] })).msg).toBe("저장했습니다.");
    expect((await as(a1, removeEvent, form({ id, _ver: old }))).error).toBeTruthy();
    expect(await log("calendar", "수정")).toContain("시험b1, 시험b2");
    expect((await send(adm, await now(), { kind: "공지", member: [b1.neo_id] })).msg).toBe("저장했습니다.");
    expect((await getEvent(id, adm))!.members).toEqual([]);
    await send(adm, await now(), { kind: "일정", member: [b2.neo_id] });
    expect((await as(adm, removeEvent, form({ id, _ver: await now() }))).msg).toBe("삭제했습니다.");
    expect(await one("SELECT 1 x FROM app_calendar_member WHERE cal_id = ?", [id])).toBeUndefined();
    expect(await log("calendar", "삭제")).toContain("시험b2");
  });

  it("일정: 앞 저장이 줄을 잡고 있는 사이 참여 직원만 바꿔도, 기다리던 저장과 삭제가 알아챈다", async () => {
    await as(a1, saveEvent, form({ title: "답사", start_date: "2031-05-12", member: [b1.neo_id], _once: newOnceToken() }));
    const id = (await one<{ id: number }>("SELECT id FROM app_calendar WHERE by_id = ?", [a1.neo_id]))!.id;
    const seen = calVer((await getEvent(id, adm))!);
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("SELECT id FROM app_calendar WHERE id = ? FOR UPDATE", [id]);
      const late = as(a2, saveEvent, form({ id, _ver: seen, kind: "일정", title: "늦은 저장", start_date: "2031-05-12", member: [b1.neo_id] }));
      const gone = as(a2, removeEvent, form({ id, _ver: seen }));
      await new Promise((r) => setTimeout(r, 400));
      await c.query("INSERT INTO app_calendar_member (cal_id, neo_id) VALUES (?, ?)", [id, b2.neo_id]);
      await c.commit();
      expect((await late).error).toBeTruthy();
      expect((await gone).error).toBeTruthy();
    } finally { c.release(); }
    expect(await getEvent(id, adm)).toMatchObject({ title: "답사", members: [b1.neo_id, b2.neo_id] });
    // 여는 곳이 readCommitted 를 빠뜨리면 겹칠 때가 아니라 바로 드러난다
    await expect(tx((x) => saveMembers(CAL_MEMBER, id, [], x), undefined, { notSave: true })).rejects.toThrow("readCommitted");
  });

  it("행사일이 예전 인트라넷에서 하루로 줄면 맞지 않는 종료 시간은 없는 것으로 보고, 저장도 된다", async () => {
    expect((await save(a1, { end_date: "2031-05-11", start_time: "22:00", end_time: "06:00" })).error).toBe("");
    expect((await projectTimes([pro])).get(pro)).toEqual({ start_time: "22:00", end_time: "06:00" });
    await exec("UPDATE fone_project SET project_date = '2031.05.10', project_edate = '2031-05-10' WHERE pro_num = ?", [pro]);
    expect(await times()).toMatchObject({ start_time: "22:00", end_time: "" });
    expect((await bar(a1)).time).toBe("22:00");
    expect((await save(a1, { start_time: "22:00", place: "다른 칸만" })).error).toBe("");
    const kept = async () => (await one<{ e: string | null }>("SELECT TIME_FORMAT(end_time, '%H:%i') e FROM app_project_time WHERE pro_num = ?", [pro]))!.e;
    expect(await kept()).toBe("06:00"); // 보이지 않던 값을 말없이 지우지 않는다
    expect((await save(a1, { start_time: "21:00" })).error).toBe("");
    expect(await kept()).toBeNull();
  });

  it("프로젝트 삭제 확인 글에 행사 시간과 참여 직원 수가 나온다", async () => {
    await save(a1, { start_time: "09:00" });
    await people(a1, [b1.neo_id, a2.neo_id]);
    const msg = projectDeleteMessage((await projectDeleteSeen([(await getProject(pro))!])).get(pro)!);
    expect(msg).toContain("행사 시간");
    expect(msg).toContain("참여 직원 2명");
  });

  it("같은 등록을 두 번 보낼 때 참여 직원을 고른 차례만 다르면 같은 전송으로 본다", async () => {
    const _once = newOnceToken(), send = (member: string[]) => as(a1, saveEvent, form({ title: "답사", start_date: "2031-05-12", member, _once }));
    expect((await send([b1.neo_id, b2.neo_id])).msg).toBe("등록했습니다.");
    expect((await send([b2.neo_id, b1.neo_id])).msg).toContain("한 번만 저장했습니다. ");
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM app_calendar WHERE by_id = ?", [a1.neo_id]))!.n).toBe(1);
  });

  it("서로를 참여 직원으로 고르며 동시에 저장해도 막히지 않는다", async () => {
    const send = (m: Member, other: Member) => as(m, saveEvent, form({ title: `답사 ${m.neo_name}`, start_date: "2031-05-12", member: [other.neo_id], _once: newOnceToken() }));
    // 동작은 누른 사람을 부르는 순간에 읽으므로 한 사람씩 시작하고 함께 기다린다
    const first = send(b1, a1);
    const got = await Promise.all([first, send(a1, b1)]);
    expect(got.map((r) => r.msg)).toEqual(["등록했습니다.", "등록했습니다."]);
  });
});
