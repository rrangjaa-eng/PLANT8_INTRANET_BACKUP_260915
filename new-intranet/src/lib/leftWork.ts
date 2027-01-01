import { isCommon, isMgmt, roleTeam, sameName } from "./roles";

/**
 * 직원을 막거나 다른 팀으로 옮길 때 보일, 그 사람이 등록해 남은 건 (repo/todo.leftWork 가 읽는다).
 * 세는 조건은 저장한 뒤 「결재·일정」의 표(repo/todo 의 gone)와 같다: 안내 수와 표의 수가 다르지 않게(tests/todo.test.ts 가 견준다).
 */
export const LEFT_KINDS = ["반려된 페이먼트", "승인요청 전 페이먼트", "반려된 프로젝트", "승인요청 전 프로젝트"] as const;
/** later: 행사가 남아 지금은 표에 없고 행사가 끝난 뒤 나온다 */
export type LeftItem = { what: (typeof LEFT_KINDS)[number]; later: boolean; /** 프로젝트가 없는 페이먼트 */ noProject: boolean; subteam: string | null; common_project: string | null };

/** 이 팀으로 옮겨도(null 이면 로그인을 막으면) 등록자가 이어서 처리할 수 없게 되는가 (roleSql.memberSeesProjectSql 과 같은 조건) */
const lost = (x: LeftItem, to: string | null) =>
  to === null || !(x.noProject || isMgmt({ neo_subteam: to, neo_manager: null }) || isCommon(x.common_project) || sameName(roleTeam(x.subteam), roleTeam(to)));

/** 저장 전 안내. to: 옮길 팀, null 이면 로그인 차단. 남는 것이 없으면 "" */
export function leftText(list: LeftItem[], to: string | null): string {
  const mine = list.filter((x) => lost(x, to));
  const now = LEFT_KINDS.map((what) => [what, mine.filter((x) => x.what === what && !x.later).length] as const).filter(([, n]) => n).map(([what, n]) => `${what} ${n}건`).join(", ");
  const later = mine.filter((x) => x.later).length;
  return [
    now && `이 직원이 등록한 ${now}이 남아 있습니다. 저장하면 담당 팀 팀장과 관리팀의 「결재·일정」에 표시됩니다.`,
    later && `${now ? "" : "이 직원이 등록한 "}행사가 끝나지 않은 승인요청 전 프로젝트 ${later}건은 행사가 끝난 뒤 표시됩니다.`,
  ].filter(Boolean).join(" ");
}
