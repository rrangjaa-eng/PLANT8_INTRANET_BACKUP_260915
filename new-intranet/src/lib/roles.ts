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

/** 예전 인트라넷에서 팀이 아직 없다는 뜻으로 고르던 이름. 쓰는 직원이 없어 고르는 목록(SUBTEAMS)에서 뺐다. 이 값이 남은 자료는 그대로 읽는다(calendarRules.teamTone) */
export const NO_SUBTEAM = "현재없음";
export const SUBTEAMS = ["기획1팀", "기획2팀", "기획3팀", "기획4팀"] as const; // 옛 TEAMARR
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

/** 로그인할 수 있는 계정인가. 0 만 차단이고, 옛 자료의 빈 값(NULL)은 허용이다. SQL 판 roleSql.activeSql */
export const canLogin = (m: Pick<Member, "neo_auth">) => Number(m.neo_auth ?? 1) !== 0;

/**
 * 이름(팀·결재 역할·아이디·공통 칸)의 저장 모양: 앞뒤 빈칸을 떼고, 비었으면 "". 팀 이름을 저장하는 곳(직원·프로젝트·법인카드)과
 * 견주는 곳은 모두 이 함수를 거친다. 옛 인트라넷 자료의 ' 기획1팀'·NULL 도 여기서 같은 값이 된다.
 * 빈칸으로 보는 글자는 JS trim() 그대로(탭·줄바꿈·전각 빈칸 포함)이고, SQL 판 roleSql.teamNameSql 이 같은 글자 모음(EDGE_SPACE)을 쓴다.
 */
export const teamName = (v: string | null | undefined) => (v ?? "").trim();
/** teamName 이 떼는 글자 모음을 SQL 정규식(MySQL ICU)으로 적은 것. JS trim() 의 모음(공백 류 \p{Z}·탭·줄바꿈·FEFF)과 같다 */
export const EDGE_SPACE = "\\t\\n\\x{0B}\\f\\r\\p{Z}\\x{FEFF}";

/**
 * 두 이름이 같은가: 앞뒤 빈칸과 대소문자를 가리지 않는다(결정 130: 대소문자만 달라도 같은 팀. 옛 표의 정렬 규칙 utf8mb3_general_ci 가
 * SQL에서 그렇게 견주므로 JS 판도 같게 한다). 팀·결재 역할·아이디·공통 칸을 견주는 곳은 모두 이것(또는 열쇠 nameKey)만 쓴다.
 * SQL 판은 roleSql 의 teamNameSql 끼리 = 로 견주기(정렬 규칙이 대소문자를 가리지 않는다). 같은 답인지 tests/role-sql.test.ts 가 본다.
 */
export const nameKey = (v: string | null | undefined) => teamName(v).toLowerCase();
export const sameName = (a: string | null | undefined, b: string | null | undefined) => nameKey(a) === nameKey(b);

/** 아이디(등록자·등록자·결재자 칸과 로그인 아이디)가 같은 사람인가: 이름과 같은 규칙(SQL 판 roleSql.idIsSql·sameIdSql) */
export const sameId = sameName;

/** 공통 프로젝트 칸(common_project)의 「공통」 값과, 그 판단 하나 (SQL 판 roleSql.commonSql) */
export const COMMON = "common";
export const isCommon = (v: string | null | undefined) => sameName(v, COMMON);
/** 팀 프로젝트(공통 아님)의 저장 값 */
export const TEAM_ONLY = "team";
/** 공통 칸의 저장 모양: 읽는 규칙(isCommon)으로 판단해 COMMON·TEAM_ONLY 둘 중 하나로 (저장·복사·전환 정리가 같이 쓴다) */
export const commonValue = (v: string | null | undefined) => (isCommon(v) ? COMMON : TEAM_ONLY);

/**
 * 팀 이름 → 결재·권한에서 쓰는 팀. 옛 자료의 팀 「경영관리」는 관리팀으로 본다(옛 인트라넷이 그렇게 적은 계정이 있다).
 * 그 밖에는 teamName 그대로.
 */
