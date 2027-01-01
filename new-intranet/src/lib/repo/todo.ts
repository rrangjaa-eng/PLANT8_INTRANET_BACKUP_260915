/**
 * 누가, 지금, 무엇을 할 차례인가. 「결재·일정」의 표, 메뉴 숫자, 탭 숫자가 모두 여기서 읽는다.
 * 권한은 새로 정하지 않는다: 결재는 rules(paymentActions·projectActions)와 repo/leave, 대신 요청하는 사람은 rules.projectActions·repo/payments.canWritePayment 를 그대로 본다.
 *
 *   | 할 일                                  | 누구                          | 함수          |
 *   | 결재할 페이먼트·프로젝트·연차            | 지금 차례인 결재자             | approvals     |
 *   | 반려된 내 건                           | 등록자·신청자                  | returnedCount |
 *   | 행사가 끝난 내 프로젝트의 승인요청       | 등록자                        | loadTodo      |
 *   | 등록자가 퇴사·팀 이동으로 못 하는 것     | 관리팀, 담당 팀 팀장            | loadTodo      |
 *   | 연차 부여·문서 발송·계획서 확인, 문서 받음 | 관리팀, 문서를 받은 직원        | leaveTodo     |
 *   | 전환 뒤 예전 인트라넷 입력 확인          | 관리팀                        | cutoverTodo   |
 */
import "server-only";
import { snapshot, one, pool, rows, type Db } from "../db";
import { kstTodayIso } from "../dates";
import { qs } from "../form";
import type { LeftItem } from "../leftWork";
import { canAskAgain } from "../leaveText";
import { isAdminTeam, requestLevel, type Member } from "../roles";
import { activeSql, idIsSql, leaderIdSql, memberSeesProjectSql, sameIdSql } from "../roleSql";
import { paymentActions, paymentStageSql, projectActions, projectRequested } from "../rules";
import { getSettings } from "../settings";
import { getCutover, getSyncState, oldInputWatch, syncHealth, syncPaceOf } from "../cutover";
import { canWritePayment, countPayments, listPayments, type PaymentRow } from "./payments";
import { countProjects, listProjects, projectOverdueSql, projectReturnedSql, type ProjectRow } from "./projects";
import { cancelBlock, dueOf, leaveBooks, listLeaves, listsLeave, myLeaves, needsStart, type LeaveBook, type LeaveListed } from "./leave";
import { LINES_GONE_SQL } from "./paymentLines";
import { leaderMap, leaderOf, listMembers } from "./members";
import { plansToCheck, promoCount, unreadPapers } from "./leavePromo";

/* ───── 결재할 것 ───── */

/** 지금 내가 결재할 연차·휴가. 메뉴가 닫혀 있으면 없다(대기 신청이 있으면 닫을 수 없다) */
export const leaveQueue = async (me: Member) => ((await getSettings()).leaveOn ? myLeaves(me) : []);
/** 지금 내가 결재할 수 있는 페이먼트·프로젝트·연차 수: 결재 대기 화면(inbox/load.ts)의 세 묶음과 같은 조건이다 */
export async function awaitingCount(me: Member): Promise<number> {
  const [pays, pros, leaves] = await Promise.all([countPayments({ awaitsMe: true, gyear: "all" }, me), countProjects({ awaitsMe: true, gyear: "all" }, me), leaveQueue(me)]);
  return pays + pros + leaves.length;
}

/* ───── 내가 다시 할 것 ───── */

