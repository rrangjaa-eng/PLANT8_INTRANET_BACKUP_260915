/**
 * 시스템 설정의 기본값·읽기·검사 (순수 함수, DB를 쓰지 않는다).
 * 옛 인트라넷은 이 값들을 코드에 적어 두어(common.php의 TEAMARR·fone_admin_name, 목록 화면의 2025~2029 등)
 * 바꾸려면 개발자가 필요했다. 새 시스템은 app_setting 표에 두고 경영관리가 화면에서 바꾼다.
 */
import { COMMON, MGMT_SUBTEAMS, MGMT_TEAM, nameKey, PLAN_TEAM, ROLE_ADMIN, ROLE_CEO, sameName, SUBTEAMS } from "./roles";
import { DEFAULT_PAY_DATE_REASONS, DEFAULT_PO_REASONS, DEFAULT_PROJECT_REJECT_REASONS, DEFAULT_REJECT_REASONS } from "./reasons";
import { checkTaxRules, DEFAULT_TAX_RULES, findRule, OTHER_INCOME, rulesOf, type TaxRule } from "./taxFormula";
import { josa } from "./josa";
import { toIso, YEAR_MAX, YEAR_MIN, yearInRange } from "./dates";
import { logError } from "./log";
import { readLogoKey } from "./logoRules";

/** 메일 서버 포트로 쓸 수 있는 값 (아무 포트로나 접속해 보는 데 쓰이지 않게) */
export const MAIL_PORTS = [587, 465, 25] as const;
export const isMailPort = (n: number) => (MAIL_PORTS as readonly number[]).includes(n);

export type Settings = {
  /** 목록 연도 칸의 첫 해. null = 자료가 있는 해부터 */
  yearFrom: number | null;
  /** 목록 연도 칸의 마지막 해. null = 내년 */
  yearTo: number | null;
  /** 기획실 팀 목록 (대표·관리팀은 고정) */
  teams: string[];
  /** 세금 구분과 구분별 계산식 (지급요청서의 「세금」 칸) */
  taxRules: TaxRule[];
  /** taxRules 의 이름만 뽑은 목록 (읽기 전용, 따로 저장하지 않는다) */
  taxOptions: string[];
  /** 저장된 세금 구분을 읽지 못해 기본값으로 계산 중이면 그 까닭 (읽기 전용. 화면에 경고) */
  taxRulesBroken: string;
  /** 지급요청서에서 지급희망일을 적을 때 고르는 사유 (끝에 「기타(직접 입력)」이 늘 붙는다) */
  payDateReasons: string[];
  /** 페이먼트를 반려할 때 고르는 사유 */
  rejectReasons: string[];
  /** 프로젝트를 반려하거나 승인을 취소할 때 고르는 사유 */
  projectRejectReasons: string[];
  /** PO 번호 없이 프로젝트를 승인요청할 때 고르는 사유 */
  poReasons: string[];
  mailOn: boolean;
  mailPrefix: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  mailFrom: string;
  /** 메일 본문에 넣는 인트라넷 주소. "" = 넣지 않음 */
  siteUrl: string;
  sessionHours: number;
  passMin: number;
  perProjects: number;
  perPayments: number;
  perCards: number;
  perPartners: number;
  /** 변경 기록 한 쪽 줄 수 */
  perAudit: number;
  siteName: string;
  /** 업로드한 회사 로고의 번호와 크기(logoRules). "" = 기본 로고. 이미지는 app_logo 표 */
  logo: string;
  /** 모든 화면 위에 보이는 관리팀 공지. "" = 없음 */
  notice: string;
  /** 공지를 보일 마지막 날(2026-12-31). "" = 지울 때까지 */
  noticeUntil: string;
  /**
   * 리저브 메뉴 열림. 일반 설정 묶음(SECTION_KEYS)에 넣지 않는다: 닫기는 남은 돈이 0원일 때만이라
   * 전용 저장(settings/actions.ts reserveMenuAction)이 설정 잠금 안에서 장부를 센 뒤에만 바꾼다(reserveRules.closeBlock)
   */
  reserveOn: boolean;
  /** 연차 메뉴 열림. 리저브와 같다: 닫기는 승인 대기 신청이 없을 때만이다(settings.inMenuLock) */
  leaveOn: boolean;
};