export const roleTeam = (subteam: string | null | undefined) => {
  const t = teamName(subteam);
  return sameName(t, MGMT_TEAM) ? ADMIN_SUBTEAM : t;
};

/** 팀이 속한 국: 대표·관리팀은 경영관리, 나머지는 기획실 */
export const teamOfSubteam = (subteam: string | null | undefined) =>
  (MGMT_SUBTEAMS.some((t) => sameName(t, roleTeam(subteam))) ? MGMT_TEAM : PLAN_TEAM);

/**
 * 팀 고르는 칸의 목록: 같은 팀(sameName)은 한 번만, 설정 목록(order)에 있으면 그 글자로, 설정 차례대로(없는 팀은 뒤).
 * 옛 자료의 「 기획1팀」·「brand」 도 설정의 「기획1팀」·「Brand」 하나로 보여, 고치는 화면에서 팀 칸이 「선택」으로 비지 않는다.
 */
export function teamChoices(order: readonly string[], names: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    const t = teamName(n);
    if (t && !out.some((x) => sameName(x, t))) out.push(order.find((o) => sameName(o, t)) ?? t);
  }
  const at = (t: string) => {
    const i = order.findIndex((o) => sameName(o, t));
    return i < 0 ? order.length : i;
  };
  return out.sort((a, b) => at(a) - at(b));
}
/** 저장된 팀 값(v)과 같은 팀인 고르는 칸 값. 목록에 없으면 "" */
export const choiceOf = (choices: readonly string[], v: string | null | undefined) => choices.find((t) => sameName(t, v)) ?? "";

/** 화면의 「국」 칸: 팀에서 계산한 국(결정 161). 팀이 비었으면 빈칸(옛 국 칸 값은 보이지 않는다) */
export const deptLabel = (subteam: string | null | undefined) => (teamName(subteam) ? teamOfSubteam(subteam) : "");

/** 서브팀 이름 → 그 팀 팀장의 neo_manager 값 (옛 get_mayteamjang). 팀이 비었으면 "". 견줄 때는 sameName·nameKey 로 */
export function leaderKeyForSubteam(subteam: string | null | undefined): string {
  const t = roleTeam(subteam);
  if (sameName(t, ADMIN_SUBTEAM)) return ROLE_ADMIN;
  if (sameName(t, CEO_SUBTEAM)) return ROLE_CEO;
  return t;
}

/** 관리팀·대표 팀에서 하나뿐인 「팀장」이 그 표시를 잃을 때의 안내(members.soleLead). 직원 수정 화면과 삭제 확인 글이 같이 쓴다 */
export const noLeadText = (team: string) =>
  `${team} 승인은 그대로 할 수 있습니다. 다만 「${team}」 팀에 팀장 결재를 할 사람이 없어져, 담당 팀이 「${team}」인 프로젝트와 그 페이먼트는 승인요청할 수 없게 됩니다.`;

/**
 * 이렇게 저장해도 결재하던 자리(팀장 값 key)를 그대로 지키는가. 직원 현황의 안내(LeaderGap)와 저장(repo/members.updateMember)이 함께 쓴다.
 * 대표 승인은 「팀장」 표시가 아니라 팀이 대표인 사람이 한다(isCeo): 「팀장아님」으로 바꿔도 자리는 비지 않는다.
 */
export const keepsSeat = (key: string, v: { subteam: string | null | undefined; leader: boolean; allowed: boolean }) =>
  v.allowed && sameName(leaderKeyForSubteam(v.subteam), key) && (v.leader || sameName(key, ROLE_CEO));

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
  const leader = key !== "" && sameName(m.neo_manager, key);
  const level: RequestLevel = !leader ? "staff" : key === ROLE_CEO ? "ceo" : key === ROLE_ADMIN ? "admin" : "leader";
  return { team, dept: teamOfSubteam(team), leader, level };
}