/** 내 연차 신청 가운데 반려되어 다시 신청할지 정할 것과 결재 중인 것 */
async function ownLeaves(me: Member, today: string): Promise<{ returned: LeaveListed[]; waiting: (LeaveListed & { cancel: boolean })[] }> {
  if (!(await getSettings()).leaveOn) return { returned: [], waiting: [] };
  const list = await listLeaves({ neo_id: me.neo_id });
  return {
    // 쉬려던 날이 지났거나, 같은 날로 다시 신청한 것은 할 일이 아니다
    returned: list.filter((r) => r.status === "반려" && canAskAgain(r, list, today)).sort((a, b) => b.id - a.id),
    waiting: list.filter((r) => r.status === "대기").sort((a, b) => a.id - b.id).map((r) => ({ ...r, cancel: cancelBlock(me, r, "", today) === null })),
  };
}
/** 반려된 내 건 수: 「결재·일정」의 반려된 내 페이먼트·프로젝트·연차 표와 같은 것 */
export async function returnedCount(me: Member, today = kstTodayIso()): Promise<number> {
  const [pays, pros, leaves] = await Promise.all([
    countPayments({ confirm: "R", writer: me.neo_id, gyear: "all" }, me), countProjects({ confirm: "R", writer: me.neo_id, gyear: "all" }, me), ownLeaves(me, today),
  ]);
  return pays + pros + leaves.returned.length;
}

/* ───── 메뉴 숫자 ───── */

export type MenuCount = { n: number; /** 무엇을 센 것인가(숫자에 붙는 설명) */ what: "결재 대기" | "반려" };
/** 「결재·일정」 메뉴의 숫자: 결재하는 사람은 결재할 것, 결재하지 않는 직원은 반려된 내 건(사용자 2027-01-01) */
export const inboxCount = async (me: Member): Promise<MenuCount> =>
  requestLevel(me) === "staff" ? { n: await returnedCount(me), what: "반려" } : { n: await awaitingCount(me), what: "결재 대기" };

/** 「직원별 연차」에서 지금 연차를 부여할 직원인가. 화면의 「N명 부여」와 같은 규칙 */
export const grantsDue = (m: Member, b: LeaveBook, today = kstTodayIso()) => listsLeave(m, b) && !needsStart(b, today) && dueOf(b, today).length > 0;
/** grant: 부여할 직원 수(「직원별 연차」 탭), send: 보낼 문서 수(「사용촉진」 탭), check: 확인할 사용계획서 수, unread: 내가 받고 확인하지 않은 문서 수. n: 모두(「연차」 메뉴) */
export type LeaveTodo = { grant: number; send: number; check: number; unread: number; n: number };
/** 연차 메뉴의 할 일. 부여·발송·확인은 관리팀만. 메뉴가 닫혀 있으면 없다 */
export async function leaveTodo(me: Member, c: Db = pool(), today = kstTodayIso()): Promise<LeaveTodo> {
  const t = { grant: 0, send: 0, check: 0, unread: 0 };
  if ((await getSettings()).leaveOn) {
    t.unread = await unreadPapers(me, c, today);
    if (isAdminTeam(me)) {
      const [members, books] = await Promise.all([listMembers(), leaveBooks(undefined, c)]);
      t.grant = members.filter((m) => grantsDue(m, books(m.neo_id), today)).length;
      [t.send, t.check] = await Promise.all([promoCount(c, today, books), plansToCheck(c, today)]);
    }
  }
  return { ...t, n: t.grant + t.send + t.check + t.unread };
}

/* ───── 등록자가 할 수 없게 된 것 ───── */

/** 대신할 사람이 볼 페이먼트 한 줄. can: 내가 수정해 승인요청할 수 있는가(관리팀). 팀장은 보기만 한다 */
export type GonePay = { num: number; pro_num: number | null; project_name: string | null; com_name: string | null; pay_money: string | null; pay_wirteid: string | null; writer_name: string | null; lines_gone: number; returned: boolean; reason: string | null; can: boolean };
/**
 * 등록자가 차단·삭제됐거나 팀을 옮겨 그 프로젝트를 볼 수 없는 페이먼트 가운데 반려·승인요청 전인 것: 관리팀에게 모두, 담당 팀 팀장에게 자기 팀 것.
 * 팀을 옮긴 등록자는 자기 페이먼트를 계속 고칠 수 있지만(payments.canHandlePayment) 견적은 열 수 없어, 프로젝트와 같은 기준으로 함께 보인다
 */
