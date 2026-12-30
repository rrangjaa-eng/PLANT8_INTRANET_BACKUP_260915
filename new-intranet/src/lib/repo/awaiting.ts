import "server-only";
import type { Member } from "../roles";
import { countPayments } from "./payments";
import { countProjects } from "./projects";
import { myLeaves } from "./leave";
import { getSettings } from "../settings";

/** 지금 내가 결재할 수 있는 페이먼트·프로젝트·연차 수: 결재 대기 화면(inbox/load.ts)의 세 묶음과 같은 조건이다. 메뉴 건수가 쓴다 */
export async function awaitingCount(me: Member): Promise<number> {
  const [pays, pros, leaves] = await Promise.all([countPayments({ awaitsMe: true, gyear: "all" }, me), countProjects({ awaitsMe: true, gyear: "all" }, me), leaveQueue(me)]);
  return pays + pros + leaves.length;
}

/** 지금 내가 결재할 연차·휴가. 메뉴가 닫혀 있으면 없다(대기 신청이 있으면 닫을 수 없다) */
export const leaveQueue = async (me: Member) => ((await getSettings()).leaveOn ? myLeaves(me) : []);
