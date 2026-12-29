import { dayCount } from "@/lib/dates";
import { PROJECT_STEP_LABEL, projectStepNow, paymentStepNow, stuckNoLeader } from "@/lib/rules";
import { requestedAt, type PaymentRow } from "@/lib/repo/payments";
import type { ProjectRow } from "@/lib/repo/projects";
import { FloatDetails } from "./RejectBox";

/** 기다린 날: 「5일째」. 읽을 수 없으면 빈 글 */
export const daysText = (from: string | null | undefined) => {
  const n = dayCount(from);
  return n ? `${n}일째` : "";
};

/**
 * 지금 누구 차례이고 며칠째인가: 「김○○ 팀장 차례, 3일째」(여러 명이 쓸 때 보고서 10번). 팀장 차례는 승인요청한 날부터,
 * 관리팀·대표 차례는 앞 단계 결재가 끝난 날부터 센다. names: 직원 아이디 → 이름. 결재 중이 아니면 빈 글
 */
export function turnText(p: PaymentRow, names: ReadonlyMap<string, string>): string {
  const step = paymentStepNow(p);
  if (!step) return "";
  const id = (p.leader_now ?? "").trim();
  if (step === "leader" && !id) return "결재할 팀장 없음";
  const who = step === "leader" ? `${names.get(id) ?? id} 팀장` : step === "admin" ? "관리팀" : "대표";
  const days = daysText(step === "leader" ? requestedAt(p) : p.last_at ?? requestedAt(p));
  return `${who} 차례${days ? `, ${days}` : ""}`;
}

/** 프로젝트는 지금 누구 차례인가: 「김○○ 팀장 차례」. leaderId: 담당 팀의 지금 팀장(없으면 null). 앞 단계가 끝난 날은 목록에 없어 며칠째는 적지 않는다 */
export function projectTurnText(p: ProjectRow, leaderId: string | null, names: ReadonlyMap<string, string>): string {
  const step = projectStepNow(p);
  if (step === "done") return "";
  if (stuckNoLeader(p, leaderId)) return "결재할 팀장 없음";
  return `${step === "leader" && leaderId ? `${names.get(leaderId) ?? leaderId} ` : ""}${PROJECT_STEP_LABEL[step]} 차례`;
}

/** 목록 결재 칸의 「대기」: 누르면 지금 누구 차례인지 펼쳐 보인다. 목록에 팀장 이름을 늘 적지 않기로 한 결정(PR 30)은 그대로다 */
export function WaitingChip({ p, names }: { p: PaymentRow; names: ReadonlyMap<string, string> }) {
  return (
    <FloatDetails className="turn">
      <summary className="chip no" title="누르면 현재 결재 차례가 표시됩니다">대기</summary>
      <span className="sub">{turnText(p, names)}</span>
    </FloatDetails>
  );
}