async function gonePayments(me: Member, limit: number): Promise<{ list: GonePay[]; total: number }> {
  const admin = isAdminTeam(me);
  if (!admin && requestLevel(me) === "staff") return { list: [], total: 0 };
  const stage = paymentStageSql("A.");
  const where = `(${stage.rejected} OR ${stage.notRequested})
    AND NOT EXISTS (SELECT 1 FROM fone_member W WHERE ${sameIdSql("W.neo_id", "A.pay_wirteid")} AND ${activeSql("W.")} AND (B.pro_num IS NULL OR ${memberSeesProjectSql("W.", "B.")}))
    ${admin ? "" : `AND ${leaderIdSql("B.subteam")} = ?`}`;
  const from = `FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON B.pro_num = A.pro_num WHERE ${where}`, p = admin ? [] : [me.neo_id];
  const [list, n] = [
    await rows<Omit<GonePay, "returned" | "can"> & { returned: number }>(
      `SELECT A.num, A.pro_num, B.project_name, A.com_name, A.pay_money, A.pay_wirteid, (SELECT MIN(W.neo_name) FROM fone_member W WHERE ${sameIdSql("W.neo_id", "A.pay_wirteid")}) AS writer_name, ${stage.rejected} AS returned, ${LINES_GONE_SQL},
         (SELECT L.reason FROM app_approval_log L WHERE L.target = 'payment' AND L.target_num = A.num ORDER BY L.id DESC LIMIT 1) AS reason
       ${from} ORDER BY A.num DESC LIMIT ?`, [...p, limit]),
    await one<{ n: number }>(`SELECT COUNT(*) n ${from}`, p),
  ];
  return { list: list.map((r) => ({ ...r, returned: Number(r.returned) === 1, can: canWritePayment(me, r) })), total: Number(n?.n ?? 0) };
}

/** 페이먼트의 마지막 결재 기록에 적힌 사유 (P.NO → 사유). 반려된 건의 표가 쓴다 */
export async function payReasons(nums: number[], c: Db = pool()): Promise<Map<number, string>> {
  if (!nums.length) return new Map();
  const list = await rows<{ num: number; reason: string | null }>(
    "SELECT target_num AS num, reason FROM app_approval_log WHERE id IN (SELECT MAX(id) FROM app_approval_log WHERE target = 'payment' AND target_num IN (?) GROUP BY target_num)", [nums], c);
  return new Map(list.map((r) => [Number(r.num), r.reason ?? ""]));
}

/** 직원을 막거나 다른 팀으로 옮길 때 보일, 그 사람이 등록해 남은 건(leftWork.leftText 가 글로 만든다). 조건은 위 gonePayments 와 listProjects 의 toRequest "gone" 과 같다 */
export async function leftWork(neoId: string, c: Db = pool(), today = kstTodayIso()): Promise<LeftItem[]> {
  const stage = paymentStageSql("A."), own = idIsSql("A.pay_wirteid", neoId), pro = idIsSql("p.writeid", neoId);
  const pays = await rows<{ r: number; pro_num: number | null; subteam: string | null; common_project: string | null }>(
    `SELECT ${stage.rejected} r, B.pro_num, B.subteam, B.common_project FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON B.pro_num = A.pro_num
     WHERE ${own.sql} AND (${stage.rejected} OR ${stage.notRequested})`, own.params, c);
  const pros = await rows<ProjectRow & { back: number | null; late: number }>(
    `SELECT p.subteam, p.common_project, p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo, ${projectReturnedSql("p.")} back, ${projectOverdueSql("p.")} late
     FROM fone_project p WHERE ${pro.sql}`, [today, ...pro.params], c);
  return [
    ...pays.map((x): LeftItem => ({ what: Number(x.r) ? "반려된 페이먼트" : "승인요청 전 페이먼트", later: false, noProject: x.pro_num === null, subteam: x.subteam, common_project: x.common_project })),
    ...pros.filter((x) => Number(x.back) || Number(x.late) || !projectRequested(x)).map((x): LeftItem =>
      ({ what: Number(x.back) ? "반려된 프로젝트" : "승인요청 전 프로젝트", later: !Number(x.back) && !Number(x.late), noProject: false, subteam: x.subteam, common_project: x.common_project })),
  ];
}

/* ───── 전환 뒤 확인 ───── */

