/**
 * 업무 규칙(순수 함수). 옛 인트라넷의 화면 버튼 노출 조건을 그대로 옮겼고,
 * 새 시스템은 버튼을 그릴 때와 서버에서 실행할 때 같은 함수를 쓴다.
 * 근거: Project.php list(), views/payment/index.php, Confirm_m.php, Payment_m.php, Card.php
 */
import { isAdminTeam, isCeo, isMgmt, requestLevel, type Member } from "./roles";

const yes = (v: string | null | undefined) => (v ?? "").trim() === "Y";

/* ───────── 금액 계산 (옛 regist.js sumexe/tobenefit, 서버에서 다시 계산) ───────── */

export function toInt(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : 0;
  const t = String(v ?? "").replace(/[^0-9-]/g, "");
  if (!t || t === "-") return 0;
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : 0;
}

export function lineAmounts(input: { price: unknown; qty: unknown; days: unknown; execute?: unknown }) {
  const price = toInt(input.price);
  const qty = toInt(input.qty);
  const days = toInt(input.days);
  const expect = price * qty * days;
  const execute = toInt(input.execute ?? 0);
  return { price, qty, days, expect, execute, benefit: expect - execute };
}

/** 수익률: (견적 − 실행) / 견적 × 100. 옛 화면처럼 0 이하이면 0으로 둔다. */
export function profitRate(expect: number, execute: number): number {
  const b = expect - execute;
  if (b > 0 && expect > 0) return (b / expect) * 100;
  return 0;
}

/* ───────── 프로젝트 4단 승인 ───────── */

export type ProjectFlags = {
  writeid: string | null;
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
};

export type ProjectAction = "manager" | "leader" | "admin" | "ceo" | "ceoCancel";

/**
 * 프로젝트 승인 버튼. projectLeaderId = 그 프로젝트 담당 팀의 팀장(공통 프로젝트도 담당 팀 팀장만 승인).
 * 순서: 담당 승인요청 → 팀장 → 관리팀 → 대표. 담당 팀에 팀장이 없으면 팀장 단계는 건너뛴다.
 */
export function projectActions(m: Member, p: ProjectFlags, projectLeaderId: string | null): ProjectAction[] {
  const out: ProjectAction[] = [];
  const mgr = yes(p.confirm_manager);
  const kj = yes(p.confirm_kuckjang);
  const adm = yes(p.confirm_admin);
  if ((p.writeid ?? "").trim() === m.neo_id && !mgr) out.push("manager");
  if (projectLeaderId === m.neo_id && mgr && !kj && !adm) out.push("leader");
  if ((m.neo_subteam ?? "").trim() === "관리팀" && mgr && !adm && (kj || !projectLeaderId)) out.push("admin");
  if (isCeo(m) && adm && !yes(p.confirm_ceo)) out.push("ceo");
  if (isCeo(m) && adm && yes(p.confirm_ceo)) out.push("ceoCancel");
  return out;
}

/** 프로젝트 내용 수정: 관리팀·대표 승인이 끝나면 경영관리만 (계산서 입력 등) */
export function canEditProject(m: Member, p: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">): boolean {
  return isMgmt(m) || !projectLocked(p);
}

export function canDeleteProject(m: Member, p: ProjectFlags): boolean {
  if (isMgmt(m)) return true;
  return (p.writeid ?? "").trim() === m.neo_id && !yes(p.confirm_manager) && !yes(p.confirm_admin);
}

/** 관리팀·대표 승인이 나면 실행 견적이 잠긴다 */
export const projectLocked = (p: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) => yes(p.confirm_admin) || yes(p.confirm_ceo);

/* ───────── 견적 줄 ───────── */

export const LINE_STATUS = {
  registered: "페이먼트등록",
  draft: "임시저장",
  requested: "팀장승인요청중",
  leader: "팀장승인",
  admin: "관리팀승인",
  ceo: "대표승인",
  leaderRejected: "팀장반려",
  adminRejected: "관리팀반려",
  ceoRejected: "대표반려",
  card: "법카사용",
} as const;

export const REJECTED_LINE: string[] = [LINE_STATUS.leaderRejected, LINE_STATUS.adminRejected, LINE_STATUS.ceoRejected];

/** 줄 수정은 '페이먼트등록'·'임시저장'(승인요청 전)이거나 반려(팀장·관리팀·대표)된 상태이고 프로젝트가 잠기지 않았을 때만 */
export function lineEditable(line: { pay_status: string | null }, project: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) {
  const st = (line.pay_status ?? LINE_STATUS.registered).trim();
  if (st === LINE_STATUS.card) return false;
  if (projectLocked(project)) return false;
  return st === LINE_STATUS.registered || st === "페이먼트" || st === LINE_STATUS.draft || REJECTED_LINE.includes(st);
}