export { DEFAULT_TAX_RULES };
/** 고를 수 있는 세금 구분 이름 (지운 구분은 빼고) */
export const taxOptionsOf = (rules: readonly TaxRule[]) => rules.filter((r) => !r.off).map((r) => r.name);

export const DEFAULTS: Settings = {
  yearFrom: null,
  yearTo: null,
  teams: [...SUBTEAMS],
  taxRules: DEFAULT_TAX_RULES,
  taxOptions: taxOptionsOf(DEFAULT_TAX_RULES),
  taxRulesBroken: "",
  payDateReasons: DEFAULT_PAY_DATE_REASONS,
  rejectReasons: DEFAULT_REJECT_REASONS,
  projectRejectReasons: DEFAULT_PROJECT_REJECT_REASONS,
  poReasons: DEFAULT_PO_REASONS,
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
  perAudit: 50,
  siteName: "PLANT8",
  logo: "",
  notice: "",
  noticeUntil: "",
  // 12-24 사용자 결정: 리저브 메뉴는 닫힌 채로 배포한다
  reserveOn: false,
  // 12-30 사용자 결정: 연차 메뉴도 닫힌 채로 배포한다
  leaveOn: false,
};

/** 숫자 설정 가운데 빈칸이면 기본값을 쓰는 키. 빈칸은 저장된 값을 지우는 것으로 적는다(-1 같은 표시값을 쓰지 않는다) */
export const NUMBER_DEFAULT_KEYS = new Set<keyof Settings>(["sessionHours", "passMin", "perProjects", "perPayments", "perCards", "perPartners", "perAudit"]);
type NumberDefaultKey = "sessionHours" | "passMin" | "perProjects" | "perPayments" | "perCards" | "perPartners" | "perAudit";
/** 저장할 설정. 빈칸 기본값 키는 null(= 기본값으로 돌림)도 받는다 */
export type SettingsPatch = Partial<Omit<Settings, NumberDefaultKey>> & Partial<Record<NumberDefaultKey, number | null>>;

/** 화면에 값을 되돌려 보여 주지 않고, 변경 기록에도 남기지 않는 키 */
export const SECRET_KEYS = new Set(["smtpPass"]);
/** 메일 보내는 곳 한 벌(서로 짝이 맞아야 하는 칸). DB 를 되살려도 지금 것을 그대로 둔다(deploy/common.sh KEEP_SETTINGS, tests/restore-hold.test.ts) */
export const MAIL_LINK_KEYS = ["smtpHost", "smtpPort", "smtpUser", "smtpPass", "mailFrom"] as const satisfies readonly (keyof Settings)[];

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

/** 빈 목록도 저장된 값으로 인정한다 (사유를 모두 지우고 「기타」만 쓰는 경우) */
function listOrEmpty(v: string | undefined): string[] | null {
  if (v === undefined) return null;
  try {
    const a: unknown = JSON.parse(v);
    return Array.isArray(a) ? [...new Set(a.map((x) => String(x ?? "").trim()).filter(Boolean))] : null;
  } catch {
    return null;
  }
}

/**
 * 세금 구분 읽기. 계산식을 저장한 적이 없으면 예전에 저장한 이름 목록(taxOptions)에 기본 식을 붙이고,
 * 「기타소득」이 없으면 더한다. 저장된 식이 틀렸으면 기본값으로 돌아간다.
 */