/** 전환 뒤 한 달 동안 관리팀이 「자료 가져오기·전환」에서 볼 것이 생겼을 때만 한 줄. 판단은 그 화면과 같다(cutover.oldInputWatch·syncPaceOf) */
export async function cutoverTodo(me: Member, c: Db = pool()): Promise<{ text: string; href: string } | null> {
  if (!isAdminTeam(me)) return null;
  const cut = await getCutover(c);
  if (cut?.status !== "done" || cut.closed_at) return null;
  const st = await getSyncState(c), health = await syncHealth(c), watch = oldInputWatch(st, health);
  const text = watch.open ? "예전 인트라넷 입력 있음" : watch.compare === "failed" ? "예전 인트라넷 비교 실패" : syncPaceOf(cut, st, health).stopped ? "예전 인트라넷 비교가 돌지 않음" : "";
  return text ? { text, href: "/settings/sync" } : null;
}

/* ───── 「결재·일정」에 더할 것 ───── */

/** 내 건을 보이는 표의 처음 줄 수(inbox/load.ts TOP_MAX 와 같은 뜻) */
const TOP = 5;
const MAX = 100;
/** 관리팀에게만: 팀장이 없어 보류된 페이먼트 가운데 위 「페이먼트」 표(내가 결재할 것)에 이미 나온 것을 뺀 나머지. 한 건을 두 표에 두지 않는다 */
async function stuckPayments(me: Member): Promise<{ list: PaymentRow[]; total: number }> {
  if (!isAdminTeam(me)) return { list: [], total: 0 };
  const both = await countPayments({ noLeader: true, awaitsMe: true, gyear: "all" }, me);
  const r = await listPayments({ noLeader: true, gyear: "all" }, me, 0, MAX + both);
  return { list: r.list.filter((p) => !paymentActions(me, p).some((a) => a.endsWith("Approve"))).slice(0, MAX), total: r.total - both };
}
/** 승인이 끝나 지급을 기다리는 내 페이먼트(지급예정일이 오늘부터인 것)의 수와, 그것만 걸린 목록 주소 */
async function approvedPay(me: Member, today: string) {
  const f = { writer: me.neo_id, confirm: "D", due_from: today, gyear: "all" };
  return { n: await countPayments(f, me), href: "/payments" + qs(f) };
}

export type GoneProject = { p: ProjectRow; /** 내가 지금 대신 승인요청할 수 있는가. 행사가 끝나지 않은 반려 건은 행사가 끝난 뒤부터다 */ can: boolean };
/**
 * 「결재·일정」이 이제까지 모으지 않던 것을 한 번에 읽는다. 한 시점으로 읽는다(db.snapshot).
 *   proDrafts: 행사가 끝났는데 승인요청하지 않은 내 프로젝트(새것부터) · leaves: 반려된·결재 중인 내 연차·휴가
 *   gone: 등록자가 할 수 없게 된 반려·승인요청 전 건 · stuckPays: 위 표와 겹치지 않는 보류된 페이먼트 · approved: 승인 완료·지급 예정 · cutover: 전환 뒤 확인할 것
 */
export const loadTodo = (me: Member, today = kstTodayIso()) => snapshot(async () => {
  const [proDrafts, leaves, pays, pros, leaders, stuckPays, approved, cutover] = await Promise.all([
    listProjects({ toRequest: "first", writer: me.neo_id, gyear: "all" }, me, 0, TOP), ownLeaves(me, today),
    gonePayments(me, MAX), listProjects({ toRequest: "gone", gyear: "all" }, me, 0, MAX), leaderMap(), stuckPayments(me), approvedPay(me, today), cutoverTodo(me),
  ]);
  const gonePros: GoneProject[] = pros.list.map((p) => ({ p, can: projectActions(me, p, leaderOf(leaders, p.subteam), true, today).includes("manager") }));
  return { proDrafts, leaves, gone: { pays, pros: { list: gonePros, total: pros.total } }, stuckPays, approved, cutover };
});
export type Todo = Awaited<ReturnType<typeof loadTodo>>;
