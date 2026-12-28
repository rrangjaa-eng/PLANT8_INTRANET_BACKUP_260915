import "server-only";
import type { Member } from "../roles";
import { countPayments } from "./payments";
import { countProjects } from "./projects";

/** 지금 내가 결재할 수 있는 페이먼트와 프로젝트 수: 결재 대기 화면(inbox/load.ts)의 두 묶음과 같은 조건이다. 메뉴 건수와 로그인 뒤 첫 화면이 쓴다 */
export async function awaitingCount(me: Member): Promise<number> {
  const [pays, pros] = await Promise.all([countPayments({ awaitsMe: true, gyear: "all" }, me), countProjects({ awaitsMe: true, gyear: "all" }, me)]);
  return pays + pros;
}