/* ───────── 지급요청 3단 결재 ───────── */

export type PaymentFlags = {
  pay_wirteid: string | null;
  REQ_MANAGER: string | null;
  REQ_MANAGER_ID: string | null;
  REQ_ADMIN: string | null;
  REQ_CEO: string | null;
  PAY_STATUS: string | null;
};

export type PaymentAction =
  | "leaderApprove"
  | "leaderReject"
  | "adminApprove"
  | "adminReject"
  | "ceoApprove"
  | "ceoReset"
  | "delete";

export function paymentActions(m: Member, p: PaymentFlags): PaymentAction[] {
  const out: PaymentAction[] = [];
  const mgr = yes(p.REQ_MANAGER);
  const adm = yes(p.REQ_ADMIN);
  const ceo = yes(p.REQ_CEO);
  // 승인요청 전(임시저장)이거나 반려 뒤 다시 요청하지 않은 건은 결재하지 않는다. 옛 자료엔 PAY_STATUS가 비어 있어도
  // 팀장 승인이 난 건이 있어 REQ_MANAGER도 함께 본다.
  const requested = yes(p.PAY_STATUS) || mgr;

  if (requested && (p.REQ_MANAGER_ID ?? "").trim() === m.neo_id) {
    // 팀장은 승인 전에도 사유를 적어 반려할 수 있다 (예전엔 승인한 뒤에만 반려 가능)
    if (!mgr) out.push("leaderApprove", "leaderReject");
    else if (!adm) out.push("leaderReject");
  }
  if (requested && isAdminTeam(m) && !ceo) {
    if (!adm) out.push("adminApprove");
    // 새 기능(10-23 결정): 관리팀은 승인 전에도 사유를 적어 반려할 수 있다
    out.push("adminReject");
  }
  if (requested && isCeo(m) && adm) out.push(ceo ? "ceoReset" : "ceoApprove");

  const sub = (m.neo_subteam ?? "").trim();
  if (sub === "관리팀" || sub === "대표") {
    if (!ceo) out.push("delete");
  } else if ((p.pay_wirteid ?? "").trim() === m.neo_id && !mgr) {
    out.push("delete");
  }
  return out;
}

/** 각 결재 동작이 바꾸는 값 */
export function paymentTransition(action: Exclude<PaymentAction, "delete">): {
  set: Partial<Record<"REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS", string>>;
  lineStatus: string;
  needsReason: boolean;
} {
  switch (action) {
    case "leaderApprove":
      return { set: { REQ_MANAGER: "Y" }, lineStatus: LINE_STATUS.leader, needsReason: false };
    case "leaderReject":
      return { set: { REQ_MANAGER: "N", PAY_STATUS: "R" }, lineStatus: LINE_STATUS.leaderRejected, needsReason: true };
    case "adminApprove":
      return { set: { REQ_ADMIN: "Y" }, lineStatus: LINE_STATUS.admin, needsReason: false };
    case "adminReject":
      return {
        set: { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "R" },
        lineStatus: LINE_STATUS.adminRejected,
        needsReason: true,
      };
    case "ceoApprove":
      return { set: { REQ_CEO: "Y" }, lineStatus: LINE_STATUS.ceo, needsReason: false };
    case "ceoReset":
      return {
        set: { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "R" },
        lineStatus: LINE_STATUS.ceoRejected,
        needsReason: true,
      };
  }
}

/**
 * 승인요청: "작성자" 등급에 따라 작성자 단계까지 자동 통과 (옛 Preview.php payrequest).
 * m 에는 버튼을 누른 사람이 아니라 지급요청서 작성자를 넣는다. 관리팀·대표가 직원 건을 대신 요청해도
 * 팀장 결재를 건너뛰지 않는다.
 */
export function requestTransition(m: Member, teamLeaderId: string | null) {
  const lv = requestLevel(m);
  if (lv === "ceo")
    return { REQ_MANAGER: "Y", REQ_MANAGER_ID: m.neo_id, REQ_ADMIN: "Y", REQ_CEO: "Y", lineStatus: LINE_STATUS.ceo };
  if (lv === "admin")
    return { REQ_MANAGER: "Y", REQ_MANAGER_ID: m.neo_id, REQ_ADMIN: "Y", REQ_CEO: "N", lineStatus: LINE_STATUS.admin };
  if (lv === "leader")
    return { REQ_MANAGER: "Y", REQ_MANAGER_ID: m.neo_id, REQ_ADMIN: "N", REQ_CEO: "N", lineStatus: LINE_STATUS.leader };
  return { REQ_MANAGER: "N", REQ_MANAGER_ID: teamLeaderId, REQ_ADMIN: "N", REQ_CEO: "N", lineStatus: LINE_STATUS.requested };
}

