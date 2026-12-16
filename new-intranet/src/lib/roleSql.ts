/**
 * roles.ts 규칙의 SQL 판. 목록은 SQL로 거르고 한 건 판단은 roles.ts로 하므로, 둘이 같은 규칙이어야 목록과 상세가 어긋나지 않는다.
 * SQL 조건은 이 파일에서만 만든다. 같은 답을 내는지는 tests/role-sql.test.ts가 로컬 DB로 확인한다.
 * 팀·역할 이름은 roles.ts의 상수만 쓴다(사람이 넣은 값은 모두 ? 자리로 넘긴다).
 */
import { ADMIN_SUBTEAM, CEO_SUBTEAM, isMgmt, MGMT_TEAM, ROLE_ADMIN, ROLE_CEO, type Member } from "./roles";

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const t = (col: string) => `TRIM(COALESCE(${col}, ''))`;

/**
 * 이 사람이 볼 수 있는 프로젝트만 (roles.canSeeProject). a 는 프로젝트 표 별칭("p.", "B.", "").
 * 경영관리는 조건 없음(null).
 */
export function seeProjectWhere(a: string, me: Member): { sql: string; params: string[] } | null {
  if (isMgmt(me)) return null;
  // canSeeProject 처럼 앞뒤 공백·NULL을 빈 값으로 맞춰 견준다(옛 자료에 앞 공백이 있으면 목록과 상세가 어긋났다. 검토 12-16)
  return {
    sql: `((${t(`${a}team`)} = ? AND ${t(`${a}subteam`)} = ?) OR ${t(`${a}common_project`)} = 'common')`,
    params: [(me.neo_team ?? "").trim(), (me.neo_subteam ?? "").trim()],
  };
}

/** 직원 표(별칭 w)의 사람이 프로젝트(별칭 a)를 볼 수 있는가 (roles.canSeeProject 를 SQL끼리 비교) */
export const memberSeesProjectSql = (w: string, a: string) =>
  `(${t(`${w}neo_team`)} = ${lit(MGMT_TEAM)} OR ${t(`${a}common_project`)} = 'common'
    OR (${t(`${w}neo_team`)} = ${t(`${a}team`)} AND ${t(`${w}neo_subteam`)} = ${t(`${a}subteam`)}))`;

/** 팀 이름 식 → 그 팀 팀장의 결재 역할 값 (roles.leaderKeyForSubteam) */
export const leaderKeySql = (subteam: string) =>
  `CASE WHEN TRIM(${subteam}) IN (${lit(ADMIN_SUBTEAM)}, ${lit(MGMT_TEAM)}) THEN ${lit(ROLE_ADMIN)} WHEN TRIM(${subteam}) = ${lit(CEO_SUBTEAM)} THEN ${lit(ROLE_CEO)} ELSE TRIM(${subteam}) END`;

/** 팀 이름 식이 관리팀인가 (roles.isAdminTeam) */
export const adminTeamSql = (subteam: string) => `TRIM(${subteam}) IN (${lit(ADMIN_SUBTEAM)}, ${lit(MGMT_TEAM)})`;

/** 팀 이름 식이 대표인가 (roles.isCeo) */
export const ceoTeamSql = (subteam: string) => `COALESCE(TRIM(${subteam}),'') = ${lit(CEO_SUBTEAM)}`;

/** 로그인할 수 있는 계정 (neo_auth 0 = 막힘) */
export const activeSql = (w: string) => `(${w}neo_auth IS NULL OR ${w}neo_auth <> 0)`;
