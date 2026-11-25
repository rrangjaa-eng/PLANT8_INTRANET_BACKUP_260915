/**
 * 시스템 설정의 기본값·읽기·검사 (순수 함수, DB를 쓰지 않는다).
 * 옛 인트라넷은 이 값들을 코드에 적어 두어(common.php의 TEAMARR·fone_admin_name, 목록 화면의 2025~2029 등)
 * 바꾸려면 개발자가 필요했다. 새 시스템은 app_setting 표에 두고 경영관리가 화면에서 바꾼다.
 */
import { MGMT_SUBTEAMS, SUBTEAMS } from "./roles";

export type Settings = {
  /** 목록 년도 칸의 첫 해. null = 자료가 있는 가장 이른 해 */
  yearFrom: number | null;
  /** 목록 년도 칸의 마지막 해. null = 내년 */
  yearTo: number | null;
  /** 프로젝트 번호 앞 두 자리. "" = 등록한 해 */
  codeYear: string;
  /** codeYear를 정한 해(4자리). 해가 바뀌면 지정이 저절로 풀려 등록한 해로 돌아간다 */
  codeYearSetIn: string;
  /** 기획실 팀 목록 (대표·관리팀은 고정) */
  teams: string[];
  /** 결재 기록이 없는 옛 지급요청서의 결재란 이름. "" = 지금 관리팀·대표 역할인 직원 이름 */
  signAdmin: string;
  signCeo: string;
  taxOptions: string[];
  mailOn: boolean;
  mailPrefix: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  mailFrom: string;
  /** 반려 메일 본문에 넣는 인트라넷 주소. "" = 넣지 않음 */
  siteUrl: string;
  sessionHours: number;
  passMin: number;
  perProjects: number;
  perPayments: number;
  perCards: number;
  perPartners: number;
  siteName: string;
};

export const DEFAULT_TAX = ["없음", "부가세", "원천징수세액(당사자)", "원천징수세액(Client)", "도우미 세액징수"];

export const DEFAULTS: Settings = {
  yearFrom: null,
  yearTo: null,
  codeYear: "",
  codeYearSetIn: "",
  teams: [...SUBTEAMS],
  signAdmin: "",
  signCeo: "",
  taxOptions: DEFAULT_TAX,
  mailOn: true,
  mailPrefix: "[PLANT8 인트라넷]",
  smtpHost: "",
  smtpPort: 587,
  smtpUser: "",
  smtpPass: "",
  mailFrom: "",
  siteUrl: "",
  sessionHours: 24,
  passMin: 4,
  perProjects: 20,
  perPayments: 20,
  perCards: 20,
  perPartners: 30,
  siteName: "PLANT8",
};

/** 화면에 값을 되돌려 보여 주지 않고, 변경 기록에도 남기지 않는 키 */
export const SECRET_KEYS = new Set(["smtpPass"]);

const intIn = (v: string | undefined, min: number, max: number): number | null => {
  if (v === undefined || !/^\d{1,6}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n >= min && n <= max ? n : null;
};

function listOf(v: string | undefined): string[] | null {
  if (v === undefined) return null;
  try {
    const a: unknown = JSON.parse(v);
    if (!Array.isArray(a)) return null;
    const out = a.map((x) => String(x ?? "").trim()).filter(Boolean);
    return out.length ? [...new Set(out)] : null;
  } catch {
    return null;
  }
}

/** DB에 저장된 글자 값 → 설정. 없거나 읽을 수 없는 값은 기본값(화면이 깨지지 않게). */
export function parseSettings(raw: Record<string, string>): Settings {
  const d = DEFAULTS;
  const s = (k: keyof Settings) => raw[k];
  return {
    yearFrom: intIn(s("yearFrom"), 2000, 2100),
    yearTo: intIn(s("yearTo"), 2000, 2100),
    codeYear: /^\d{2}$/.test(s("codeYear") ?? "") ? (s("codeYear") as string) : "",
    codeYearSetIn: /^\d{4}$/.test(s("codeYearSetIn") ?? "") ? (s("codeYearSetIn") as string) : "",
    teams: listOf(s("teams")) ?? d.teams,
    signAdmin: s("signAdmin") ?? d.signAdmin,
    signCeo: s("signCeo") ?? d.signCeo,
    taxOptions: listOf(s("taxOptions")) ?? d.taxOptions,
    mailOn: s("mailOn") === undefined ? d.mailOn : s("mailOn") !== "N",
    mailPrefix: s("mailPrefix") ?? d.mailPrefix,
    smtpHost: s("smtpHost") ?? d.smtpHost,
    smtpPort: intIn(s("smtpPort"), 1, 65535) ?? d.smtpPort,
    smtpUser: s("smtpUser") ?? d.smtpUser,
    smtpPass: s("smtpPass") ?? d.smtpPass,
    mailFrom: s("mailFrom") ?? d.mailFrom,
    siteUrl: /^https?:\/\/[^\s]+$/.test(s("siteUrl") ?? "") ? (s("siteUrl") as string).replace(/\/+$/, "") : d.siteUrl,
    sessionHours: intIn(s("sessionHours"), 1, 720) ?? d.sessionHours,
    passMin: intIn(s("passMin"), 4, 32) ?? d.passMin,
    perProjects: intIn(s("perProjects"), 5, 200) ?? d.perProjects,
    perPayments: intIn(s("perPayments"), 5, 200) ?? d.perPayments,
    perCards: intIn(s("perCards"), 5, 200) ?? d.perCards,
    perPartners: intIn(s("perPartners"), 5, 200) ?? d.perPartners,
    siteName: (s("siteName") ?? "").trim() || d.siteName,
  };
}

/** 설정 → DB에 저장할 글자 값 */
export function encodeSetting(k: keyof Settings, v: Settings[keyof Settings]): string {
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === "boolean") return v ? "Y" : "N";
  return v === null ? "" : String(v);
}

