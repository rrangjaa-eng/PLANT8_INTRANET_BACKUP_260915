/**
 * 캘린더(12-30 사용자 요청): 공휴일 계산, 누가 무엇을 보고 고치는지, 저장·동시 수정·삭제, 프로젝트·팀 이름·전환과 이어진 곳.
 * 저장 시험은 화면이 부르는 동작을 그대로 부른다. 로컬 DB 에 닿지 않으면 그 묶음만 건너뛴다.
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

import { removeEvent, saveEvent } from "@/app/(app)/inbox/actions";
import { holidaysOf } from "@/lib/holidays";
import { addMonth, calKinds, editsEvent, monthOf, placeWeek, seesEvent, timeOnDay, weeksOf, type CalOwner } from "@/lib/calendarRules";
import { calVer, eventProjects, getEvent, linkedProject, listCalendar, unlinkProject, type CalEvent } from "@/lib/repo/calendar";
import { renameSubteam } from "@/lib/repo/members";
import { getProject, projectDeleteSeen } from "@/lib/repo/projects";
import { removeProject } from "@/app/(app)/projects/actions";
import { listAudit } from "@/lib/audit";
import { parseDetail } from "@/lib/auditLabels";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { newOnceToken } from "@/lib/onceToken";
import { applySchema } from "@/lib/schema";
import { getSettings } from "@/lib/settings";
import type { Member } from "@/lib/roles";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";


const T1 = "__t캘1", T2 = "__t캘2", T3 = "__t캘3";
const who = (neo_id: string, neo_subteam: string): Member => ({ neo_no: 0, neo_id, neo_name: neo_id.slice(4), neo_team: "", neo_subteam, neo_manager: "", neo_auth: 1, neo_mail: null });
const a1 = who("__t_cal_a1", T1), a2 = who("__t_cal_a2", T1), b1 = who("__t_cal_b1", T2), adm = who("__t_cal_adm", "관리팀"), ceo = who("__t_cal_ceo", "대표");
const all = [a1, a2, b1, adm, ceo];

describe("여러 날 일정의 시간", () => {
  it("첫날은 시작, 마지막 날은 종료, 사이의 날은 비우고, 하루짜리는 그대로", () => {
    const on = (time: string, end = "2031-03-12") => ["2031-03-10", "2031-03-11", "2031-03-12"].map((d) => timeOnDay({ start: "2031-03-10", end, time }, d));
    expect(on("22:00-06:00")).toEqual(["22:00 시작", "", "06:00 종료"]);
    expect(on("22:00")).toEqual(["22:00 시작", "", ""]);
    expect(on("")).toEqual(["", "", ""]);
    expect(on("09:00-18:00", "2031-03-10")[0]).toBe("09:00-18:00");
  });
});

describe("공휴일과 대체공휴일", () => {
  const list = (y: number) => [...holidaysOf(y)].sort().map(([d, n]) => `${d.slice(5)} ${n}`);
  it("2026년", () => expect(list(2026)).toEqual([
    "01-01 신정", "02-16 설날 연휴", "02-17 설날", "02-18 설날 연휴", "03-01 삼일절", "03-02 대체공휴일", "05-01 노동절", "05-05 어린이날",
    "05-24 부처님오신날", "05-25 대체공휴일", "06-06 현충일", "07-17 제헌절", "08-15 광복절", "08-17 대체공휴일", "09-24 추석 연휴", "09-25 추석", "09-26 추석 연휴",
    "10-03 개천절", "10-05 대체공휴일", "10-09 한글날", "12-25 성탄절"]));
  it("2027년", () => expect(list(2027)).toEqual([
    "01-01 신정", "02-06 설날 연휴", "02-07 설날", "02-08 설날 연휴", "02-09 대체공휴일", "03-01 삼일절", "05-01 노동절", "05-03 대체공휴일", "05-05 어린이날",
    "05-13 부처님오신날", "06-06 현충일", "07-17 제헌절", "07-19 대체공휴일", "08-15 광복절", "08-16 대체공휴일", "09-14 추석 연휴", "09-15 추석", "09-16 추석 연휴",
    "10-03 개천절", "10-04 대체공휴일", "10-09 한글날", "10-11 대체공휴일", "12-25 성탄절", "12-27 대체공휴일"]));
  it("공휴일끼리 겹친 해와 먼 해의 음력", () => {
    const y28 = holidaysOf(2028);
    expect([y28.get("2028-01-27"), y28.get("2028-05-02"), y28.get("2028-10-05")]).toEqual(["설날", "부처님오신날", "대체공휴일"]);
    expect(y28.get("2028-10-03")?.split("·").sort()).toEqual(["개천절", "추석"]);
    for (const [d, n] of [["2030-02-03", "설날"], ["2030-05-09", "부처님오신날"], ["2030-09-12", "추석"], ["2036-01-28", "설날"], ["2036-05-03", "부처님오신날"], ["2036-10-04", "추석"]])
      expect(holidaysOf(Number(d.slice(0, 4))).get(d), d).toBe(n);
  });
  it("법이 바뀌기 전 해에는 그때 규칙대로", () => {
    expect([...holidaysOf(2025).keys()]).not.toContain("2025-07-17");
    expect(holidaysOf(2025).get("2025-05-06")).toBe("대체공휴일"); // 어린이날과 부처님오신날이 겹친 해
    expect(holidaysOf(2022).get("2022-12-26")).toBeUndefined();
  });
});

describe("달력 모양", () => {
  it("일요일부터 그 달이 모두 들어간다", () => {
    const w = weeksOf("2026-12");
    expect([w[0][0], w.at(-1)?.[6], w.length]).toEqual(["2026-11-29", "2027-01-02", 5]);
    expect(weeksOf("2026-02").length).toBe(4);
  });
  it("달 넘기기와 잘못된 주소", () => {
    expect([addMonth("2026-12", 1), addMonth("2026-01", -1)]).toEqual(["2027-01", "2025-12"]);
    for (const v of [undefined, "2026-13", "9999-01", "x"]) expect(monthOf(v, "2026-12-30")).toBe("2026-12");
  });
  it("겹치는 일정은 다른 줄, 주를 넘는 일정은 그 주에서 잘린다", () => {
    const w = weeksOf("2026-12")[1]; // 12-06 ~ 12-12
    const got = placeWeek(w, [{ start: "2026-12-01", end: "2026-12-07" }, { start: "2026-12-07", end: "2026-12-20" }, { start: "2026-12-08", end: "2026-12-08" }, { start: "2026-12-13", end: "2026-12-13" }]);
    expect(got.map(({ from, to, row }) => [from, to, row])).toEqual([[1, 6, 0], [0, 1, 1], [2, 2, 1]]);
  });
});

describe("누가 무엇을 하는가", () => {
  const e = (kind: CalOwner["kind"], team = T1): CalOwner => ({ kind, team, by_id: a1.neo_id });
  it("추가: 공지는 관리팀·대표, 휴일은 관리팀", () => expect([a1, adm, ceo].map((m) => calKinds(m).join())).toEqual(["일정", "일정,공지,휴일", "일정,공지"]));
  it("일정: 같은 팀 모두와 관리팀이 고치고, 대표는 보기만", () => {
    expect([a1, a2, b1, adm, ceo].map((m) => editsEvent(m, e("일정")))).toEqual([true, true, false, true, false]);
    expect([a1, a2, b1, adm, ceo].map((m) => seesEvent(m, e("일정")))).toEqual([true, true, false, true, true]);
  });
  it("공지·휴일: 모두 보고, 기획팀은 못 고친다", () => {
    for (const k of ["공지", "휴일"] as const) expect(all.every((m) => seesEvent(m, e(k, "관리팀")))).toBe(true);
    expect([a1, adm, ceo].map((m) => editsEvent(m, e("공지", "관리팀")))).toEqual([false, true, true]);
    expect([a1, adm, ceo].map((m) => editsEvent(m, e("휴일", "관리팀")))).toEqual([false, true, false]);
  });
  it("일정을 등록한 사람은 팀을 옮겨도 보고 고친다. 옮긴 팀의 다른 사람은 아니다(1-1 점검 35번)", () => {
    const moved = { ...a1, neo_subteam: T2 };
    expect([moved, b1].map((m) => [seesEvent(m, e("일정")), editsEvent(m, e("일정"))])).toEqual([[true, true], [false, false]]);
    expect(editsEvent({ ...moved, neo_id: " __T_CAL_A1" }, e("공지"))).toBe(false);
  });
  it("팀이 없는 사람끼리는 같은 팀이 아니다", () => {
    const x = who("x", ""), y = who("y", "");
    expect([x, y].map((m) => seesEvent(m, { kind: "일정", team: "", by_id: "X " }))).toEqual([true, false]);
  });
});

describe("저장", () => {
  let up = false;
  let [p1, p2, pc] = [0, 0, 0];
  const FROM = "2031-03-01", TO = "2031-03-31";
  const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
  /** 동작을 부르고 { msg, error, path } 를 돌려준다 */
  const as = async (m: Member, p: (f: FormData) => Promise<unknown>, f: FormData) => {
    acting.m = m;
    const e = await p(f).catch((x: unknown) => x);
    if (e instanceof Moved) { const u = new URL(e.url, "http://x"); return { msg: u.searchParams.get("msg"), error: u.searchParams.get("error"), path: e.url }; }
    if (e instanceof Error) throw e;
    return { msg: null, error: JSON.stringify(e ?? ""), path: "" };
  };
  const add = async (m: Member, o: Record<string, string | number> = {}) => as(m, saveEvent, form({ title: "답사", start_date: "2031-03-10", _once: newOnceToken(), ...o }));
  const mine = () => rows<CalEvent & { n: number }>("SELECT id FROM app_calendar WHERE by_id LIKE ? ORDER BY id", [likeStart("__t_cal_")]);
  const last = async () => Number((await mine()).at(-1)?.id ?? 0);
  const get = async (id: number) => (await getEvent(id, adm))!;
  const edit = async (m: Member, id: number, o: Record<string, string | number> = {}, ver?: string) => {
    const e = await get(id);
    return as(m, saveEvent, form({ id, _ver: ver ?? calVer(e), kind: e.kind, title: e.title, start_date: e.start_date, end_date: e.end_date, start_time: e.start_time, end_time: e.end_time, pro_num: e.pro_num ?? "", memo: e.memo, ...o }));
  };
  const clean = async () => {
    await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart("__t_cal_")]);
    await exec("DELETE FROM app_leave_request WHERE neo_id LIKE ?", [likeStart("__t_cal_")]);
    await exec("DELETE FROM app_calendar WHERE by_id LIKE ?", [likeStart("__t_cal_")]);
    await exec("DELETE FROM app_audit_log WHERE actor_id LIKE ?", [likeStart("__t_cal_")]);
    await exec("DELETE FROM fone_project WHERE writeid LIKE ?", [likeStart("__t_cal_")]);
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__t_cal_")]);
  };
  const project = async (name: string, team: string, date: string, common = "team") =>
    (await exec("INSERT INTO fone_project (writeid, project_name, subteam, project_date, project_edate, common_project) VALUES (?, ?, ?, ?, '2031-03-05', ?)", [a1.neo_id, name, team, date, common])).insertId;
  beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); });
  beforeEach(async (ctx) => {
    if (!up) return ctx.skip();
    await clean();
    for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, '', 1)", [m.neo_id, m.neo_name, m.neo_subteam])).insertId;
    p1 = await project("__t행사1", T1, "2031.03.05");
    p2 = await project("__t행사2", T2, "2031.02.27~2031.03.02");
    pc = await project("__t공통", T2, "2031.03.20", "common");
  });
  afterAll(async () => { if (up) await clean(); await pool().end(); });

  it("행사일은 프로젝트에서 그대로 읽는다: 고치면 옮겨 가고, 달을 넘는 행사도 보인다", async () => {
    const see = async (m: Member) => (await listCalendar(m, FROM, TO)).filter((i) => i.title.startsWith("__t")).map((i) => [i.title, i.start, i.end, i.team, i.dim, i.open]);
    expect(await see(a1)).toEqual([
      ["__t행사2", "2031-02-27", "2031-03-02", T2, true, null],
      ["__t행사1", "2031-03-05", "2031-03-05", "", false, p1],
      ["__t공통", "2031-03-20", "2031-03-20", T2, false, pc],
    ]);
    expect((await see(ceo)).every((x) => x[4] === false && x[5] !== null)).toBe(true);
    await exec("UPDATE fone_project SET project_date = '2031.04.05' WHERE pro_num = ?", [p1]);
    expect((await see(a1)).map((x) => x[0])).not.toContain("__t행사1");
    // 0 을 채우지 않은 기간과, 끝이 앞서게 잘못 적힌 기간(시작일 하루로 본다)
    for (const [d, start, end] of [["2031.3.7-2031.3.9", "2031-03-07", "2031-03-09"], ["2031.03.12-2031.03.02", "2031-03-12", "2031-03-12"]]) {
      await exec("UPDATE fone_project SET project_date = ? WHERE pro_num = ?", [d, p1]);
      expect((await see(a1)).find((x) => x[0] === "__t행사1")?.slice(1, 3), d).toEqual([start, end]);
    }
  });

  it("추가한 일정은 우리 팀에 그대로, 다른 팀에는 이름과 팀만 흐리게. 번호를 알아도 열리지 않는다", async () => {
    expect((await add(a1, { start_time: "14:00", end_time: "16:30", pro_num: p1, memo: "비밀 메모" })).msg).toBe("등록했습니다.");
    const id = await last();
    const at = async (m: Member) => (await listCalendar(m, FROM, TO)).find((i) => i.key === `e${id}`);
    expect(await at(a2)).toMatchObject({ title: "답사", start: "2031-03-10", end: "2031-03-10", time: "14:00-16:30", team: "", dim: false, open: id });
    const other = await at(b1);
    expect(other).toMatchObject({ title: "답사", team: T1, dim: true, open: null, time: "" });
    expect(JSON.stringify(other)).not.toContain("비밀");
    expect(await getEvent(id, b1)).toBeNull();
    expect(await getEvent(id, ceo)).toMatchObject({ memo: "비밀 메모", pro_num: p1 });
  });

  it("팀 색을 고를 팀은 관리팀·대표에게만, 행사와 추가 일정에만 보내고 우리 팀 행사에도 팀 이름을 적는다", async () => {
    await add(a1); const mine = await last(); await add(adm, { kind: "공지", title: "알림" }); const note = await last();
    await add(adm, { pro_num: p1 }); const linked = await last(); // 관리팀이 다른 팀 행사에 붙인 일정도 옆에 적히는 이름과 같은 관리팀 색
    const own = await project("__t관리팀행사", "관리팀", "2031.03.21");
    const at = async (m: Member) => { const l = await listCalendar(m, FROM, TO); return [`p${pc}`, `p${own}`, `e${mine}`, `e${linked}`, `e${note}`].map((k) => l.find((i) => i.key === k)).map((i) => [i?.hue, i?.team]); };
    for (const m of [adm, ceo]) expect(await at(m), m.neo_id).toEqual([[T2, T2], ["관리팀", "관리팀"], [T1, T1], ["관리팀", "관리팀"], [undefined, ""]]);
    expect(await at(a1)).toEqual([[undefined, T2], [undefined, "관리팀"], [undefined, ""], [undefined, "관리팀"], [undefined, ""]]);
    await exec("DELETE FROM fone_project WHERE pro_num = ?", [own]);
  });

  it("추가한 일정의 제목 앞에 관련 행사의 번호가 보인다. 제목에는 저장하지 않고, 다른 팀에는 알리지 않는다", async () => {
    await exec("UPDATE fone_project SET project_name = '[31001]__t행사1' WHERE pro_num = ?", [p1]);
    await exec("UPDATE fone_project SET project_name = '[31002] __t공통' WHERE pro_num = ?", [pc]);
    await add(a1, { pro_num: p1 }); const e1 = await last();
    await add(a1, { pro_num: pc, title: "답사2" }); const e2 = await last();
    await add(adm, { kind: "공지", pro_num: p1, title: "알림" }); const note = await last();
    const at = async (m: Member, id: number) => (await listCalendar(m, FROM, TO)).find((x) => x.key === `e${id}`)?.title;
    expect([await at(a2, e1), await at(adm, e1), await at(ceo, e2)]).toEqual(["[31001] 답사", "[31001] 답사", "[31002] 답사2"]);
    expect([await at(b1, e1), await at(a1, note)]).toEqual(["답사", "알림"]);
    expect((await get(e1)).title).toBe("답사");
    // 직접 적어 둔 같은 번호는 두 번 적지 않는다
    await edit(a1, e1, { title: "[31001] 답사" });
    expect(await at(a1, e1)).toBe("[31001] 답사");
    // 볼 수 없게 된 행사: 캘린더에 이름이 보일 때만 번호를 적는다
    await edit(a1, e1, { title: "답사" });
    await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [T2, p1]);
    expect(await at(a1, e1)).toBe("[31001] 답사");
    await exec("UPDATE fone_project SET project_date = '' WHERE pro_num = ?", [p1]);
    expect(await at(a1, e1)).toBe("답사");
    // 번호가 없는 행사로 바꾸거나 연결을 풀면 제목만
    await edit(adm, e2, { pro_num: p2 });
    expect(await at(adm, e2)).toBe("답사2");
    await edit(adm, e2, { pro_num: "" });
    expect(await at(adm, e2)).toBe("답사2");
  });

  describe("연차·재택·휴가", () => {
    const boss: Member = { ...who("__t_cal_lead", T1), neo_manager: T1 };
    const ask = async (kind: string, status: string, a = "2031-03-11", b = a, start_time: string | null = null) => {
      const id = (await exec("INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, start_time, reason, status, end_reason, created_at, updated_at) VALUES (?, '예전 이름', ?, ?, ?, ?, ?, '비밀 사유', ?, ?, NOW(), NOW())",
        [a1.neo_id, T1, kind, a, b, start_time, status, status === "반려" ? "일정 겹침" : ""])).insertId;
      // 저장된 신청에는 쉬는 날이 늘 있다(모두 휴일이 된 신청은 달력에 그리지 않는다: 27번)
      await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES ?", [(a === b ? [a] : [a, b]).map((d) => [id, d, 4])]);
      return id;
    };
    const see = async (m: Member) => (await listCalendar(m, FROM, TO)).filter((i) => i.kind === "연차" || i.kind === "재택");
    const menu = async (on: boolean) => { const st = await getSettings(); globalThis.__plant8Settings = { at: Date.now(), value: { ...st, leaveOn: on } }; };
    beforeEach(() => menu(true));
    afterAll(() => { globalThis.__plant8Settings = undefined; });

    it("본인·팀장·관리팀·대표는 열 수 있고, 같은 팀은 이름과 구분만, 다른 팀은 받지 않는다", async () => {
      const id = await ask("연차", "대기", "2031-03-11", "2031-03-12");
      const base = { key: `leave-${id}`, title: "cal_a1 연차", start: "2031-03-11", end: "2031-03-12", time: "", dim: false, wait: true };
      for (const m of [a1, boss]) expect(await see(m), m.neo_id).toMatchObject([{ ...base, team: "", open: id }]);
      for (const m of [adm, ceo]) expect(await see(m), m.neo_id).toMatchObject([{ ...base, team: T1, open: id }]);
      expect(await see(a2)).toMatchObject([{ ...base, team: "", open: null }]);
      expect(await see(b1)).toEqual([]);
      expect(await see(who("__t_cal_none", ""))).toEqual([]);
    });
    it("사유와 병가·경조 여부는 누구에게도 보내지 않는다", async () => {
      for (const k of ["병가", "경조휴가", "기타휴가"]) await ask(k, "승인");
      for (const m of [a1, a2, adm]) {
        const list = await see(m);
        expect(list.map((i) => i.title)).toEqual(Array(3).fill("cal_a1 휴가"));
        expect(JSON.stringify(list)).not.toMatch(/비밀|병가|경조|기타/);
      }
    });
    it("승인되면 승인 전 표시가 없어지고, 반려·취소하면 사라진다. 반반차는 시간이 있다", async () => {
      await ask("재택", "승인");
      await ask("반반차", "대기", "2031-03-12", "2031-03-12", "16:00");
      await ask("오전 반차", "승인", "2031-03-13");
      await ask("연차", "반려", "2031-03-14");
      await ask("연차", "취소", "2031-03-17");
      expect((await see(a2)).map((i) => [i.title, i.time, i.wait])).toEqual([["cal_a1 재택", "", false], ["cal_a1 반반차", "16:00-18:00", true], ["cal_a1 오전 반차", "", false]]);
      // 재택은 근무하는 날이라 쉬는 날과 나눈다(색이 다르다)
      expect((await see(a2)).map((i) => i.kind)).toEqual(["재택", "연차", "연차"]);
    });
    it("연차 메뉴가 닫혀 있으면 보이지 않는다", async () => {
      await ask("연차", "승인");
      await menu(false);
      expect(await see(a1)).toEqual([]);
    });
  });

  it("공지와 휴일은 모든 팀에 그대로 보이고, 자격 없는 사람은 등록하지 못한다", async () => {
    expect((await add(ceo, { kind: "공지", title: "전체 회의" })).msg).toBe("등록했습니다.");
    // 휴일은 시간·관련 행사를 받지 않는다
    expect((await add(adm, { kind: "휴일", title: "창립기념일", start_time: "10:00", pro_num: p1 })).msg).toBe("등록했습니다.");
    expect(await get(await last())).toMatchObject({ kind: "휴일", start_time: "", pro_num: null });
    const got = (await listCalendar(b1, FROM, TO)).filter((i) => ["공지", "휴일"].includes(i.kind));
    expect(got.map((i) => [i.title, i.dim, i.open !== null])).toEqual(expect.arrayContaining([["전체 회의", false, true], ["창립기념일", false, true]]));
    const n = (await mine()).length;
    expect((await add(a1, { kind: "공지" })).error).toContain("관리팀·대표만");
    expect((await add(ceo, { kind: "휴일" })).error).toContain("관리팀만");
    expect((await mine()).length).toBe(n);
  });

  it("수정: 같은 팀은 되고 다른 팀·대표는 안 된다. 일정을 공지로 바꾸는 것도 자격을 본다", async () => {
    await add(a1);
    const id = await last();
    expect((await edit(a2, id, { title: "답사 변경", end_date: "2031-03-12" })).msg).toBe("저장했습니다.");
    expect(await get(id)).toMatchObject({ title: "답사 변경", end_date: "2031-03-12", team: T1, by_id: a1.neo_id });
    for (const m of [b1, ceo]) expect((await edit(m, id, { title: "남의 것" })).error).toContain("권한이 없습니다");
    expect((await edit(a1, id, { kind: "공지" })).error).toContain("관리팀·대표만");
    expect((await edit(adm, id, { kind: "공지" })).msg).toBe("저장했습니다.");
    // 공지가 된 뒤에는 등록한 사람도 고치지 못한다
    expect((await edit(a1, id, { title: "다시" })).error).toContain("권한이 없습니다");
    expect((await get(id)).title).toBe("답사 변경");
    // 대표는 공지를 고치지만, 다른 팀 것을 「일정」으로 바꾸면 스스로 되돌릴 수 없으므로 막는다
    expect((await edit(ceo, id, { kind: "일정" })).error).toContain("변경할 수 없습니다");
    expect((await edit(ceo, id, { title: "대표 수정" })).msg).toBe("저장했습니다.");
  });

  it("두 사람이 함께 고치면 나중 저장을 막고, 그사이 고친 일정은 삭제도 막는다", async () => {
    await add(a1);
    const id = await last(), seen = calVer(await get(id));
    await edit(a1, id, { memo: "먼저" });
    expect((await edit(a2, id, { title: "나중" }, seen)).error).toBeTruthy();
    expect((await as(a2, removeEvent, form({ id, _ver: seen }))).error).toBeTruthy();
    expect(await get(id)).toMatchObject({ title: "답사", memo: "먼저" });
    expect((await as(b1, removeEvent, form({ id, _ver: calVer(await get(id)) }))).error).toContain("권한이 없습니다");
    expect((await as(a2, removeEvent, form({ id, _ver: calVer(await get(id)) }))).msg).toBe("삭제했습니다.");
    expect((await as(a2, removeEvent, form({ id, _ver: seen }))).msg).toContain("이미 삭제된");
    expect((await as(a2, saveEvent, form({ id, _ver: seen, title: "없음", start_date: "2031-03-10" }))).error).toContain("이미 삭제된");
  });

  it("같은 창을 두 번 보내면 한 건만 남는다", async () => {
    const f = { title: "한 번", start_date: "2031-03-10", _once: newOnceToken() };
    await add(a1, f); await add(a1, f);
    expect((await mine()).length).toBe(1);
  });

  it("추가·수정·삭제가 변경 기록에 남고, 지운 것의 내용도 남는다", async () => {
    await add(a1, { memo: "준비", pro_num: p1 });
    const id = await last();
    await edit(a2, id, { memo: "변경" });
    await as(a2, removeEvent, form({ id, _ver: calVer(await get(id)) }));
    const log = await rows<{ action: string; pro_num: number; actor_id: string; detail: string }>("SELECT action, pro_num, actor_id, detail FROM app_audit_log WHERE kind = 'calendar' AND target_num = ? ORDER BY id", [id]);
    expect(log.map((r) => [r.action, r.pro_num, r.actor_id])).toEqual([["추가", p1, a1.neo_id], ["수정", p1, a2.neo_id], ["삭제", p1, a2.neo_id]]);
    expect(JSON.stringify(parseDetail(log[2].detail))).toContain("변경");
    expect(JSON.stringify(parseDetail(log[2].detail))).toContain("__t행사1");
  });

  it("관련 행사를 바꾸거나 프로젝트를 지우면, 떠난 행사의 기록에서도 찾힌다", async () => {
    await add(adm, { pro_num: p1 });
    const id = await last();
    await edit(adm, id, { pro_num: p2 });
    const of = async (pro: number) => (await listAudit({ pro }, 0, 100)).list.filter((r) => r.kind === "calendar" && r.target_num === id).map((r) => r.action).sort();
    expect(await of(p1)).toEqual(["수정", "추가"]);
    expect(await of(p2)).toEqual(["수정"]);
    await as(adm, removeProject, form({ pro_num: p2, _ver: (await projectDeleteSeen([(await getProject(p2))!])).get(p2)!.ver }));
    expect((await get(id)).pro_num).toBeNull();
    expect(await of(p2)).toEqual(["수정", "수정"]);
  });

  it("입력값: 날짜가 거꾸로거나 시간이 어긋나면 저장하지 않는다. 종료일을 비우면 하루", async () => {
    for (const o of [{ title: " " }, { start_date: "2031-02-30" }, { end_date: "2031-03-09" }, { end_time: "10:00" }, { end_date: "2031-03-10", start_time: "12:00", end_time: "10:00" }, { start_time: "25:00" }, { kind: "없음" }, { pro_num: 999999999 }] as Record<string, string | number>[])
      expect((await add(a1, o)).error, JSON.stringify(o)).toBeTruthy();
    expect((await mine()).length).toBe(0);
    // 여러 날이면 다음 날 새벽에 끝날 수 있다
    expect((await add(a1, { end_date: "2031-03-11", start_time: "22:00", end_time: "02:00" })).msg).toBe("등록했습니다.");
  });

  it("종료일을 비우고 밤을 넘기면 다음 날까지로 저장한다. 종료일을 시작일과 같게 입력했으면 막고, 휴일은 시간을 보지 않는다(1-1 점검 37번)", async () => {
    expect((await add(a1, { start_time: "22:00", end_time: "02:00" })).msg).toBe("등록했습니다.");
    expect(await get(await last())).toMatchObject({ start_date: "2031-03-10", end_date: "2031-03-11", start_time: "22:00", end_time: "02:00" });
    expect((await add(a1, { end_date: "2031-03-10", start_time: "22:00", end_time: "02:00" })).error).toContain("빠릅니다");
    expect((await add(adm, { kind: "휴일", start_time: "22:00", end_time: "02:00" })).msg).toBe("등록했습니다.");
    expect(await get(await last())).toMatchObject({ start_date: "2031-03-10", end_date: "2031-03-10", start_time: "" });
  });
  it("관련 행사: 볼 수 있는 것만 고르고, 연결된 뒤 볼 수 없게 돼도 다른 칸은 저장된다", async () => {
    const names = async (m: Member) => (await eventProjects(m)).filter((p) => p.label.startsWith("__t")).map((p) => Number(p.value)).sort((x, y) => x - y);
    expect(await names(a1)).toEqual([p1, pc]);
    expect(await names(adm)).toEqual([p1, p2, pc]);
    expect((await add(a1, { pro_num: p2 })).error).toContain("선택할 수 없는");
    await add(a1, { pro_num: p1 });
    const id = await last();
    await exec("UPDATE fone_project SET subteam = ? WHERE pro_num = ?", [T2, p1]);
    expect(await linkedProject(p1, a1)).toMatchObject({ see: false, label: "__t행사1 (2031.03.05)" });
    // 행사일이 없으면 캘린더에 이름이 보이지 않는 행사다: 이름을 말하지 않는다
    await exec("UPDATE fone_project SET project_date = '' WHERE pro_num = ?", [p1]);
    expect(await linkedProject(p1, a1)).toEqual({ see: false, label: `#${p1}` });
    expect((await edit(a1, id, { memo: "계속" })).msg).toBe("저장했습니다.");
    expect((await get(id)).pro_num).toBe(p1);
  });

  it("프로젝트를 지우면 일정은 남고 연결만 풀린다", async () => {
    await add(a1, { pro_num: p1 });
    const id = await last();
    expect((await tx((c) => unlinkProject(p1, c))).map((e) => e.id)).toEqual([id]);
    expect((await get(id)).pro_num).toBeNull();
  });

  it("팀 이름을 바꾸면 그 팀 일정도 함께 바뀐다", async () => {
    await add(a1);
    const id = await last();
    expect((await tx((c) => renameSubteam(T1, T3, c))).events).toBe(1);
    expect((await one<{ team: string }>("SELECT team FROM app_calendar WHERE id = ?", [id]))?.team).toBe(T3);
    expect(await getEvent(id, { ...a2, neo_subteam: T3 })).not.toBeNull();
  });
});

it("작거나 가는 표시(휴대폰의 막대·글 앞의 네모)에 쓰는 진한 색을 종류마다 정한다(PC의 옅은 바탕을 그대로 쓰면 거의 안 보인다)", () => {
  const css = readFileSync("src/app/globals.css", "utf8"), mark = (k: string) => new RegExp(`^(?:\\.cal-pro, )?\\.${k}[ ,][^{]*\\{[^}]*--mark: `, "m");
  for (const k of ["cal-pro", "cal-add", "cal-note", "cal-dim", "cal-leave", "cal-home"]) expect(css, k).toMatch(mark(k));
  expect(css).toMatch(/^  \.cal-ev \{ height: 5px;[^}]*background: var\(--mark\); \}/m);
  expect(css).toContain("--leave-bar: #a9c9bd;"); // 행사와 밝기로 갈린다(01-01 사용자 결정)
});
