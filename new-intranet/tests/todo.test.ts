/**
 * 누가, 지금, 무엇을 할 차례인가(repo/todo.ts): 결재·일정에 모이지 않던 것과 메뉴 숫자.
 * 등록자가 퇴사하거나 팀을 옮긴 건은 그 팀 팀장과 관리팀에게 보인다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ on: true, me: null as unknown, cut: null as unknown, sync: null as unknown, health: { checked: null, failed: null } as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ requireUser: async () => h.me }));
vi.mock("@/lib/settings", async (orig) => {
  const { DEFAULTS } = await import("@/lib/settingsRules"), real = await orig<typeof import("@/lib/settings")>();
  return { ...real, getSettings: async () => ({ ...DEFAULTS, leaveOn: h.on }) };
});
vi.mock("@/lib/cutover", async (orig) => ({ ...(await orig<typeof import("@/lib/cutover")>()), getCutover: async () => h.cut, getSyncState: async () => h.sync, syncHealth: async () => h.health }));

import { GET } from "@/app/(app)/inbox/count/route";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, pool } from "@/lib/db";
import { COMMON, type Member } from "@/lib/roles";
import { DAY } from "@/lib/leaveRules";
import { countPayments } from "@/lib/repo/payments";
import { projectQuery } from "@/lib/listQuery";
import { deleteProject, insertProject, listProjects, type ProjectInput } from "@/lib/repo/projects";
import { leftText } from "@/lib/leftWork";
import { awaitingCount, cutoverTodo, inboxCount, leaveTodo, leftWork, loadTodo, returnedCount } from "@/lib/repo/todo";
import { dropClient, makeClient } from "./clientFixture";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";
import { midYear } from "./midYear";

midYear();
const T = "__t할일팀", T2 = "__t할일옆팀";
const who = (id: string, sub: string, manager = "", auth = 1): Member => ({ neo_no: 0, neo_id: `__t_td_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: auth, neo_mail: null });
const staff = who("a", T), left = who("left", T), lead = who("lead", T, T), lead2 = who("lead2", T2, T2), adm = who("adm", "관리팀", "admin"), adm2 = who("adm2", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
const all = [staff, left, lead, lead2, adm, adm2, ceo];
const today = kstTodayIso(), past = addDaysIso(today, -3), soon = addDaysIso(today, 10);
const dots = (d: string) => d.replaceAll("-", ".");
let up = false;
let pros: number[] = [], pays: number[] = [];

const project = async (writer: Member, name: string, end = past) => {
  const { id } = await insertProject({ client: "__td", client_kor: "할일고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: dots(end), end_date: "", project_place: "", project_target: "",
    project_name: name, po_gbn: "N", po_number: "", description: "", common_project: "team" } as unknown as ProjectInput, writer.neo_id, [], `${today} 10:00:00`);
  pros.push(id);
  return id;
};
const payment = async (pro: number, writer: Member, o: { status?: string; L?: string; A?: string; C?: string; due?: string } = {}) => {
  const { insertId } = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO, app_date) VALUES (?, '1,000', ?, ?, ?, ?, ?, NOW())",
    [pro, writer.neo_id, o.status ?? "N", o.L ?? "N", o.A ?? "N", o.C ?? "N"]);
  if (o.due) await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, ?, 'x', NOW())", [insertId, o.due]);
  pays.push(insertId);
  return insertId;
};
const log = (target: "project" | "payment", num: number, pro: number, action: string, reason = "") =>
  exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES (?,?,?,?,'x','x',?,NOW())", [target, num, pro, action, reason]);
const leave = async (m: Member, status: string, day: string) => {
  const { insertId } = await exec("INSERT INTO app_leave_request (neo_id, name, team, kind, start_date, end_date, reason, late, status, end_reason, created_at, updated_at) VALUES (?,?,?,'연차',?,?,'',0,?,'까닭',NOW(),NOW())", [m.neo_id, m.neo_name, m.neo_subteam, day, day, status]);
  await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES (?,?,?)", [insertId, day, DAY]);
  return insertId;
};
const people = async () => {
  await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__t_td_")]);
  for (const m of all) await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,'',?,?,?)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager, m.neo_auth]);
};
const clean = async () => {
  for (const n of pays) {
    await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [n]);
    await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [n]);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [n]);
  }
  for (const n of pros) {
    await exec("DELETE FROM app_approval_log WHERE target = 'project' AND target_num = ?", [n]);
    await exec("UPDATE fone_project SET confirm_manager='N', confirm_kuckjang='N', confirm_admin='N', confirm_ceo='N' WHERE pro_num = ?", [n]);
    await deleteProject(n);
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [n]);
  }
  pros = []; pays = [];
  await exec("DELETE FROM app_leave_paper WHERE neo_id LIKE ?", [likeStart("__t_td_")]);
  await exec("DELETE FROM app_leave_day WHERE request_id IN (SELECT id FROM app_leave_request WHERE neo_id LIKE ?)", [likeStart("__t_td_")]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_td_")]);
};
beforeAll(async () => {
  up = await dbUp();
  if (up) await makeClient("__td", "할일고객");
});
beforeEach(async () => {
  Object.assign(h, { on: true, cut: null, sync: null, health: { checked: null, failed: null } });
  if (!up) return;
  await clean();
  await people();
});
afterAll(async () => {
  if (up) {
    await clean();
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__t_td_")]);
    await dropClient("__td");
  }
  await pool().end();
});
const gone = async (m: Member) => {
  const { gone: g } = await loadTodo(m);
  return { pays: g.pays.list.filter((x) => pays.includes(x.num)), pros: g.pros.list.filter((x) => pros.includes(x.p.pro_num)) };
};

describe("내가 할 차례인 것", () => {
  it("행사가 끝났는데 승인요청하지 않은 내 프로젝트: 해와 관계없이 새것부터 5건. 반려된 것·행사가 남은 것·이미 요청한 것·남의 것은 없다", async (t) => {
    if (!up) return t.skip();
    const old = await project(staff, "__td지난해", `${Number(today.slice(0, 4)) - 1}-12-29`);
    const mine = [old];
    for (let i = 0; i < 5; i++) mine.push(await project(staff, `__td끝남${i}`));
    await project(staff, "__td남음", soon);
    const back = await project(staff, "__td반려");
    await log("project", back, back, "leaderReject", "다시");
    const asked = await project(staff, "__td요청");
    await exec("UPDATE fone_project SET confirm_manager = 'Y' WHERE pro_num = ?", [asked]);
    await project(left, "__td남의것");
    const { proDrafts } = await loadTodo(staff);
    expect([proDrafts.list.map((p) => p.pro_num), proDrafts.total]).toEqual([mine.slice(1).reverse(), 6]);
    // 프로젝트 목록도 연도를 건드리지 않고 「행사 종료, 요청 전」만 고르면 지난해 것까지 나온다
    const found = await listProjects(projectQuery(staff, { confirm: "E", writer: staff.neo_id } as never).f, staff, 0, 50);
    expect(found.list.map((p) => p.pro_num)).toContain(old);
  });

  it("반려된 내 연차는 날이 지나지 않았고 같은 날로 다시 신청하지 않은 것만, 결재 중인 것은 누구 차례인지와 취소할 수 있는지까지", async (t) => {
    if (!up) return t.skip();
    await leave(staff, "반려", past);
    const live = await leave(staff, "반려", soon);
    await leave(staff, "반려", addDaysIso(soon, 1));
    const again = await leave(staff, "대기", addDaysIso(soon, 1));
    await leave(staff, "취소", addDaysIso(soon, 2));
    const { leaves } = await loadTodo(staff);
    expect(leaves.returned.map((r) => r.id)).toEqual([live]);
    expect(leaves.waiting.map((r) => [r.id, r.turn, r.cancel])).toEqual([[again, "팀장", true]]);
    h.on = false;
    expect((await loadTodo(staff)).leaves).toEqual({ returned: [], waiting: [] });
  });

  it("승인이 끝나 지급을 기다리는 내 페이먼트는 지급예정일이 오늘부터인 것만 세고, 주소가 그 목록을 연다", async (t) => {
    if (!up) return t.skip();
    const p = await project(staff, "__td지급", soon), done = { status: "Y", L: "Y", A: "Y", C: "Y" };
    await payment(p, staff, { ...done, due: today });
    await payment(p, staff, { ...done, due: soon });
    await payment(p, staff, { ...done, due: past });
    await payment(p, staff, { status: "Y", L: "Y", due: soon });
    await payment(p, left, { ...done, due: soon });
    const { approved } = await loadTodo(staff), q = Object.fromEntries(new URL(approved.href, "http://x").searchParams);
    expect(approved.n).toBe(2);
    expect(q).toEqual({ writer: staff.neo_id, confirm: "D", due_from: today, gyear: "all" });
    expect(await countPayments(q, staff)).toBe(2);
  });
});

describe("등록자가 할 수 없게 된 건", () => {
  const setup = async () => {
    const p = await project(left, "__td남은것"), later = await project(left, "__td나중", soon);
    const back = await payment(p, left, { status: "R" });
    await log("payment", back, p, "adminReject", "증빙 확인");
    const draft = await payment(p, left);
    await payment(p, left, { status: "Y" }); // 결재 중인 것은 지금도 결재자에게 보인다
    return { p, later, back, draft };
  };
  it("등록자가 그대로면 아무에게도 없다", async (t) => {
    if (!up) return t.skip();
    await setup();
    for (const m of [lead, adm]) expect(await gone(m)).toEqual({ pays: [], pros: [] });
  });
  it.each([["로그인을 막으면", "neo_auth = 0"], ["다른 팀으로 옮기면", `neo_subteam = '${T2}'`], ["삭제하면", null]] as const)("%s 그 팀 팀장과 관리팀에게 보이고, 남의 팀 팀장·직원·대표에게는 없다", async (_, set) => {
    if (!up) return;
    const x = await setup();
    await exec(set ? `UPDATE fone_member SET ${set} WHERE neo_id = ?` : "DELETE FROM fone_member WHERE neo_id = ?", [left.neo_id]);
    for (const [m, can] of [[lead, false], [adm, true]] as const) {
      const g = await gone(m);
      // 페이먼트를 대신 올리는 것은 지금 규칙대로 관리팀만, 프로젝트 승인요청은 팀장도 한다
      expect(g.pays.map((r) => [r.num, r.returned, r.reason, r.can])).toEqual([[x.draft, false, null, can], [x.back, true, "증빙 확인", can]]);
      expect(g.pros.map((r) => [r.p.pro_num, r.can])).toEqual([[x.p, true]]);
    }
    for (const m of [lead2, staff, ceo]) expect(await gone(m)).toEqual({ pays: [], pros: [] });
  });
  it("막거나 옮기기 전에 보일 남은 건 수는 저장한 뒤 표에 나오는 수와 같다", async (t) => {
    if (!up) return t.skip();
    const { p } = await setup();
    const back = await project(left, "__td반려", soon);
    await log("project", back, back, "ceoReject", "x");
    // 공통 프로젝트의 건과 프로젝트가 없는 페이먼트는 팀을 옮겨도 등록자가 계속 본다
    const open = await project(left, "__td공통");
    await exec("UPDATE fone_project SET common_project = ? WHERE pro_num = ?", [COMMON, open]);
    await payment(open, left);
    await payment(0, left);
    const list = await leftWork(left.neo_id), n = (to: string | null) => [...leftText(list, to).matchAll(/(페이먼트|프로젝트) (\d+)건(?!은)/g)].reduce((a, [, k, v]) => ({ ...a, [k]: a[k as "페이먼트"] + Number(v) }), { 페이먼트: 0, 프로젝트: 0 });
    expect(leftText(list, null)).toBe("이 직원이 등록한 반려된 페이먼트 1건, 승인요청 전 페이먼트 3건, 반려된 프로젝트 1건, 승인요청 전 프로젝트 2건이 남아 있습니다. 저장하면 담당 팀 팀장과 관리팀의 「결재·일정」에 표시됩니다. 행사가 끝나지 않은 승인요청 전 프로젝트 1건은 행사가 끝난 뒤 표시됩니다.");
    for (const [set, to, want] of [["neo_auth = 0", null, [4, 3]], [`neo_subteam = '${T2}'`, T2, [2, 2]], ["neo_subteam = '관리팀'", "관리팀", [0, 0]]] as const) {
      await people();
      await exec(`UPDATE fone_member SET ${set} WHERE neo_id = ?`, [left.neo_id]);
      const g = await gone(adm);
      expect([g.pays.length, g.pros.length], set).toEqual(want);
      expect(Object.values(n(to)), set).toEqual(want);
    }
    expect(p).toBeGreaterThan(0);
    expect(leftText(await leftWork(staff.neo_id), null)).toBe("");
  });
});

describe("팀장이 없어 보류된 페이먼트", () => {
  it("관리팀이 아직 승인할 수 있는 건은 위 표에만, 이미 승인한 건과 자기 건은 아래 표에만 나온다", async (t) => {
    if (!up) return t.skip();
    const p = await project(staff, "__td보류", soon), before = (await loadTodo(adm)).stuckPays.total;
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [lead.neo_id]);
    await payment(p, staff, { status: "Y" });
    const held = await payment(p, staff, { status: "Y", A: "Y" });
    const { stuckPays } = await loadTodo(adm);
    expect(stuckPays.list.filter((x) => pays.includes(x.num)).map((x) => x.num)).toEqual([held]);
    expect(stuckPays.total - before).toBe(1);
    expect((await loadTodo(staff)).stuckPays).toEqual({ list: [], total: 0 });
  });
});

describe("메뉴 숫자", () => {
  it("결재하지 않는 직원은 반려된 내 건, 결재하는 사람은 지금처럼 결재할 것", async (t) => {
    if (!up) return t.skip();
    const p = await project(staff, "__td메뉴");
    await log("project", p, p, "leaderReject", "x");
    await payment(p, staff, { status: "R" });
    await payment(p, staff, { status: "R" });
    await payment(p, staff, { status: "Y" });
    await leave(staff, "반려", soon);
    expect(await returnedCount(staff)).toBe(4);
    expect(await inboxCount(staff)).toEqual({ n: 4, what: "반려" });
    // 팀장에게 반려된 자기 건이 있어도 숫자는 결재할 것 하나
    await payment(p, lead, { status: "R" });
    expect(await inboxCount(lead)).toEqual({ n: 1, what: "결재 대기" });
    for (const m of [adm, ceo]) expect(await inboxCount(m)).toEqual({ n: await awaitingCount(m), what: "결재 대기" });
    h.me = staff;
    expect(await (await GET()).json()).toEqual({ inbox: { n: 4, what: "반려" }, leave: 0 });
  });

  it("연차: 관리팀은 부여할 직원·보낼 문서·확인할 사용계획서, 직원은 확인하지 않은 문서", async (t) => {
    if (!up) return t.skip();
    const y = Number(today.slice(0, 4)), at = `${today} 09:00:00`, before = await leaveTodo(adm);
    const hire = async (m: Member, lot: boolean) => {
      await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, first_on, by_id, by_name, updated_at) VALUES (?, '2020-01-02', NULL, ?, 'x', 'x', NOW())", [m.neo_id, `${y}-01-01`]);
      if (lot) await exec("INSERT INTO app_leave_lot (neo_id, kind, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '시작', ?, ?, ?, 'x', 'x', 'x', ?)", [m.neo_id, `${y}-01-01`, `${y}-12-31`, 10 * DAY, `${y}-01-01 09:00:00`]);
    };
    await hire(staff, true); await hire(left, true);
    // 올해 4월 10일에 입사한 직원: 5월 10일과 6월 10일에 하루씩 생겼고 아직 부여하지 않았다
    await exec("INSERT INTO app_leave_member (neo_id, hire_date, start_date, first_on, by_id, by_name, updated_at) VALUES (?, ?, NULL, ?, 'x', 'x', NOW())", [lead.neo_id, `${y}-04-10`, `${y}-04-10`]);
    const paper = (m: Member, no: number, plan: boolean) => exec(`INSERT INTO app_leave_paper (neo_id, hire_date, grp, expires, step, doc_year, doc_no, q, sent_at, read_at, plan_at) VALUES (?, '2020-01-02', '정기', ?, 1, ?, ?, 4, ?, ?, ?)`, [m.neo_id, `${y}-12-31`, y, no, ...(plan ? [at, at, at] : [at, null, null])]);
    await paper(staff, 98001, false); await paper(left, 98002, true);
    const now = await leaveTodo(adm);
    expect([now.grant - before.grant, now.check - before.check, now.unread]).toEqual([1, 1, 0]);
    expect(now.n).toBe(now.grant + now.send + now.check + now.unread);
    expect(await leaveTodo(staff)).toEqual({ grant: 0, send: 0, check: 0, unread: 1, n: 1 });
    expect(await leaveTodo(left)).toEqual({ grant: 0, send: 0, check: 0, unread: 0, n: 0 });
    h.on = false;
    for (const m of [adm, staff]) expect((await leaveTodo(m)).n).toBe(0);
  });
});

describe("전환 뒤 확인할 것", () => {
  const at = `${today} 11:55:00`;
  const seen = { imported_ref: "a", pending_ref: null, checked_at: at, old_watched_ref: "a", old_input_ref: null, old_input_note: null, old_input_ack_at: null, old_input_ack_note: null };
  const ok = { checked: { id: 2, run_at: at }, failed: null };
  const done = { status: "done", closed_at: null, started_at: at, finished_at: at, base_ref: "a" };
  const ask = (cut: unknown, sync: unknown, health: unknown, m = adm) => { Object.assign(h, { cut, sync, health }); return cutoverTodo(m).then((x) => x?.text ?? null); };
  it("확인하지 않은 입력이 있거나 비교가 실패했을 때만, 관리팀에게만, 정리를 마치기 전까지만 한 줄", async () => {
    const input = { ...seen, old_input_ref: "a", old_input_note: "1건" };
    expect(await ask(done, seen, ok)).toBeNull();
    expect(await ask(done, input, ok)).toBe("예전 인트라넷 입력 있음");
    expect(await ask(done, { ...input, old_input_ack_at: at, old_input_ack_note: "1건" }, ok)).toBeNull();
    expect(await ask(done, seen, { ...ok, failed: { id: 3, run_at: at } })).toBe("예전 인트라넷 비교 실패");
    expect(await ask(done, { ...seen, checked_at: `${addDaysIso(today, -2)} 10:00:00` }, ok)).toBe("예전 인트라넷 비교가 돌지 않음");
    expect(await ask({ ...done, closed_at: at }, input, ok)).toBeNull();
    expect(await ask({ ...done, status: "requested" }, input, ok)).toBeNull();
    for (const m of [staff, lead, ceo]) expect(await ask(done, input, ok, m)).toBeNull();
  });
});
