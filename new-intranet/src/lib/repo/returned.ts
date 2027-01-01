/** 프로젝트를 다시(또는 처음) 승인요청하는 데 드는 것: 실행가·견적 화면이 목록으로 돌아가지 않고 사유를 보이고 승인요청까지 할 수 있게 */
import { one } from "@/lib/db";
import { sameId, type Member } from "@/lib/roles";
import { roundSql } from "@/lib/round";
import { PROJECT_REJECT_LABEL, projectActions, projectReturned, type ProjectRejectAction } from "@/lib/rules";
import { leaderMap, leaderOf } from "./members";
import { approvalLog, projectSeen, requestSums, writerGone, type Project } from "./projects";

export async function requestInfo(me: Member, p: Project) {
  const [log, leaders, gone, seen, sums, r] = await Promise.all([
    approvalLog("project", p.pro_num), leaderMap(), writerGone(p.pro_num), projectSeen([p]), requestSums([p.pro_num]),
    one<{ round: number }>(`SELECT ${roundSql("project", "?")} AS round`, [p.pro_num]),
  ]);
  const own = sums.get(p.pro_num) ?? null;
  const last = log.at(-1), leader = leaderOf(leaders, p.subteam);
  return {
    /** 반려되어 돌아와 있으면 무엇을·누가·왜 */
    returned: last && projectReturned({ ...p, last_action: last.action }) ? { what: PROJECT_REJECT_LABEL[last.action as ProjectRejectAction], who: last.actor_name, why: last.reason ?? "" } : null,
    /** 지금 이 사람이 승인요청할 수 있으면 ProjectApprove 에 넘길 것(목록과 같은 규칙). 견적 항목이 없으면 누를 수 없다 */
    ask: projectActions(me, p, leader, gone).includes("manager")
      ? { round: Number(r?.round ?? 0), seen: seen.get(p.pro_num) ?? "", proxy: gone && !sameId(p.writeid, me.neo_id), sums: own, off: !leader || !own?.lines }
      : null,
  };
}
export type RequestInfo = Awaited<ReturnType<typeof requestInfo>>;
