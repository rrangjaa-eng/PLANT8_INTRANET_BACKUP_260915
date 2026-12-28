/**
 * roles.ts 규칙의 SQL 판. 목록은 SQL로 거르고 한 건 판단은 roles.ts로 하므로, 둘이 같은 규칙이어야 목록과 상세가 어긋나지 않는다.
 * SQL 조건은 이 파일에서만 만든다. 같은 답을 내는지는 tests/role-sql.test.ts가 로컬 DB로 확인한다.
 * 팀·역할 이름은 roles.ts의 상수만 쓴다(사람이 넣은 값은 모두 ? 자리로 넘긴다).
 */
import { ADMIN_SUBTEAM, CEO_SUBTEAM, COMMON, EDGE_SPACE, isMgmt, MGMT_TEAM, PLAN_TEAM, roleOf, roleTeam, ROLE_ADMIN, ROLE_CEO, teamName, type Member } from "./roles";

/** SQL 글자 값(따옴표 포함). 따옴표와 역슬래시를 SQL 글자 규칙대로 막는다 */
const lit = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
const EDGE_RE = lit(`^[${EDGE_SPACE}]+|[${EDGE_SPACE}]+$`);
/**
 * roles.teamName: 앞뒤 빈칸(JS trim() 과 같은 글자 모음: 탭·줄바꿈·전각 빈칸 포함)·NULL을 빈 값으로.
 * 이 식끼리 = 로 견주면 옛 표의 정렬 규칙(utf8mb3_general_ci)대로 대소문자를 가리지 않아 roles.sameName 과 같은 답이다.
 */
export const teamNameSql = (col: string) => `REGEXP_REPLACE(COALESCE(${col}, ''), ${EDGE_RE}, '')`;

/** 띄어쓰기를 모두 지운 값: teamNameSql 과 같은 글자 모음을 앞뒤뿐 아니라 가운데서도 지운다. JS 짝은 sort.tightOf(\s 가 같은 모음이다) */
export const noSpaceSql = (col: string) => `REGEXP_REPLACE(COALESCE(${col}, ''), ${lit(`[${EDGE_SPACE}]+`)}, '')`;

/** roles.isCommon: 공통 프로젝트 칸이 「공통」인가 */
export const commonSql = (col: string) => `(${teamNameSql(col)} = ${lit(COMMON)})`;

/**
 * 검색 칸 조건: 고른 값을 권한과 같은 식으로 견준다. 저장 글자를 그대로 견주면(subteam = ?) 앞 빈칸 붙은 옛 값·
 * 옛 「경영관리」 팀이 빠져 목록 칸에 보인 값으로 걸러도 일부가 안 나왔다. 고르는 목록도 같은 식(roleTeamSql·deptSql)으로 만든다.
 */
export const subteamIsSql = (col: string, v: string) => ({ sql: `${roleTeamSql(col)} = ?`, params: [roleTeam(v)] });
/** 국 검색: 국은 팀에서 계산한다(결정 161, roles.teamOfSubteam). 저장된 국 칸은 보지 않는다. subteamCol 은 팀 칸 */
export const deptIsSql = (subteamCol: string, v: string) => ({ sql: `${deptSql(subteamCol)} = ?`, params: [teamName(v)] });
/** 아이디 칸이 이 아이디인가(roles.sameName: 앞뒤 빈칸·대소문자 무시). 옛 자료에 「 kim」처럼 빈칸 붙은 등록자 아이디가 있다 */
export const idIsSql = (col: string, id: string) => ({ sql: `${teamNameSql(col)} = ?`, params: [teamName(id)] });
/** 두 아이디 칸이 같은 사람인가 (idIsSql 의 칸끼리 판) */
export const sameIdSql = (a: string, b: string) => `(${teamNameSql(a)} = ${teamNameSql(b)})`;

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

/** 직원 줄에 아이디가 있는가. 옛 직원 표에는 아이디가 비었거나 NULL 인 줄이 있을 수 있다 */
export const hasIdSql = (w: string) => `(${teamNameSql(`${w}neo_id`)} <> '')`;
/** 로그인할 수 있는 계정 (roles.canLogin: neo_auth 0 = 막힘). 아이디가 없는 줄은 로그인할 수 없으므로 팀장·후임으로도 세지 않는다 */
export const activeSql = (w: string) => `((${w}neo_auth IS NULL OR ${w}neo_auth <> 0) AND ${hasIdSql(w)})`;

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
    sql: `((? <> '' AND ${roleTeamSql(`${a}subteam`)} = ?) OR ${commonSql(`${a}common_project`)})`,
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
    params: [...see.params, team, team, teamName(me.neo_id)],
  };
}

/** 직원 표(별칭 w)의 사람이 프로젝트(별칭 a)를 볼 수 있는가 (roles.canSeeProject 를 SQL끼리 비교) */
export const memberSeesProjectSql = (w: string, a: string) =>
  `(${deptSql(`${w}neo_subteam`)} = ${lit(MGMT_TEAM)} OR ${commonSql(`${a}common_project`)}
    OR (${roleTeamSql(`${w}neo_subteam`)} <> '' AND ${roleTeamSql(`${w}neo_subteam`)} = ${roleTeamSql(`${a}subteam`)}))`;
