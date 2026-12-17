/**
 * 조직·역할 규칙. 옛 인트라넷은 이 판단을 화면마다 한글 문자열 비교로 흩어 두었다
 * (controllers/inc/common.php, Project.php, views/payment/index.php). 한 건 판단은 여기 roleOf 하나로 하고,
 * 목록을 거르는 SQL 조건은 옆 파일 roleSql.ts에서만 만든다(둘이 같은 답인지 tests/role-sql.test.ts가 확인).
 *
 * 권한은 '팀'(neo_subteam) 칸 하나에서 나온다.
 *   - 국(neo_team)은 팀에서 계산한다(teamOfSubteam). 저장된 국 칸은 표시용이고 권한 판단에 쓰지 않는다.
 *   - 팀장은 결재 역할 칸(neo_manager)에 「자기 팀」의 팀장 값이 적힌 사람만이다. 다른 팀 값이 적혀 있으면 팀장이 아니다.
 *   - 관리팀·대표는 팀 이름으로 정해지고, 결재 역할 칸의 admin·ceo 는 그 팀의 「팀장」 표시다(자기 건 자동 통과).
 */

export const SUBTEAMS = ["기획1팀", "기획2팀", "기획3팀", "기획4팀", "현재없음"] as const; // 옛 TEAMARR
/** 경영관리 국과 그 아래 두 팀의 이름. 판단·문구 모두 이 값을 쓴다 */
export const MGMT_TEAM = "경영관리";
export const PLAN_TEAM = "기획실";
export const CEO_SUBTEAM = "대표";
export const ADMIN_SUBTEAM = "관리팀";
export const MGMT_SUBTEAMS = [CEO_SUBTEAM, ADMIN_SUBTEAM] as const;
/** 결재 역할 칸(neo_manager)의 값: 대표·관리팀. 그 밖에는 팀 이름(그 팀 팀장)이나 빈칸(일반) */
export const ROLE_CEO = "ceo";
export const ROLE_ADMIN = "admin";

export type Member = {
  neo_no: number;
  neo_id: string;
  neo_name: string;
  neo_team: string | null;
  neo_subteam: string | null;
  neo_manager: string | null; // 'ceo' | 'admin' | 팀 이름(팀장) | '' (일반)
  neo_auth: number | null;
  neo_mail: string | null;
};

/**
 * 팀 이름의 저장 모양: 앞뒤 공백을 떼고, 비었으면 "". 팀 이름을 저장하는 곳(직원·프로젝트·법인카드)과
 * 견주는 곳은 모두 이 함수를 거친다. 옛 인트라넷 자료의 ' 기획1팀'·NULL 도 여기서 같은 값이 된다.
 */
export const teamName = (v: string | null | undefined) => (v ?? "").trim();

/**
 * 팀 이름 → 결재·권한에서 쓰는 팀. 옛 자료의 팀 「경영관리」는 관리팀으로 본다(옛 인트라넷이 그렇게 적은 계정이 있다).
 * 그 밖에는 teamName 그대로.
 */
export const roleTeam = (subteam: string | null | undefined) => {
  const t = teamName(subteam);
  return t === MGMT_TEAM ? ADMIN_SUBTEAM : t;
};

/** 팀이 속한 국: 대표·관리팀은 경영관리, 나머지는 기획실 */
export const teamOfSubteam = (subteam: string | null | undefined) =>
  ((MGMT_SUBTEAMS as readonly string[]).includes(roleTeam(subteam)) ? MGMT_TEAM : PLAN_TEAM);

/** 서브팀 이름 → 그 팀 팀장의 neo_manager 값 (옛 get_mayteamjang). 팀이 비었으면 "" */
export function leaderKeyForSubteam(subteam: string | null | undefined): string {
  const t = roleTeam(subteam);
  if (t === ADMIN_SUBTEAM) return ROLE_ADMIN;
  if (t === CEO_SUBTEAM) return ROLE_CEO;
  return t;
}

/** 지급요청을 올릴 때 본인 단계까지 자동 통과시키는 등급 */
export type RequestLevel = "ceo" | "admin" | "leader" | "staff";

export type Role = {
  /** 권한에서 쓰는 팀 (roleTeam) */
  team: string;
  /** 국 (팀에서 계산) */
  dept: string;
  /** 자기 팀의 팀장인가 (결재 역할 칸 = 자기 팀의 팀장 값) */
  leader: boolean;
  /** 자기 건 자동 통과·결재 대기 등급 */
  level: RequestLevel;
};

/** 한 사람의 권한. 아래 판단 함수는 모두 이것만 본다 */
export function roleOf(m: Pick<Member, "neo_subteam" | "neo_manager">): Role {
  const team = roleTeam(m.neo_subteam);
  const key = leaderKeyForSubteam(team);
  const leader = key !== "" && teamName(m.neo_manager) === key;
  const level: RequestLevel = !leader ? "staff" : key === ROLE_CEO ? "ceo" : key === ROLE_ADMIN ? "admin" : "leader";
  return { team, dept: teamOfSubteam(team), leader, level };
}

/** 경영관리 국: 모든 프로젝트 조회, 계산서 입력, 직원·카드 관리, 프로젝트 삭제 */
export const isMgmt = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).dept === MGMT_TEAM;
/** 관리팀: 프로젝트·지급요청의 관리팀 승인 */
export const isAdminTeam = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).team === ADMIN_SUBTEAM;
/** 대표: 대표 승인·승인 리셋 */
export const isCeo = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).team === CEO_SUBTEAM;
/** 자기 건을 올릴 때 자동 통과시키는 등급이자 결재 대기 등급 */
export const requestLevel = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).level;

/** 경영관리가 아니면 자기 팀 프로젝트와 공통 프로젝트만 본다 (옛 get_projectlist). 프로젝트의 국 칸은 보지 않는다 */
export function canSeeProject(m: Member, p: { subteam: string | null; common_project: string | null }) {
  if (isMgmt(m)) return true;
  if (teamName(p.common_project) === "common") return true;
  const mine = roleOf(m).team;
  return mine !== "" && roleTeam(p.subteam) === mine;
}

/**
 * 페이먼트의 팀장 결재를 할 팀: 작성자가 그 프로젝트를 볼 수 있으면 작성자가 지금 속한 팀,
 * 작성자 계정이 없거나 다른 팀으로 옮겨 그 프로젝트를 볼 수 없으면 프로젝트 담당 팀 (2026-12-17 결정).
 * repo/payments.ts LEADER_NOW_SQL 과 같은 규칙이다.
 */
export function approverSubteam(writer: Member | undefined, p: { subteam: string | null; common_project: string | null }) {
  return writer && canSeeProject(writer, p) ? writer.neo_subteam : p.subteam;
}

export function managerLabel(v: string | null): string {
  const t = teamName(v);
  if (!t) return "팀장아님";
  if (t === ROLE_ADMIN) return ADMIN_SUBTEAM;
  if (t === ROLE_CEO) return CEO_SUBTEAM;
  return `${t} 팀장`;
}