function taxRulesOf(raw: Record<string, string>): { rules: TaxRule[]; broken: string } {
  if (raw.taxRules !== undefined) {
    let why = "";
    try {
      const list = rulesOf(JSON.parse(raw.taxRules));
      why = list ? checkTaxRules(list, false) : "저장된 값의 모양이 맞지 않습니다.";
      if (list && !why) return { rules: list, broken: "" };
    } catch {
      why = "저장된 값을 읽을 수 없습니다.";
    }
    // 관리팀이 바꾼 세율 대신 기본 세율로 금액이 나가지 않게 알린다
    logError("설정", `세금 구분을 읽지 못해 기본값으로 계산함: ${why}`);
    return { rules: DEFAULT_TAX_RULES, broken: why };
  }
  const names = listOf(raw.taxOptions);
  if (!names) return { rules: DEFAULT_TAX_RULES, broken: "" };
  // 처음 설치 때 이름이면 그 식, 아니면 계산 없음 (이름 글자로 종류를 짐작하지 않는다)
  const list = (names.includes(OTHER_INCOME) ? names : [...names, OTHER_INCOME]).map((n) => {
    const r = findRule([], n);
    return { ...r, id: r.id ?? `n:${r.name}` };
  });
  // 이름 목록으로 만든 규칙이 검사에 걸리면 조용히 기본값으로 바꾸지 않는다: 저장된 식이 틀렸을 때와 같이 알리고 페이먼트 저장을 막는다(taxSaveBlock)
  const why = checkTaxRules(list, false);
  if (!why) return { rules: list, broken: "" };
  logError("설정", `세금 구분 이름 목록을 읽지 못해 기본값으로 계산함: ${why}`);
  return { rules: DEFAULT_TAX_RULES, broken: why };
}

/**
 * 세금 구분을 읽지 못한 동안 페이먼트를 저장하지 못하게 하는 안내 (2026-12-17 사용자 결정 「저장을 막는다」).
 * 기본 세율로 셈한 금액이 그대로 저장되면 나중에 설정을 고쳐도 그 금액은 남는다. 서버(저장)와 화면(단추)이 이 한 곳을 쓴다.
 * "" = 막지 않음.
 */
export function taxSaveBlock(st: Pick<Settings, "taxRulesBroken">): string {
  if (!st.taxRulesBroken) return "";
  return `시스템 설정의 세금 구분을 읽지 못해(${st.taxRulesBroken}) 지금은 페이먼트를 저장할 수 없습니다. 관리팀에 「시스템 설정 → 페이먼트」를 확인하고 다시 저장하도록 요청해 주세요.`;
}

/** DB에 저장된 글자 값 → 설정. 없거나 읽을 수 없는 값은 기본값(화면이 깨지지 않게). */
export function parseSettings(raw: Record<string, string>): Settings {
  const d = DEFAULTS;
  const s = (k: keyof Settings) => raw[k];
  const { rules: taxRules, broken: taxRulesBroken } = taxRulesOf(raw);
  const siteName = (s("siteName") ?? "").trim() || d.siteName;
  return {
    yearFrom: intIn(s("yearFrom"), YEAR_MIN, YEAR_MAX),
    yearTo: intIn(s("yearTo"), YEAR_MIN, YEAR_MAX),
    teams: listOf(s("teams")) ?? d.teams,
    taxRules,
    taxOptions: taxOptionsOf(taxRules),
    taxRulesBroken,
    payDateReasons: listOrEmpty(s("payDateReasons")) ?? d.payDateReasons,
    rejectReasons: listOrEmpty(s("rejectReasons")) ?? d.rejectReasons,
    projectRejectReasons: listOrEmpty(s("projectRejectReasons")) ?? d.projectRejectReasons,
    poReasons: listOrEmpty(s("poReasons")) ?? d.poReasons,
    mailOn: s("mailOn") === undefined ? d.mailOn : s("mailOn") !== "N",
    // 머리말을 따로 저장한 적이 없으면 화면 이름을 따라간다 (화면 이름만 바꾸고 메일 제목은 옛 이름으로 나가지 않게)
    mailPrefix: s("mailPrefix") ?? `[${siteName} 인트라넷]`,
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
    perAudit: intIn(s("perAudit"), 5, 200) ?? d.perAudit,
    siteName,
    logo: readLogoKey(s("logo")) ? s("logo") : d.logo,
    notice: (s("notice") ?? "").trim(),
    noticeUntil: toIso(s("noticeUntil")),
    reserveOn: s("reserveOn") === undefined ? d.reserveOn : s("reserveOn") === "Y",
    leaveOn: s("leaveOn") === undefined ? d.leaveOn : s("leaveOn") === "Y",
  };
}

