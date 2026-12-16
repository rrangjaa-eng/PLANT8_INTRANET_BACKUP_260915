/**
 * 조직·역할 규칙. 옛 인트라넷은 이 판단을 화면마다 한글 문자열 비교로 흩어 두었다
 * (controllers/inc/common.php, Project.php, views/payment/index.php). 여기 한곳에 모으고
 * 서버에서 매 요청마다 같은 함수로 검사한다.
 */

export const TEAMS = ["기획실", "경영관리"] as const; // 옛 KUCKARR
export const SUBTEAMS = ["기획1팀", "기획2팀", "기획3팀", "기획4팀", "현재없음"] as const; // 옛 TEAMARR
export const MGMT_SUBTEAMS = ["대표", "관리팀"] as const;
export const ALL_SUBTEAMS = [...MGMT_SUBTEAMS, ...SUBTEAMS] as const;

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

const s = (v: string | null | undefined) => (v ?? "").trim();

/** 경영관리 국: 모든 프로젝트 조회, 계산서 입력, 직원·카드 관리, 프로젝트 삭제 */
export const isMgmt = (m: Member) => s(m.neo_team) === "경영관리";
/** 관리팀: 프로젝트·지급요청의 관리팀 승인 */
export const isAdminTeam = (m: Member) => s(m.neo_subteam) === "관리팀" || s(m.neo_subteam) === "경영관리";
/** 대표: 대표 승인·승인 리셋 */
export const isCeo = (m: Member) => s(m.neo_subteam) === "대표";

/** 팀이 속한 국: 대표·관리팀은 경영관리, 나머지는 기획실 */
export const teamOfSubteam = (subteam: string) => ((MGMT_SUBTEAMS as readonly string[]).includes(s(subteam)) ? "경영관리" : "기획실");

/** 지급요청을 올릴 때 본인 단계까지 자동 통과시키는 등급 */
export type RequestLevel = "ceo" | "admin" | "leader" | "staff";
export function requestLevel(m: Member): RequestLevel {
  const lv = s(m.neo_manager);
  if (!lv) return "staff";
  if (lv === "ceo") return "ceo";
  if (lv === "admin") return "admin";
  return "leader";
}

/**
 * 자기 건을 올릴 때 자동 통과시키는 등급 (점검 B-06). 「결재 역할」이 자기 팀의 것이 아니면(예전에 어긋나게 저장된 직원)
 * 자기 건은 자동 통과시키지 않는다. 결재 대기·열람 범위는 그대로 requestLevel(결재 역할 기준)을 쓴다 (검토 12-16:
 * 다른 팀 팀장으로 지정된 사람은 그 팀 건을 계속 결재해야 한다).
 */
export function autoPassLevel(m: Member): RequestLevel {
  const lv = requestLevel(m);
  return lv !== "staff" && s(m.neo_manager) !== leaderKeyForSubteam(m.neo_subteam ?? "") ? "staff" : lv;
}

/** 서브팀 이름 → 그 팀 팀장의 neo_manager 값 (옛 get_mayteamjang) */
export function leaderKeyForSubteam(subteam: string): string {
  const t = s(subteam);
  if (t === "관리팀" || t === "경영관리") return "admin";
  if (t === "대표") return "ceo";
  return t;
}

/** 경영관리가 아니면 자기 국·팀 프로젝트와 공통 프로젝트만 본다 (옛 get_projectlist) */
export function canSeeProject(m: Member, p: { team: string | null; subteam: string | null; common_project: string | null }) {
  if (isMgmt(m)) return true;
  if (s(p.common_project) === "common") return true;
  return s(p.team) === s(m.neo_team) && s(p.subteam) === s(m.neo_subteam);
}

export function managerLabel(v: string | null): string {
  const t = s(v);
  if (!t) return "팀장아님";
  if (t === "admin") return "관리팀";
  if (t === "ceo") return "대표";
  return `${t} 팀장`;
}
