import { isAdminTeam, isCeo, requestLevel, type Member } from "@/lib/roles";
import { paymentActions, projectActions, stuckNoLeader, type PaymentAction, type ProjectAction } from "@/lib/rules";
import { leaderMap, leaderOf, writerOptions } from "@/lib/repo/members";
import { dateReasons } from "@/lib/repo/paymentNotes";
import { accountMismatch } from "@/lib/repo/accounts";
import { listPayments, type PaymentRow } from "@/lib/repo/payments";
import { listProjects, type ProjectRow } from "@/lib/repo/projects";

/** 한 단계에서 한 번에 보여 주는 건수. 넘으면 목록 화면으로 안내한다 */
export const MAX = 100;

/** 결재 단계: 목록 화면의 「결재 구분」 값(K 팀장·A 관리팀·Y 대표)과 그 단계에서 내가 누르는 승인 */
const PAY_STEP = [
  { confirm: "K", approve: "leaderApprove", show: ["leaderApprove", "leaderReject"] },
  { confirm: "A", approve: "adminApprove", show: ["adminApprove", "adminReject"] },
  { confirm: "Y", approve: "ceoApprove", show: ["ceoApprove", "ceoReset"] },
] as const satisfies readonly { confirm: string; approve: PaymentAction; show: readonly PaymentAction[] }[];
const PRO_STEP = [
  { confirm: "K", action: "leader", label: "팀장 승인" },
  { confirm: "A", action: "admin", label: "관리팀 승인" },
  { confirm: "Y", action: "ceo", label: "대표 승인" },
] as const satisfies readonly { confirm: string; action: ProjectAction; label: string }[];

export type PayItem = { p: PaymentRow; show: readonly PaymentAction[] };
export type ProItem = { p: ProjectRow; action: ProjectAction; label: string };

/**
 * 결재 대기에 보일 것을 모은다. 누가 무엇을 결재할 수 있는지는 목록 화면과 같은 규칙(rules.ts paymentActions·projectActions)으로 정한다.
 * 여기서 새로 정하는 권한은 없다.
 */
export async function loadInbox(me: Member) {
  const adminTeam = isAdminTeam(me);
  // 내 역할로 결재할 수 있는 단계만 읽는다 (팀장 K, 관리팀 A, 대표 Y)
  const mine = (confirm: string) => (confirm === "K" ? requestLevel(me) !== "staff" : confirm === "A" ? adminTeam : isCeo(me));
  const paySteps = PAY_STEP.filter((s) => mine(s.confirm));
  const proSteps = PRO_STEP.filter((s) => mine(s.confirm));

  const [payLists, proLists, returned, leaders, writers] = await Promise.all([
    Promise.all(paySteps.map((s) => listPayments({ confirm: s.confirm }, me, 0, MAX))),
    Promise.all(proSteps.map((s) => listProjects({ confirm: s.confirm, gyear: "all" }, me, 0, MAX))),
    // 반려되어 돌아온 내 지급요청: 고쳐서 다시 올려야 하는 것
    listPayments({ confirm: "R", writer: me.neo_id }, me, 0, MAX),
    leaderMap(),
    writerOptions(),
  ]);
  const pays: PayItem[] = [];
  let payMore = false;
  paySteps.forEach((s, i) => {
    if (payLists[i].total > payLists[i].list.length) payMore = true;
    for (const p of payLists[i].list) if (paymentActions(me, p).includes(s.approve) && !pays.some((x) => x.p.num === p.num)) pays.push({ p, show: s.show });
  });
  const pros: ProItem[] = [];
  let proMore = false;
  proSteps.forEach((s, i) => {
    if (proLists[i].total > proLists[i].list.length) proMore = true;
    for (const p of proLists[i].list)
      if (projectActions(me, p, leaderOf(leaders, p.subteam), Number(p.writer_gone) === 1).includes(s.action) && !pros.some((x) => x.p.pro_num === p.pro_num)) pros.push({ p, action: s.action, label: s.label });
  });
  // 관리팀에게만: 담당 팀에 팀장이 없어 팀장 승인에서 멈춘 프로젝트. 직원현황에서 팀장을 지정해야 이어진다 (사용자 결정 2026-12-10)
  const stuck: ProjectRow[] = [];
  if (adminTeam) proSteps.forEach((s, i) => {
    if (s.confirm === "A") for (const p of proLists[i].list) if (stuckNoLeader(p, leaderOf(leaders, p.subteam))) stuck.push(p);
  });
  // 100건(MAX)이 넘으면 화면엔 100건까지만 그리고, 건수는 실제 건수를 보인다 (E-20, 사용자 결정 2026-12-16).
  // 목록 합계는 내가 결재할 수 없는 건도 섞일 수 있으므로, 넘칠 때만 전부 읽어 같은 규칙으로 다시 센다.
  const payCount = payMore
    ? (await Promise.all(paySteps.map((s, i) => listPayments({ confirm: s.confirm }, me, 0, payLists[i].total)))).reduce(
        (n, l, i) => n + l.list.filter((p) => paymentActions(me, p).includes(paySteps[i].approve)).length,
        0,
      )
    : pays.length;
  const proCount = proMore
    ? (await Promise.all(proSteps.map((s, i) => listProjects({ confirm: s.confirm, gyear: "all" }, me, 0, proLists[i].total)))).reduce(
        (n, l, i) =>
          n + l.list.filter((p) => projectActions(me, p, leaderOf(leaders, p.subteam), Number(p.writer_gone) === 1).includes(proSteps[i].action)).length,
        0,
      )
    : pros.length;
  return {
    adminTeam,
    pays,
    pros,
    stuck,
    returned,
    payMore,
    proMore,
    payCount,
    proCount,
    why: await dateReasons(pays.map((x) => x.p.num)),
    // 받을 계좌가 업체 등록 계좌와 다른 건 (점검 A-03)
    accDiff: await accountMismatch(pays.map((x) => x.p)),
    writerName: new Map(writers.map((w) => [w.neo_id, w.neo_name])),
  };
}
export type Inbox = Awaited<ReturnType<typeof loadInbox>>;