/** 지급요청서 저장은 어느 단계든 승인이 하나도 나기 전까지만 (팀장 결재가 빠진 채 관리팀·대표 승인이 난 건 포함) */
export const paymentEditable = (p: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO"> | null) =>
  !p || (!yes(p.REQ_MANAGER) && !yes(p.REQ_ADMIN) && !yes(p.REQ_CEO));

/** 승인요청은 아직 요청하지 않았거나 반려된 건만 (요청 중인 건을 다시 요청해 기록이 쌓이지 않게) */
export const paymentRequestable = (p: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS"> | null) =>
  !!p && paymentEditable(p) && !yes(p.PAY_STATUS);

/** 그룹 지급요청: "2160,2161,2163" → [2160,2161,2163] */
export function parseQuoNums(v: string | null | undefined): number[] {
  return String(v ?? "")
    .split(",")
    .map((x) => parseInt(x.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export const TAX_OPTIONS = ["없음", "부가세", "원천징수세액(당사자)", "원천징수세액(Client)", "도우미 세액징수"] as const;

/**
 * 세금 구분별 자동 계산 (사용자 요청 2026-11-25). 옛 자료 465건에서 확인한 계산과 같다.
 *  - 부가세: 공급가의 10%를 더한다(원 단위 반올림). 옛 부가세 건 401건 중 341건이 이 값.
 *  - 원천징수세액(당사자) = 사업소득 원천징수: 소득세 3%(10원 미만 절사) + 지방소득세 = 소득세의 10%(10원 미만 절사)를 뺀다.
 *    옛 43건 중 35건이 이 값. 이름에 「사업소득」이 들어간 구분도 같게 본다.
 *  - 그 밖(없음·원천징수세액(Client)·도우미 세액징수 등): 자동 계산 없음, 공급가 그대로.
 * 세율은 rates 로 바꿀 수 있게 열어 둔다(관리자 설정에서 넘겨줄 자리).
 */
export type TaxRates = { vat: number; income: number; local: number };
export const DEFAULT_TAX_RATES: TaxRates = { vat: 10, income: 3, local: 10 };
export type TaxKind = "vat" | "withhold" | "none";
export function taxKind(tax: string | null | undefined): TaxKind {
  const t = (tax ?? "").replace(/\s/g, "");
  if (t === "부가세") return "vat";
  if (t.includes("원천징수") && (t.includes("당사자") || t.includes("사업소득"))) return "withhold";
  if (t.includes("사업소득")) return "withhold";
  return "none";
}
const cut10 = (n: number) => Math.floor(n / 10) * 10;
/** 공급가와 세금 구분으로 세액(부가세는 +, 원천징수는 -로 뺄 금액)과 지급액을 낸다 */
export function taxCalc(tax: string | null | undefined, supply: number, rates: TaxRates = DEFAULT_TAX_RATES) {
  const kind = taxKind(tax);
  const base = Math.max(0, Math.trunc(supply) || 0);
  if (kind === "vat") {
    const amount = Math.round((base * rates.vat) / 100);
    return { kind, amount, pay: Math.trunc(supply) + amount };
  }
  if (kind === "withhold") {
    const income = cut10((base * rates.income) / 100);
    const local = cut10((income * rates.local) / 100);
    const amount = income + local;
    return { kind, amount, pay: Math.trunc(supply) - amount };
  }
  return { kind, amount: 0, pay: Math.trunc(supply) || 0 };
}

/* ───────── 법인카드 ───────── */

/**
 * 법인카드 사용 삭제: 등록한 사람은 프로젝트 승인요청 전까지,
 * 경영관리(관리팀·대표)는 남이 등록한 것도 관리팀 승인 전까지(고치기와 같은 잠금) 지울 수 있다 (사용자 결정 2026-11-25).
 */
export function canDeleteCardUse(m: Member, c: { writeID: string | null }, p: ProjectFlags | null) {
  if (isMgmt(m)) return !(p && projectLocked(p));
  if (p && (yes(p.confirm_manager) || yes(p.confirm_kuckjang) || yes(p.confirm_admin) || yes(p.confirm_ceo))) return false;
  return (c.writeID ?? "").trim() === m.neo_id;
}

export function canEditCardUse(m: Member, c: { writeID: string | null }, p: ProjectFlags | null) {
  if (p && projectLocked(p)) return false;
  return isMgmt(m) || (c.writeID ?? "").trim() === m.neo_id;
}