/**
 * 설정 화면의 묶음별 칸: 그 묶음 저장이 바꿀 수 있는 칸이자 「남이 먼저 고쳤나」를 보는 칸.
 * 예전엔 지문이 없어, 관리팀 A가 세금 구분 「t5」를 넣은 뒤 그 전에 화면을 열어 둔 B가 페이먼트 묶음을 저장하면 「t5」가 꺼졌다.
 * 저장(settings/actions.ts)은 묶음이 돌려준 칸이 이 목록 밖이면 멈춘다: 확인 칸과 저장 칸이 늘 같은 목록이다.
 */
export const SECTION_KEYS = {
  notice: ["notice", "noticeUntil"],
  years: ["yearFrom", "yearTo"],
  teams: ["teams"],
  payment: ["taxRules", "payDateReasons", "rejectReasons", "projectRejectReasons", "poReasons"],
  mail: ["mailOn", "smtpHost", "smtpPort", "smtpUser", "smtpPass", "mailFrom", "mailPrefix", "siteUrl"],
  login: ["sessionHours", "passMin"],
  logo: ["logo"],
  screen: ["siteName", "perProjects", "perPayments", "perCards", "perPartners", "perAudit"],
} as const satisfies Record<string, readonly (keyof Settings)[]>;
export type SettingsSection = keyof typeof SECTION_KEYS;
/** 묶음 이름. 화면 제목·저장 단추·저장 안내가 함께 쓴다 */
export const SECTION_NAME: Record<SettingsSection, string> = {
  notice: "공지", years: "목록 연도", teams: "팀 목록", payment: "페이먼트", mail: "메일", login: "로그인·비밀번호", logo: "회사 로고", screen: "화면",
};
/** 묶음마다의 저장 단추 이름: 「공지 저장」 */
export const sectionSave = (sec: SettingsSection) => `${SECTION_NAME[sec]} 저장`;

/** 지문에 넣을 묶음 값: 글자로 바꾼 값(비밀번호는 있는지만. 값이 화면으로 나가지 않게) */
export function sectionSnap(st: Settings, keys: readonly (keyof Settings)[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, SECRET_KEYS.has(k) ? (st[k] ? "(있음)" : "") : encodeSetting(k, st[k])]));
}

/** 설정 → DB에 저장할 글자 값 */
export function encodeSetting(k: keyof Settings, v: Settings[keyof Settings]): string {
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === "boolean") return v ? "Y" : "N";
  return v === null ? "" : String(v);
}

export { linesOf } from "./textLines";

/** 팀 이름으로 쓸 수 없는 말: 대표·관리팀은 고정 팀이고 admin·ceo는 결재 역할 값이다 */
/** 전환 전 팀 이름 바꾸기를 막을 때 화면과 서버가 같이 쓰는 안내 (settings/actions.renameTeamAction) */
export const TEAM_RENAME_WAIT =
  "예전 인트라넷과 함께 사용하는 동안(전환 전)에는 팀 이름을 바꿀 수 없습니다. 예전 인트라넷에서 들어오는 자료와 전환이 예전 이름을 다시 가져오기 때문입니다. 전환을 마친 뒤 바꿔 주세요.";

/** 팀 이름으로 못 쓰는 값. 견줄 때는 sameName(대소문자 무시): DB가 「Admin」을 admin 과 같게 보아 「Admin」 팀이 관리팀 팀장 값과 겹쳤다 */
const RESERVED_TEAM = [...MGMT_SUBTEAMS, MGMT_TEAM, PLAN_TEAM, ROLE_ADMIN, ROLE_CEO, COMMON];