/** 경영관리 국(대표·관리팀): 모든 프로젝트·페이먼트 조회, 계산서 입력, 법인카드 관리. 직원 현황은 관리팀만(isAdminTeam, 2026-11-26 결정) */
export const isMgmt = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).dept === MGMT_TEAM;
/** 관리팀: 프로젝트·지급요청의 관리팀 승인 */
export const isAdminTeam = (m: Pick<Member, "neo_subteam" | "neo_manager">) => sameName(roleOf(m).team, ADMIN_SUBTEAM);
/** 대표: 대표 승인·승인 리셋 */
export const isCeo = (m: Pick<Member, "neo_subteam" | "neo_manager">) => sameName(roleOf(m).team, CEO_SUBTEAM);
/** 자기 건을 올릴 때 자동 통과시키는 등급이자 결재 대기 등급 */
export const requestLevel = (m: Pick<Member, "neo_subteam" | "neo_manager">) => roleOf(m).level;

/** 경영관리가 아니면 자기 팀 프로젝트와 공통 프로젝트만 본다 (옛 get_projectlist). 프로젝트의 국 칸은 보지 않는다 */
export function canSeeProject(m: Member, p: { subteam: string | null; common_project: string | null }) {
  if (isMgmt(m)) return true;
  if (isCommon(p.common_project)) return true;
  const mine = roleOf(m).team;
  return mine !== "" && sameName(roleTeam(p.subteam), mine);
}

/**
 * 계산서 발행일·금액을 볼 수 있는가: 관리팀·대표와 담당 팀 (사용자 결정 2026-12-28 「담당 팀에게만 보이기」).
 * 건별 내역 이야기다: 목록의 계산서 합계와 선수금 안내는 공통 프로젝트를 보는 다른 팀에도 예전처럼 보인다(사용자 결정 2026-12-28).
 * 건별 내역은 공통 프로젝트라도 다른 팀에는 보이지 않는다(공통은 화면을 함께 볼 뿐 담당은 그대로다). 적고 고치는 것은 관리팀·대표만.
 */
export const seesInvoices = (m: Member, p: { subteam: string | null }) => canSeeProject(m, { subteam: p.subteam, common_project: null });

/**
 * 페이먼트의 팀장 결재를 할 팀: 등록자가 그 프로젝트를 볼 수 있으면 등록자가 지금 속한 팀,
 * 등록자 계정이 없거나 다른 팀으로 옮겨 그 프로젝트를 볼 수 없으면 프로젝트 담당 팀 (2026-12-17 결정).
 * 팀장 승인이 나기 전까지의 규칙이다(repo/payments.ts APPROVER_TEAM_SQL 이 SQL 판). 승인이 난 뒤에는 등록자가 팀을 옮겨도
 * 그때 적어 둔 결재한 팀(app_payment_team)으로 본다(repo/payments.ts SEE_TEAM_SQL).
 */
export function approverSubteam(writer: Member | undefined, p: { subteam: string | null; common_project: string | null }) {
  return writer && canSeeProject(writer, p) ? writer.neo_subteam : p.subteam;
}

/** 화면 위에 보이는 「김○○, 기획1팀, 팀장」: 지금 어떤 자격으로 보고 있는지(불편-122). 권한과 같은 roleOf 로 만든다 */
export function whoLabel(m: Pick<Member, "neo_name" | "neo_subteam" | "neo_manager">): string {
  const { team, leader, level } = roleOf(m);
  const place = team || "팀 없음";
  // 대표 팀의 대표 본인은 「대표」 한 번만
  return [teamName(m.neo_name), ...(level === "ceo" ? [CEO_SUBTEAM] : [isCeo(m) ? `${CEO_SUBTEAM} 팀` : place, leader ? "팀장" : "직원"])].join(", ");
}

export function managerLabel(v: string | null): string {
  const t = teamName(v);
  if (!t) return "팀장 아님";
  if (sameName(t, ROLE_ADMIN)) return ADMIN_SUBTEAM;
  if (sameName(t, ROLE_CEO)) return CEO_SUBTEAM;
  return `${t} 팀장`;
}
