/**
 * 연차 화면들이 같이 쓰는 작은 부품 (서버 부품).
 */
import Link from "next/link";
import { LinkWait } from "@/components/LinkWait";
import { SegTabs } from "@/components/SegTabs";
import { daysText, kindLabel, usedDays, type Balance } from "@/lib/leaveRules";
import { isAdminTeam, isCeo, isMgmt, leaderKeyForSubteam, nameKey, sameId, type Member } from "@/lib/roles";
import { LEAVE_CLOSED, type LeaveListed, type LeaveRequest } from "@/lib/repo/leave";
import { leadersByKey } from "@/lib/repo/members";
import { leaveTodo } from "@/lib/repo/todo";
import { dotDate, spanText } from "@/lib/leaveText";

/** 메뉴가 닫혀 있을 때 연차 화면이 보이는 것. 관리팀은 직원별 연차에서 여는 날 전에 입력할 수 있다 */
export function LeaveClosed({ me }: { me: Member }) {
  return (
    <>
      <div className="head"><h1>연차</h1></div>
      <div className="panel">
        <p>{LEAVE_CLOSED}</p>
        {isAdminTeam(me) && <p className="row-actions"><Link className="btn" href="/settings#leave">시스템 설정 → 연차 메뉴</Link><Link className="btn" href="/leave/members">직원별 연차</Link></p>}
      </div>
    </>
  );
}

const TABS = [
  ["/leave", "내 연차", (me: Member) => !isCeo(me)],
  ["/leave/members", "직원별 연차", isMgmt],
  ["/leave/all", "전체 신청", isMgmt],
  ["/leave/promo", "사용촉진", isAdminTeam],
] as const;
export type LeaveTab = (typeof TABS)[number][0];
/** 관리팀·대표에게만 보이는 탭. 볼 탭이 하나뿐인 직원에게는 그리지 않는다. 직원별 연차에는 부여할 직원 수, 사용촉진에는 보낼 문서와 확인할 사용계획서 수를 붙인다(메뉴 숫자와 같은 repo/todo.leaveTodo. 메뉴가 닫혀 있으면 붙이지 않는다). 화면의 한 시점(snapshot) 안에서 await LeaveTabs({…}) 로 부른다 */
export async function LeaveTabs({ me, at }: { me: Member; at: LeaveTab }) {
  const list = TABS.filter(([, , can]) => can(me));
  if (list.length < 2) return null;
  const todo = await leaveTodo(me), n: Partial<Record<LeaveTab, number>> = { "/leave": todo.unread, "/leave/members": todo.grant, "/leave/promo": todo.send + todo.check };
  return (
    <SegTabs>
      {list.map(([href, label]) => (
        <Link key={href} href={href} aria-current={href === at ? "page" : undefined}>{n[href] ? `${label} ${n[href]}` : label}<LinkWait /></Link>
      ))}
    </SegTabs>
  );
}

/** 구분 칸: 반반차는 시간까지 */
export const KindText = ({ r }: { r: Pick<LeaveRequest, "kind" | "start_time"> }) => <>{kindLabel(r.kind)}{r.start_time && ` ${spanText(r.start_time)}`}</>;
/** 사용 연차·사용 휴가 칸: 구분에 맞는 쪽만 적는다 */
export const usedOf = (r: Pick<LeaveListed, "kind" | "q">) => {
  const { leave, rest } = usedDays(r.kind, r.q);
  return { leave: leave === null ? "-" : daysText(leave), rest: rest === null ? "-" : daysText(rest) };
};

/** 상태 칸. 대기는 누구 차례인지까지 */
export function StatusChip({ r }: { r: Pick<LeaveListed, "status" | "turn"> }) {
  const tone = { 대기: "info", 승인: "yes", 반려: "danger", 취소: "no" }[r.status];
  return <span className={`chip ${tone}`}>{r.status === "대기" ? `${r.turn ?? "대표"} 승인 대기` : r.status}</span>;
}
export type LeadName = (r: Pick<LeaveRequest, "neo_id" | "team">) => string;
/** 신청마다 다음 결재할 팀장 이름: 신청자의 지금 팀(r.team) 팀장(승인 차례를 정하는 것과 같은 팀장, repo/leave.turns) */
export async function leadNames(): Promise<LeadName> {
  const leads = await leadersByKey();
  return (r) => {
    const k = nameKey(leaderKeyForSubteam(r.team));
    return (k && leads.get(k)?.find((x) => !sameId(x.id, r.neo_id))?.name) || "팀장";
  };
}
/** 결재 칸: 승인한 사람과 날짜, 다음 결재자. 끝난 신청은 반려·취소한 사람까지 */
export function SignText({ r, lead }: { r: LeaveListed; lead: LeadName }) {
  const done = [[r.lead_name, r.lead_at], [r.ceo_name, r.ceo_at], [r.end_name, r.end_at]].flatMap(([n, at]) => (at ? [`${n} ${dotDate(at.slice(0, 10)).slice(5)}`] : []));
  if (r.turn) done.push(r.turn === "팀장" ? lead(r) : r.turn);
  return <>{done.join(", ") || "-"}</>;
}

/** 내년 연차를 이미 신청한 직원에게만 보이는 두 칸. 본인 화면과 직원별 화면이 같이 쓴다 */
export const NextStats = ({ next }: { next: Balance }) => <>
  {next.used + next.waiting > 0 && <span className="stat"><span>내년 남은 연차</span><b>{daysText(next.left)}</b></span>}
  {next.waiting > 0 && <span className="stat"><span>내년 신청 중</span><b>{daysText(next.waiting)}</b></span>}
</>;