/** 팀 목록 검사. 문제가 있으면 안내 문구, 없으면 "" */
export function checkTeams(teams: string[]): string {
  if (!teams.length) return "팀을 하나 이상 입력해 주세요.";
  if (teams.length > 30) return "팀은 30개까지 등록할 수 있습니다.";
  // DB는 대소문자를 가리지 않고 비교하므로 Brand·BRAND는 같은 팀이 된다(목록과 상세 권한이 어긋남)
  const low = new Map<string, string>();
  for (const t of teams) {
    const k = nameKey(t);
    if (low.has(k)) return `「${low.get(k)}」${josa(String(low.get(k)), "과와")} 「${t}」${josa(String(t), "은는")} 대소문자만 달라 같은 팀으로 봅니다. 하나만 입력해 주세요.`;
    low.set(k, t);
  }
  for (const t of teams) {
    if (t.length > 20) return `팀 이름 「${t}」${josa(String(t), "이가")} 너무 깁니다. 20자 안으로 입력해 주세요.`;
    if (RESERVED_TEAM.some((r) => sameName(r, t))) return `「${t}」${josa(String(t), "은는")} 팀 이름으로 사용할 수 없습니다. (대표·관리팀은 이미 고정으로 등록되어 있습니다)`;
    if (/[,<>"'%]/.test(t)) return `팀 이름 「${t}」에 사용할 수 없는 기호가 있습니다. (, < > " ' % 제외)`;
  }
  return "";
}

/**
 * 목록 연도 칸.
 *   - 설정의 첫 해~마지막 해는 이어서 나온다. 정하지 않은 쪽은 올해 / 내년. 올해는 항상 들어간다.
 *   - 자료(프로젝트)가 있는 해는 마지막 해보다 뒤라도 나온다 (내후년 행사·이월한 프로젝트를 고를 수 있어야 한다).
 *   - 첫 해를 정하지 않았으면 그보다 앞선 해는 자료가 있는 해만 나온다 (자료 없는 빈 해가 끼지 않게).
 *   - 지금 보고 있는 해(picked)는 칸에 없어도 넣는다 (칸이 「전체」로 잘못 보이지 않게).
 */
export function yearList(s: Pick<Settings, "yearFrom" | "yearTo">, thisYear: number, dataYears: number[], picked?: string | number | null): string[] {
  const from = Math.min(s.yearFrom ?? thisYear, thisYear);
  const to = Math.max(s.yearTo ?? thisYear + 1, thisYear);
  const set = new Set<number>(Array.from({ length: to - from + 1 }, (_, i) => from + i));
  // 받아들이는 해의 범위는 dates.ts 한 곳(YEAR_MIN~YEAR_MAX). 날짜 읽기·달력 칸과 같다 (예전엔 여기만 2000~2100)
  for (const y of dataYears) if (yearInRange(y) && (y > to || (y < from && s.yearFrom === null))) set.add(y);
  const p = Number(picked);
  if (picked !== null && picked !== undefined && /^\d{4}$/.test(String(picked)) && yearInRange(p)) set.add(p);
  return [...set].sort((a, b) => a - b).map(String);
}

/**
 * 목록이 처음 보일 해(프로젝트·페이먼트가 함께 쓴다). 연도 칸의 값 「2027+」 = 그해 것과, 해와 상관없이 아직 안 끝난 것.
 * 1월에 열어도 지난 해의 안 끝난 일이 보인다. 안 끝났다는 뜻은 목록마다 정한다(프로젝트 repo/projects.ts, 페이먼트 repo/payments.ts 의 where).
 */
export const firstYear = (thisYear: number | string) => `${thisYear}+`;
export const firstYearText = (thisYear: number | string) => `${thisYear} + 미완료 건`;
/** 연도 칸의 값을 읽는다. open: 「2027+」처럼 그해가 아닌 안 끝난 것도 함께. 모든 해(all·빈 값)와 읽을 수 없는 값은 null */
export function readYear(v: string | undefined): { year: string; open: boolean } | null {
  const m = /^(\d{4})(\+?)$/.exec(v ?? "");
  return m && { year: m[1], open: !!m[2] };
}

/**
 * 주소의 연도를 목록의 연도 조건으로. start: 주소에 연도가 없을 때의 값. 빈 값과 읽을 수 없는 값은 모든 해(all)다.
 * 「2026+」는 한 해의 이름이 아니라 처음 화면(올해와 끝나지 않은 것)이다: 지난해에 저장해 둔 주소로 열면 지난해 것에 머물러, 올해 등록한 것이 빠진 채 처음 화면처럼 보였다. 그래서 지금 해로 읽는다
 */
export const yearAsked = (v: string | undefined, start: string, thisYear: number | string): string => {
  if (v === undefined) return start;
  const y = readYear(v);
  return !y ? "all" : y.open ? firstYear(thisYear) : y.year;
};

export const allSubteamsOf = (s: Pick<Settings, "teams">): string[] => [...MGMT_SUBTEAMS, ...s.teams];