/** 한 줄에 하나씩 적은 목록 → 배열 (빈 줄·앞뒤 공백·중복 제거) */
export function linesOf(v: string): string[] {
  return [...new Set(v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))];
}

/** 팀 이름으로 쓸 수 없는 말: 대표·관리팀은 고정 팀이고 admin·ceo는 결재 역할 값이다 */
const RESERVED_TEAM = new Set<string>([...MGMT_SUBTEAMS, "경영관리", "기획실", "admin", "ceo", "common"]);

/** 팀 목록 검사. 문제가 있으면 안내 문구, 없으면 "" */
export function checkTeams(teams: string[]): string {
  if (!teams.length) return "팀을 하나 이상 적어 주세요.";
  if (teams.length > 30) return "팀은 30개까지 둘 수 있습니다.";
  for (const t of teams) {
    if (t.length > 20) return `팀 이름 「${t}」이 너무 깁니다. 20자 안으로 적어 주세요.`;
    if (RESERVED_TEAM.has(t)) return `「${t}」은 팀 이름으로 쓸 수 없습니다. (대표·관리팀은 이미 고정으로 들어 있습니다)`;
    if (/[,<>"'%]/.test(t)) return `팀 이름 「${t}」에 쓸 수 없는 기호가 있습니다. (, < > " ' % 제외)`;
  }
  return "";
}

export function checkTaxOptions(list: string[]): string {
  if (!list.length) return "세금 구분을 하나 이상 적어 주세요.";
  if (list.length > 20) return "세금 구분은 20개까지 둘 수 있습니다.";
  // QUOTATION_PAYMENT.tax 칸이 45자
  for (const t of list) if (t.length > 45) return `세금 구분 「${t}」이 너무 깁니다. 45자 안으로 적어 주세요.`;
  return "";
}

/** 목록 년도 칸: 첫 해~마지막 해. 정하지 않은 쪽은 자료의 가장 이른 해 / 내년. 올해는 항상 들어간다. */
export function yearList(s: Pick<Settings, "yearFrom" | "yearTo">, thisYear: number, dataMin: number | null): string[] {
  const from = Math.min(s.yearFrom ?? dataMin ?? thisYear, thisYear);
  const to = Math.max(s.yearTo ?? thisYear + 1, thisYear);
  return Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
}

/** 지정한 번호 연도가 지금도 살아 있는지: 정한 해(한국 시간) 안에서만 쓴다 */
export const codeYearActive = (s: Pick<Settings, "codeYear" | "codeYearSetIn">, kst: string) =>
  !!s.codeYear && s.codeYearSetIn === kst.slice(0, 4);

/** 프로젝트 번호 앞 두 자리: 지정한 해가 살아 있으면 그 해, 아니면 등록 시각(KST)의 해 */
export const codePrefix = (s: Pick<Settings, "codeYear" | "codeYearSetIn">, kst: string) =>
  codeYearActive(s, kst) ? s.codeYear : kst.slice(2, 4);

export const allSubteamsOf = (s: Pick<Settings, "teams">): string[] => [...MGMT_SUBTEAMS, ...s.teams];
