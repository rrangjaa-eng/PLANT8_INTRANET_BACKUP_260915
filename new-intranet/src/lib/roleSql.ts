/**
 * roles.ts 규칙의 SQL 판. 목록은 SQL로 거르고 한 건 판단은 roles.ts로 하므로, 둘이 같은 규칙이어야 목록과 상세가 어긋나지 않는다.
 * SQL 조건은 이 파일에서만 만든다. 같은 답을 내는지는 tests/role-sql.test.ts가 로컬 DB로 확인한다.
 * 팀·역할 이름은 roles.ts의 상수만 쓴다(사람이 넣은 값은 모두 ? 자리로 넘긴다).
 */
import { ADMIN_SUBTEAM, CEO_SUBTEAM, isMgmt, MGMT_TEAM, PLAN_TEAM, roleOf, ROLE_ADMIN, ROLE_CEO, type Member } from "./roles";

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** roles.teamName: 앞뒤 공백·NULL을 빈 값으로 */
export const teamNameSql = (col: string) => `TRIM(COALESCE(${col}, ''))`;

/** roles.roleTeam: 옛 팀 「경영관리」는 관리팀으로 */
export const roleTeamSql = (subteam: string) =>
  `(CASE WHEN ${teamNameSql(subteam)} = ${lit(MGMT_TEAM)} THEN ${lit(ADMIN_SUBTEAM)} ELSE ${teamNameSql(subteam)} END)`;

/** 팀 이름 식 → 그 팀 팀장의 결재 역할 값 (roles.leaderKeyForSubteam) */
export const leaderKeySql = (subteam: string) =>
  `(CASE ${roleTeamSql(subteam)} WHEN ${lit(ADMIN_SUBTEAM)} THEN ${lit(ROLE_ADMIN)} WHEN ${lit(CEO_SUBTEAM)} THEN ${lit(ROLE_CEO)} ELSE ${roleTeamSql(subteam)} END)`;

/** 팀 이름 식 → 국 (roles.teamOfSubteam) */
export const deptSql = (subteam: string) =>
  `(CASE WHEN ${roleTeamSql(subteam)} IN (${lit(CEO_SUBTEAM)}, ${lit(ADMIN_SUBTEAM)}) THEN ${lit(MGMT_TEAM)} ELSE ${lit(PLAN_TEAM)} END)`;

/** 팀 이름 식이 관리팀인가 (roles.isAdminTeam) */
export const adminTeamSql = (subteam: string) => `(${roleTeamSql(subteam)} = ${lit(ADMIN_SUBTEAM)})`;

/** 팀 이름 식이 대표인가 (roles.isCeo) */
export const ceoTeamSql = (subteam: string) => `(${roleTeamSql(subteam)} = ${lit(CEO_SUBTEAM)})`;

/** 로그인할 수 있는 계정 (neo_auth 0 = 막힘) */
export const activeSql = (w: string) => `(${w}neo_auth IS NULL OR ${w}neo_auth <> 0)`;

/** 직원 표(별칭 w)의 사람이 자기 팀의 팀장인가 (roles.roleOf().leader) */
export const isLeaderSql = (w: string) =>
  `(${leaderKeySql(`${w}neo_subteam`)} <> '' AND ${teamNameSql(`${w}neo_manager`)} = ${leaderKeySql(`${w}neo_subteam`)})`;

/**
 * 팀 이름 식(team)의 팀장 아이디. 로그인할 수 있는 사람 가운데 직원 번호가 빠른 한 명 (members.leaderIdForSubteam 과 같다).
 * 팀이 비었으면 NULL.
 */
export const leaderIdSql = (team: string) => `(SELECT L.neo_id FROM fone_member L
  WHERE ${activeSql("L.")} AND ${isLeaderSql("L.")} AND ${leaderKeySql("L.neo_subteam")} = ${leaderKeySql(team)} AND ${leaderKeySql(team)} <> ''
  ORDER BY L.neo_no ASC LIMIT 1)`;

/**
 * 이 사람이 볼 수 있는 프로젝트만 (roles.canSeeProject). a 는 프로젝트 표 별칭("p.", "B.", "").
 * 경영관리는 조건 없음(null).
 */
export function seeProjectWhere(a: string, me: Member): { sql: string; params: string[] } | null {
  if (isMgmt(me)) return null;
  const team = roleOf(me).team;
  return {
    sql: `((? <> '' AND ${roleTeamSql(`${a}subteam`)} = ?) OR ${teamNameSql(`${a}common_project`)} = 'common')`,
    params: [team, team],
  };
}

/**
 * 이 사람이 볼 수 있는 법인카드 사용만 (rules.canSeeCardUse). a 는 CARD_USED 별칭, b 는 LEFT JOIN 한 fone_project 별칭.
 * 행사가 있으면 그 행사를 볼 수 있을 때, 행사가 없으면(일반관리비·접대비, 행사가 지워진 내역) 사용 팀이 「대표」가 아니고
 * 사용 팀이 내 팀이거나 내가 등록한 것. 경영관리는 조건 없음(null).
 */
export function seeCardWhere(a: string, b: string, me: Member): { sql: string; params: string[] } | null {
  const see = seeProjectWhere(b, me);
  if (!see) return null;
  const team = roleOf(me).team;
  return {
    sql: `((${b}pro_num IS NOT NULL AND ${see.sql})
          OR (${b}pro_num IS NULL AND NOT ${ceoTeamSql(`${a}neo_subteam`)}
              AND ((? <> '' AND ${roleTeamSql(`${a}neo_subteam`)} = ?) OR ${teamNameSql(`${a}writeID`)} = ?)))`,
    params: [...see.params, team, team, me.neo_id.trim()],
  };
}

/** 직원 표(별칭 w)의 사람이 프로젝트(별칭 a)를 볼 수 있는가 (roles.canSeeProject 를 SQL끼리 비교) */
export const memberSeesProjectSql = (w: string, a: string) =>
  `(${deptSql(`${w}neo_subteam`)} = ${lit(MGMT_TEAM)} OR ${teamNameSql(`${a}common_project`)} = 'common'
    OR (${roleTeamSql(`${w}neo_subteam`)} <> '' AND ${roleTeamSql(`${w}neo_subteam`)} = ${roleTeamSql(`${a}subteam`)}))`;
