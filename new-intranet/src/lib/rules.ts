/**
 * 업무 규칙(순수 함수). 옛 인트라넷의 화면 버튼 노출 조건을 그대로 옮겼고,
 * 새 시스템은 버튼을 그릴 때와 서버에서 실행할 때 같은 함수를 쓴다.
 * 근거: Project.php list(), views/payment/index.php, Confirm_m.php, Payment_m.php, Card.php
 */
import { toInt, typedAmount } from "./money";
import { canSeeProject, CEO_SUBTEAM, isAdminTeam, isCeo, isMgmt, requestLevel, roleOf, roleTeam, sameId, sameName, type Member } from "./roles";
import { notYesSql, yes, yesSql } from "./flags";
import { teamNameSql } from "./roleSql";
import { eventEndIso, kstTodayIso, nextDayIso, showDate, toIso } from "./dates";

/* ───────── 금액 계산 (옛 regist.js sumexe/tobenefit, 서버에서 다시 계산) ───────── */

export { toInt };

/**
 * 수량·일수 칸을 비웠을 때의 뜻: 1로 본다. 입력 칸 미리보기(EntryCells)와 서버 저장(lineActions)이 모두 이 함수로 읽는다.
 * (예전엔 미리보기는 0원, 새 줄 저장은 1, 표에서 고친 줄 저장은 0으로 서로 달랐다.)
 */
export const countInput = (v: unknown): unknown => (v === null || v === undefined || String(v).trim() === "" ? "1" : v);

/**
 * 줄 금액 계산 한 곳: 견적가 = 단가 × 수량 × 일수, 매출이익 = 견적가 − 실행가. 수량·일수가 비었으면 1(countInput).
 * 저장(repo/lines·cards)·미리보기·복사가 모두 이것을 쓴다. SQL 에서 견적가를 계산할 때는 짝 lineExpectSql.
 */
export function lineAmounts(input: { price: unknown; qty: unknown; days: unknown; execute?: unknown }) {
  const price = toInt(input.price);
  const qty = toInt(countInput(input.qty));
  const days = toInt(countInput(input.days));
  const expect = price * qty * days;
  const execute = toInt(input.execute ?? 0);
  return { price, qty, days, expect, execute, benefit: expect - execute };
}
/** 미리보기 칸 하나: 빈칸은 그대로(countInput 이 1로 본다), 읽을 수 없는 글자는 0 (저장은 서버가 막는다) */
const previewCell = (s: string, neg = false) => (s.trim() === "" ? "" : typedAmount(s, neg) || 0);
/**
 * 입력 칸 미리보기(EntryCells): 견적가·차익. 계산은 서버 저장과 같은 lineAmounts 하나(수량·일수를 비우면 1로 본다).
 * 단가·실행가는 마이너스를 받는다. 시험: tests/money-pairs.test.ts
 */
export const previewAmounts = (v: { price: string; qty: string; days: string; execute?: string }) =>
  lineAmounts({ price: previewCell(v.price, true), qty: previewCell(v.qty), days: previewCell(v.days), execute: previewCell(v.execute ?? "", true) });
/** lineAmounts 견적가의 SQL 짝 (a: 표 별칭과 점). 저장된 줄에서 견적가를 다시 계산할 때(프로젝트 복사) 쓴다 */
export const lineExpectSql = (a = "") => `(COALESCE(${a}quo_price, 0) * COALESCE(${a}quo_soo, 1) * COALESCE(${a}quo_day, 1))`;

/**
 * 줄들의 견적가·실행가 합계와 매출이익 (화면 합계·요청서·미리보기가 쓴다). 저장 칸을 숫자로 읽는 규칙은 toInt 하나.
 * SQL 에서 합계를 낼 때는 짝 lineSumSql. 두 벌은 tests/money-pairs.test.ts 가 DB의 모든 프로젝트에서 맞춰 본다.
 */
export function lineTotals(lines: readonly { quo_expect?: unknown; quo_execute?: unknown }[]) {
  let expect = 0, execute = 0;
  for (const l of lines) {
    expect += toInt(l.quo_expect ?? 0);
    execute += toInt(l.quo_execute ?? 0);
  }
  return { expect, execute, benefit: expect - execute };
}
/** lineTotals 의 SQL 짝: 견적가(quo_expect)·실행가(quo_execute) 합계. a: 표 별칭과 점 */
export const lineSumSql = (col: "quo_expect" | "quo_execute", a = "") => `COALESCE(SUM(${a}${col}), 0)`;

/**
 * 줄의 매출이익: 견적가 − 실행가. 줄 칸·합계·완료보고서가 모두 이 값을 쓴다.
 * 옛 줄 가운데는 저장된 매출이익(quo_benefit)이 이와 다른 것이 있는데(9월 백업 47줄, 모두 실행가 0), 그 값은 DB에 그대로 두고 화면에는 쓰지 않는다.
 * 줄을 고쳐 저장하면 늘 계산값(lineAmounts)으로 바뀐다.
 */
export const lineBenefit = (l: { quo_expect: unknown; quo_execute: unknown }) => toInt(l.quo_expect ?? 0) - toInt(l.quo_execute ?? 0);

/**
 * 수익률: (견적 − 실행) / 견적 × 100. 실행가가 견적보다 크면 음수(손해)다.
 * 견적 금액이 0 이하이면 셈할 수 없으므로 null (화면에는 「—」).
 * (옛 화면은 손해와 견적 0을 모두 0.00%로 보여 손해 난 프로젝트를 가릴 수 없었다)
 */
export function profitRate(expect: number, execute: number): number | null {
  if (!(expect > 0)) return null;
  return ((expect - execute) / expect) * 100;
}

/** 화면에 보이는 수익률 글자: 12.34% · -57.58% · —. 실행가를 하나도 입력하지 않았으면 아직 셈할 것이 없다(100%로 보이면 다 남는 행사로 읽힌다) */
export function rateText(expect: number, execute: number): string {
  const r = execute ? profitRate(expect, execute) : null;
  if (r === null) return "—";
  const t = r.toFixed(2);
  return (t === "-0.00" ? "0.00" : t) + "%";
}

/** 손해(실행가가 견적보다 큼)인가. 화면에서 수익률을 붉게 보일 때 쓴다 */
export const isLoss = (expect: number, execute: number) => expect > 0 && execute > expect;
/** 휴대폰 항목 카드에서 세 금액(견적가·실행가·매출이익)을 한 줄에 담을 수 없는 줄인가: 이름 자리 셋은 억 미만, 좁은 매출이익 칸은 천만 미만까지 든다. 견적가 칸에 붙이면 CSS 가 매출이익을 아래 줄로 내린다 */
export const moneyCls = (expect: number, execute: number) => (Math.max(Math.abs(expect), Math.abs(execute)) >= 1e8 || Math.abs(expect - execute) >= 1e7 ? "big" : undefined);
/** 실행가 표의 매출이익 칸 모양: 이익은 초록, 손실은 붉은 글자. 견적 없이 쓴 비용(법인카드)은 손실로 세지 않으므로 보통 글자다 */
export const gainCls = (expect: number, execute: number) => (isLoss(expect, execute) ? "gain loss" : expect > execute ? "gain" : undefined);

/* ───────── 프로젝트 4단 승인 ───────── */

export type ProjectFlags = {
  writeid: string | null;
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
};
/** 승인 단추를 고를 때 보는 프로젝트 칸: 승인 칸 + 행사일(시작-끝 글자. 승인요청을 행사가 끝난 뒤로 미루는 데 쓴다) */
export type ProjectApproveFlags = ProjectFlags & { project_date: string | null };

export type ProjectAction = "manager" | "leader" | "admin" | "ceo" | ProjectRejectAction;

/**
 * 프로젝트 완료 승인요청을 돌려보내는 동작(2026-12-28 결정): 자기 차례인 사람이 사유를 적고 반려한다. ceoCancel 은 대표가 이미 난 승인을 취소하는 것.
 * 넷 다 사유를 받고, 네 승인 칸을 모두 풀어 담당자 승인요청부터 다시 한다. 메일은 보내지 않는다(메일은 페이먼트 반려만).
 */
export const PROJECT_REJECT_ACTIONS = ["leaderReject", "adminReject", "ceoReject", "ceoCancel"] as const;
export type ProjectRejectAction = (typeof PROJECT_REJECT_ACTIONS)[number];
export const isProjectReject = (a: string): a is ProjectRejectAction => (PROJECT_REJECT_ACTIONS as readonly string[]).includes(a);
/** 결재 기록·목록·결재 대기가 함께 쓰는 이름 */
export const PROJECT_REJECT_LABEL: Record<ProjectRejectAction, string> = {
  leaderReject: "팀장 반려",
  adminReject: "관리팀 반려",
  ceoReject: "대표 반려",
  ceoCancel: "대표 승인 취소",
};
/**
 * 반려되어 담당자에게 돌아와 있는 프로젝트인가: 아직 다시 요청하지 않았고(승인 칸이 모두 비어 있고) 결재 기록의 마지막 동작이 반려다.
 * SQL 짝은 repo/projects 의 projectReturnedSql.
 */
export const projectReturned = (p: ProjectStepFlags & { last_action?: string | null }): boolean =>
  !yes(p.confirm_manager) && !yes(p.confirm_admin) && !yes(p.confirm_ceo) && isProjectReject((p.last_action ?? "").trim());

/**
 * 프로젝트 승인 버튼. projectLeaderId = 그 프로젝트 담당 팀의 팀장(공통 프로젝트도 담당 팀 팀장만 승인).
 * 순서: 담당 승인요청 → 팀장 → 관리팀 → 대표.
 * 담당 팀에 팀장이 없으면 팀장 단계에서 멈춘다: 관리팀이 건너뛰어 승인할 수 없고, 직원 현황에서 팀장을 지정해야 이어진다
 * (페이먼트가 팀장 없이는 올라가지 않는 것과 같게 맞춤). 승인요청을 막는 것은 projectApprove 가 한다.
 * writerGone: 등록자가 차단됐거나 이 프로젝트를 볼 수 없게 된 경우. 이때만 담당 팀 팀장·관리팀이 대신 승인요청한다.
 * 승인요청은 프로젝트가 끝났다는 완료 승인 요청이라 행사가 끝난 다음 날부터만 된다(projectRequestWait). 견적에는 따로 승인이 없다.
 * today: 한국 시간 오늘 "YYYY-MM-DD" (시험에서 날짜를 고정할 때만 넘긴다).
 */
export function projectActions(m: Member, p: ProjectApproveFlags, projectLeaderId: string | null, writerGone = false, today = kstTodayIso()): ProjectAction[] {
  const out: ProjectAction[] = [];
  const w = projectWaits(p);
  // 관리팀인지는 다른 화면과 같은 기준(roles.isAdminTeam: 팀 칸이 「관리팀」 또는 「경영관리」)으로 본다
  const adminTeam = isAdminTeam(m);
  const isLeader = !!projectLeaderId && sameId(projectLeaderId, m.neo_id);
  if (mayRequestProject(m, p, projectLeaderId, writerGone) && !projectRequestWait(p, today)) out.push("manager");
  if (isLeader && w.leader) out.push("leader", "leaderReject");
  if (adminTeam && w.admin) out.push("admin", "adminReject");
  if (isCeo(m) && w.ceo) out.push("ceo", "ceoReject");
  // 대표 승인이 나 있으면 앞 단계 칸이 어떻든(옛 자료) 취소할 수 있다
  if (isCeo(m) && yes(p.confirm_ceo)) out.push("ceoCancel");
  return out;
}

/** 이 사람이 이 프로젝트를 승인요청하는 사람인가 (날짜는 보지 않는다): 아직 요청 전이고, 등록자 또는 등록자가 없어진 건의 담당 팀 팀장·관리팀 */
function mayRequestProject(m: Member, p: ProjectFlags, projectLeaderId: string | null, writerGone: boolean): boolean {
  if (yes(p.confirm_manager)) return false;
  const isLeader = !!projectLeaderId && sameId(projectLeaderId, m.neo_id);
  return sameId(p.writeid, m.neo_id) || (writerGone && (isLeader || isAdminTeam(m)));
}

/**
 * 승인요청을 아직 할 수 없는 까닭(저장을 막을 때 띄우는 글). 할 수 있으면 null. 목록에는 까닭·날짜를 보이지 않고 「미승인」만 둔다(사용자 결정 2026-12-30).
 * 행사가 끝난 다음 날(한국 시간)부터 된다. 기간 행사는 끝일 기준. 행사일이 없거나 읽을 수 없으면 언제 끝났는지 알 수 없어 막고 행사일을 넣으라고 알린다.
 */
export function projectRequestWait(p: { project_date: string | null }, today = kstTodayIso()): string | null {
  const end = eventEndIso(p.project_date);
  if (!end) return "행사일이 없어 승인요청할 수 없습니다. 프로젝트 수정에서 행사일을 입력해 주세요.";
  if (today > end) return null;
  return `행사가 끝난 뒤 승인요청합니다. ${showDate(nextDayIso(end))}부터 할 수 있습니다.`;
}

/** 승인요청을 눌렀을 때 막는 까닭: 승인요청할 사람인데 날짜 때문에만 못 하는 경우. 아니면 null */
export function projectRequestWaitFor(m: Member, p: ProjectApproveFlags, projectLeaderId: string | null, writerGone = false, today = kstTodayIso()): string | null {
  return mayRequestProject(m, p, projectLeaderId, writerGone) ? projectRequestWait(p, today) : null;
}

type ProjectStepFlags = Pick<ProjectFlags, "confirm_manager" | "confirm_kuckjang" | "confirm_admin" | "confirm_ceo">;
/**
 * 프로젝트가 지금 어느 승인을 기다리는가. 승인 단추(projectActions)·결재 대기·승인 저장(repo/projects setProjectFlag)·
 * 「팀장 없음」이 모두 이 규칙을 쓴다. SQL 판은 projectWaitsSql. 예전엔 JS 하나와 손으로 적은 SQL 세 벌이었다.
 * 순서: 담당 승인요청 → 팀장 → 관리팀 → 대표. 관리팀은 팀장 승인 뒤에만(페이먼트와 다르다).
 */
export function projectWaits(p: ProjectStepFlags) {
  const mgr = yes(p.confirm_manager);
  const kj = yes(p.confirm_kuckjang);
  const adm = yes(p.confirm_admin);
  return { leader: mgr && !kj && !adm, admin: mgr && kj && !adm, ceo: adm && !yes(p.confirm_ceo) };
}
/** 프로젝트 승인 단계 이름(목록의 승인 칸 머리와 같은 글자) */
export const PROJECT_STEP_LABEL = { manager: "담당자", leader: "팀장", admin: "관리팀", ceo: "대표" } as const;
export type ProjectStep = keyof typeof PROJECT_STEP_LABEL;
/** 지금 누구 차례인가: 승인요청 전이면 담당자, 그다음은 projectWaits 와 같은 순서. 다 끝났으면 "done". PC 목록의 「결재 차례」 한 칸이 쓴다.
 * 앞 단계 칸이 빈 예전 프로젝트에서도 단추(projectActions)와 어긋나지 않게 대표 승인과 projectWaits 를 먼저 본다. */
export function projectStepNow(p: ProjectStepFlags): ProjectStep | "done" {
  if (yes(p.confirm_ceo)) return "done";
  const w = projectWaits(p);
  return w.leader ? "leader" : w.admin ? "admin" : w.ceo ? "ceo" : "manager";
}
/**
 * 누른 결재를 지금 할 수 없는 까닭: 프로젝트의 지금 상태를 말로. 화면을 연 사이 상태가 바뀐 때의 안내는 모두 이것을 쓴다(페이먼트는 paymentStateReason).
 * last_action 을 함께 주면 반려되어 돌아온 것도 가린다.
 */
export function projectStateReason(p: ProjectStepFlags & { last_action?: string | null }): string {
  if (yes(p.confirm_ceo)) return "이미 대표 승인까지 끝난 프로젝트입니다.";
  const w = projectWaits(p);
  const step = w.leader ? "leader" : w.admin ? "admin" : w.ceo ? "ceo" : null;
  if (step) return `지금은 ${PROJECT_STEP_LABEL[step]} 승인 대기 중인 프로젝트입니다.`;
  const last = (p.last_action ?? "").trim();
  if (projectReturned(p) && isProjectReject(last)) return `「${PROJECT_REJECT_LABEL[last]}」 처리되어 다시 승인요청해야 하는 프로젝트입니다. 승인요청된 뒤 결재할 수 있습니다.`;
  return "아직 승인요청 전인 프로젝트입니다.";
}
/** projectWaits 와 같은 규칙의 SQL 조건. a: 프로젝트 표 별칭(점 포함) */
export function projectWaitsSql(a = "") {
  const y = (c: string) => yesSql(`${a}${c}`);
  const n = (c: string) => notYesSql(`${a}${c}`);
  return {
    leader: `(${y("confirm_manager")} AND ${n("confirm_kuckjang")} AND ${n("confirm_admin")})`,
    admin: `(${y("confirm_manager")} AND ${y("confirm_kuckjang")} AND ${n("confirm_admin")})`,
    ceo: `(${y("confirm_admin")} AND ${n("confirm_ceo")})`,
  };
}
/**
 * 프로젝트 목록 「승인 구분」 검색: 그 단계 승인이 아직 안 난 승인요청 건. 팀장·대표는 차례(projectWaitsSql)와 같고,
 * 「관리팀 미승인」만 팀장 승인을 기다리는 건까지 넓게 본다(목록에서 관리팀 승인이 남은 건을 한눈에 찾게).
 */
export function projectNotYetSql(step: "K" | "A" | "Y", a = "") {
  const w = projectWaitsSql(a);
  return step === "K" ? w.leader : step === "Y" ? w.ceo : `(${w.leader} OR ${w.admin})`;
}

/** 팀장 단계에서 멈춰 있는 프로젝트인가: 승인요청은 됐는데 담당 팀에 팀장이 없다. 화면이 「팀장 없음」을 알릴 때 쓴다 */
export const stuckNoLeader = (p: ProjectStepFlags, projectLeaderId: string | null) => !projectLeaderId && projectWaits(p).leader;

/** 프로젝트 내용 수정: 관리팀·대표 승인이 끝나면 경영관리만 (계산서 입력 등) */
export function canEditProject(m: Member, p: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">): boolean {
  return isMgmt(m) || !projectLocked(p);
}

/**
 * 프로젝트 목록의 「실행가·페이먼트 등록」을 누를 수 있는가. 승인으로 잠겨 고칠 것이 없는 사람에게는 끈다(사용자 12-31).
 * payable: 잠긴 뒤에도 올릴 페이먼트가 남았는가(linePayableSql). 남았으면 그 화면에서만 올릴 수 있어 켜 둔다.
 * 「견적」은 늘 켠다(사용자 2027-01-01): 견적서는 보고 인쇄하는 화면이기도 하고, 잠긴 프로젝트에서는 그 화면이 추가를 막는다.
 */
export const projectLinesGo = (m: Member, p: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">, payable: boolean) => canEditProject(m, p) || payable;

/**
 * 프로젝트 목록의 한 줄에서 강조할 단추(사용자 결정 2027-01-01 「다음에 할 일 단추 하나」). 강조할 것이 없으면 null.
 * acts: 지금 누를 수 있는 결재(projectActions). 내가 승인할 차례면 승인 단추가 이미 민트라 더 강조하지 않는다.
 * lines: 견적 항목 수. noLeader: 팀장이 없어 승인요청이 막혀 있다. payable: 올릴 페이먼트가 남았는가(linePayableSql)
 */
export function projectNext(p: ProjectStepFlags, { acts, lines, noLeader, payable }: { acts: readonly ProjectAction[]; lines: number; noLeader: boolean; payable: boolean }): "quote" | "request" | "lines" | null {
  if (acts.some((a) => a === "leader" || a === "admin" || a === "ceo")) return null;
  if (!projectLocked(p) && !lines) return "quote";
  if (acts.includes("manager")) return noLeader ? null : "request";
  // 승인요청 전이면 실행가를 적고, 올린 뒤에는 올릴 페이먼트가 남았을 때만 그 화면에 할 일이 있다
  return projectStepNow(p) === "manager" || payable ? "lines" : null;
}

export function canDeleteProject(m: Member, p: ProjectFlags): boolean {
  if (isMgmt(m)) return true;
  return sameId(p.writeid, m.neo_id) && !yes(p.confirm_manager) && !yes(p.confirm_admin);
}

/** 승인요청·승인을 적는 프로젝트 칸 (JS·SQL 판이 같은 목록을 쓴다) */
export const PROJECT_REQUEST_FLAGS = ["confirm_manager", "confirm_admin", "confirm_ceo"] as const;
/** 승인요청이 올라갔거나 승인된 프로젝트 (담당·관리팀·대표 승인 칸 가운데 하나라도 Y) */
export const projectRequested = (p: Pick<ProjectFlags, (typeof PROJECT_REQUEST_FLAGS)[number]>) => PROJECT_REQUEST_FLAGS.some((k) => yes(p[k]));
/** projectRequested 와 같은 규칙의 SQL. a: 별칭(점 포함) */
export const projectRequestedSql = (a = "") => `(${PROJECT_REQUEST_FLAGS.map((k) => yesSql(`${a}${k}`)).join(" OR ")})`;

/** 프로젝트에 딸린 것의 수 (삭제 판단에 쓴다) */
/** reserve: 리저브 장부에서 이 프로젝트를 가리키는 기록 수(발생 행사 + 사용 + 이관 원본 행사). 지우면 장부가 가리킬 곳이 없어진다 */
export type ProjectChildren = { lines: number; payments: number; cards: number; ledger: number; reserve: number };

/**
 * 프로젝트를 지울 수 없는 까닭. 지울 수 있으면 null.
 * 목록의 삭제 단추(보이기)·서버 삭제(막기)·잠근 뒤 다시 보기가 모두 이 함수 하나를 쓴다.
 * 지울 수 있으면 견적 줄은 함께 지운다(승인요청 전이라 줄만 있는 프로젝트). 승인요청 뒤에는 줄을 먼저 지워야 한다.
 */
export function projectDeleteBlock(m: Member, p: ProjectFlags, n: ProjectChildren): string | null {
  if (!canDeleteProject(m, p)) return "삭제할 권한이 없습니다. 등록자가 승인요청 전에만 삭제할 수 있습니다.";
  // 관리팀이 적은 회계 원장 대조표가 함께 지워지므로, 적힌 프로젝트는 관리팀만 지운다
  if (n.ledger > 0 && !isAdminTeam(m)) return "회계 원장 대조표에 입력된 프로젝트입니다. 삭제하면 대조표 값도 함께 삭제되므로 관리팀만 삭제할 수 있습니다.";
  if (n.payments || n.cards) return `페이먼트 ${n.payments}건, 법인카드 사용 ${n.cards}건이 남아 있어 삭제할 수 없습니다. 먼저 정리해 주세요.`;
  if (n.reserve) return `리저브 장부에 이 프로젝트를 입력한 기록 ${n.reserve}건이 있어 삭제할 수 없습니다. 관리팀이 「리저브」에서 먼저 수정해야 합니다.`;
  // 승인요청이 올라갔거나 승인된 프로젝트는 줄을 먼저 정리해야 한다 (승인된 견적이 한 번에 사라지지 않게)
  if (n.lines && projectRequested(p)) return `승인요청했거나 승인된 프로젝트입니다. 견적 항목 ${n.lines}건을 먼저 삭제한 뒤 삭제해 주세요.`;
  return null;
}

/**
 * SQL 판: 딸린 것 때문에 프로젝트를 지울 수 없는가 (projectDeleteBlock 의 페이먼트·법카·리저브·견적 줄 막기와 같은 답. 권한·회계 원장은 부르는 곳이 따로 본다).
 * 화면 삭제·15분 가져오기(예전 인트라넷에서 지운 프로젝트)가 같은 규칙으로 지운다.
 * p: 프로젝트 줄 별칭. tables: 쓸 표 이름(없는 표는 빼면 그 막기를 보지 않는다). flags: 프로젝트 표에 있는 승인 칸.
 */
export function projectChildBlockSql(
  p: string,
  tables: { payment?: string; card?: string; line?: string; /** 리저브 장부의 프로젝트 칸(reserveRules.RESERVE_PROJECT_REFS, table 은 쓸 표 이름) */ reserves?: readonly { table: string; col: string }[] },
  flags: readonly string[] = PROJECT_REQUEST_FLAGS,
): string {
  const parts: string[] = [];
  if (tables.payment) parts.push(`EXISTS (SELECT 1 FROM ${tables.payment} z WHERE z.pro_num = ${p}.pro_num)`);
  if (tables.card) parts.push(`EXISTS (SELECT 1 FROM ${tables.card} z WHERE z.event_num = ${p}.pro_num)`);
  for (const r of tables.reserves ?? []) parts.push(`EXISTS (SELECT 1 FROM ${r.table} z WHERE z.${r.col} = ${p}.pro_num)`);
  const asked = PROJECT_REQUEST_FLAGS.filter((k) => flags.includes(k)).map((k) => yesSql(`${p}.${k}`));
  if (tables.line && asked.length) parts.push(`(EXISTS (SELECT 1 FROM ${tables.line} z WHERE z.pro_num = ${p}.pro_num) AND (${asked.join(" OR ")}))`);
  return parts.length ? `(${parts.join(" OR ")})` : "0";
}

/** 관리팀·대표 승인이 나면 실행 견적이 잠긴다 */
export const projectLocked = (p: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) => yes(p.confirm_admin) || yes(p.confirm_ceo);
/** 왜 잠겼나: 잠긴 프로젝트를 부르는 말. 막는 안내는 모두 이것으로 적는다. p 를 모르는 곳(일반 설명)은 비워 부른다 */
export const lockedProject = (p?: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) =>
  `${p ? [yes(p.confirm_admin) && "관리팀", yes(p.confirm_ceo) && "대표"].filter(Boolean).join("·") : "관리팀이나 대표"} 승인이 끝난 프로젝트`;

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
  /**
   * 조정 줄(지급 없음): 이미 끝난 페이먼트·비용을 바로잡는 줄 (2026-12-17 사용자 결정).
   * 예) 실행가를 적게 넣었는데 출금은 맞게 나갔다 → +조정 / 환불·할인 → −조정. 합계·이익에는 들어가고 페이먼트로는 올리지 않는다.
   * 줄 등록·수정 때 「조정」을 고르면 이 상태로 저장한다. 실행가가 마이너스인 줄은 고르지 않아도(옛 자료 포함) 조정 줄이다(lineStatusOf).
   * 사유는 「비고」에 꼭 적는다(adjustReasonProblem).
   */
  adjust: "조정",
} as const;

/** 한 번에 새로 등록할 수 있는 줄 수 (견적 줄 표·실행가 표 「줄 추가」 화면과 서버가 함께 쓴다) */
export const NEW_LINE_MAX = 30;
/** 업체등록에 적을 수 있는 업체명 길이(DB 칸 폭). 견적 항목의 옛 업체명은 이보다 길 수 있어, 잘라서 등록하면 이름이 달라 이어지지 않는다 */
export const PARTNER_NAME_MAX = 100;

export const REJECTED_LINE: string[] = [LINE_STATUS.leaderRejected, LINE_STATUS.adminRejected, LINE_STATUS.ceoRejected];
/** 항목 상태 글자의 색 이름(globals.css .lines-tbl .btn.pay): 반려 bad · 결재 중 wait · 승인 ok · 그 밖 없음 */
export function lineTone(st: string): "bad" | "wait" | "ok" | "" {
  if (REJECTED_LINE.includes(st)) return "bad";
  if (st === LINE_STATUS.requested) return "wait";
  return ([LINE_STATUS.leader, LINE_STATUS.admin, LINE_STATUS.ceo] as string[]).includes(st) ? "ok" : "";
}

export type LineState = { pay_status: string | null; card_num?: number | null; quo_execute: number | string | null };

/**
 * 줄 상태를 한 모양으로 읽는다. 빈 값(NULL·빈칸)과 예전 인트라넷이 적던 '페이먼트'는 '페이먼트등록'(아직 페이먼트로 올리지 않은 줄)이다.
 * 아직 페이먼트로 올리지 않은 줄 가운데 실행가가 마이너스인 줄은 '조정'이다 (옛 자료·예전 인트라넷에서 온 줄도 같게).
 * 이미 페이먼트에 묶인 줄(임시저장·결재 중·승인)은 실행가와 상관없이 그 상태 그대로다.
 * 줄 상태를 보는 화면·서버는 모두 이 함수(SQL 짝 lineStatusSql, 그 위의 lineOpenSql·cardLineSql)로 본다.
 */
export function lineStatusOf(l: LineState): string {
  const st = (l.pay_status ?? "").trim();
  const base = st === "" || st === "페이먼트" ? LINE_STATUS.registered : st;
  return base === LINE_STATUS.registered && l.card_num == null && Number(l.quo_execute ?? 0) < 0 ? LINE_STATUS.adjust : base;
}
/** 줄 상태 칸의 앞뒤 빈칸을 JS trim 과 같은 글자 모음으로 지운 값 (SQL TRIM 은 빈칸만 지워 「조정\t」을 JS 와 다르게 읽었다) */
const lineStatusRawSql = (a: string) => teamNameSql(`${a}pay_status`);
/** lineStatusOf 의 SQL 짝 (a: 표 별칭, 예 "l."). 목록 정렬·페이먼트 목록의 줄 상태가 쓴다. money: 실행가를 다른 줄에서 읽을 때 그 별칭(가져오기가 합쳐 볼 때) */
export const lineStatusSql = (a = "", money = a) => {
  const st = lineStatusRawSql(a);
  return `(CASE WHEN ${st} IN ('', '페이먼트', '${LINE_STATUS.registered}') THEN ` +
    `(CASE WHEN ${a}card_num IS NULL AND COALESCE(${money}quo_execute, 0) < 0 THEN '${LINE_STATUS.adjust}' ELSE '${LINE_STATUS.registered}' END) ELSE ${st} END)`;
};
/** 법인카드 사용 줄: 상태가 '법카사용'이거나 카드 사용 내역과 이어진 줄 (사용 내역이 지워진 옛 줄도 상태로 안다) */
export const isCardLine = (l: LineState) => l.card_num != null || lineStatusOf(l) === LINE_STATUS.card;
/** 조정 줄(지급 없음): 합계에는 들어가고 페이먼트로는 올리지 않는다 */
export const isAdjustLine = (l: LineState) => !isCardLine(l) && lineStatusOf(l) === LINE_STATUS.adjust;
/** 아직 페이먼트로 올리지 않은 줄 ('페이먼트등록'). 조정 줄은 들지 않는다 */
export const isOpenLine = (l: LineState) => !isCardLine(l) && lineStatusOf(l) === LINE_STATUS.registered;
/** isOpenLine 의 SQL 짝 (a: 표 별칭, 예 "l.") */
export const lineOpenSql = (a = "") => `(${a}card_num IS NULL AND ${lineStatusSql(a)} = '${LINE_STATUS.registered}')`;
/** 「조정」을 골라 저장한 줄인가 (마이너스라서 조정 줄인 것과 다르다: 화면의 「조정」 칸이 켜져 있는 줄). SQL 짝 adjustPickedSql */
export const adjustPicked = (l: Pick<LineState, "pay_status">) => (l.pay_status ?? "").trim() === LINE_STATUS.adjust;
export const adjustPickedSql = (a = "") => `(${lineStatusRawSql(a)} = '${LINE_STATUS.adjust}')`;
/** 아직 페이먼트에 묶이지 않은 줄(페이먼트등록·조정). 업체 이름 바꾸기가 따라 고칠 줄 */
export const isUnpaidLine = (l: LineState) => isOpenLine(l) || isAdjustLine(l);
/** isUnpaidLine 의 SQL 짝. 줄 상태 칸만 본다: 묶인 페이먼트를 모르는 이 판은 줄을 고르는 데 쓰지 않는다(lineFreeSql 을 쓴다, tests/no-bypass) */
export const lineUnpaidSql = (a = "") => `(${a}card_num IS NULL AND ${lineStatusSql(a)} IN ('${LINE_STATUS.registered}', '${LINE_STATUS.adjust}'))`;
/**
 * 줄을 저장할 때 적을 상태: 「조정」을 골랐거나 실행가가 마이너스면 '조정', 아니면 '페이먼트등록'.
 * 아직 페이먼트로 올리지 않은 줄(페이먼트등록·조정)만 이 값으로 바꾼다. 페이먼트에 묶인 줄의 상태는 결재가 정한다.
 */
export const adjustStatusOf = (picked: boolean, execute: number) => (picked || execute < 0 ? LINE_STATUS.adjust : LINE_STATUS.registered);
/** 조정 줄의 사유(비고) 검사 (사용자 지시: 조정 줄은 사유를 꼭 적는다). "" = 문제없음 */
export const adjustReasonProblem = (adjust: boolean, remark: string, where = "") =>
  adjust && !remark.trim() ? `${where}조정 항목은 비고에 사유를 입력해 주세요 (예: 환불 받음, 실행가를 적게 입력했는데 출금은 맞게 나감).` : "";
/** 그대로 복사하면 사유 없는 조정 항목이 새로 생기는 항목(그 규칙 전에 적힌 옛 항목). 복사하는 곳(lines.copyLines)이 빼고 센다 */
export const adjustNoReasonSql = (a = "") => `((${adjustPickedSql(a)} OR COALESCE(${a}quo_execute, 0) < 0) AND ${teamNameSql(`${a}quo_remark`)} = '')`;
/** isCardLine 의 SQL 짝 */
export const cardLineSql = (a = "") => `(${a}card_num IS NOT NULL OR ${lineStatusRawSql(a)} = '${LINE_STATUS.card}')`;
/**
 * 줄의 업체 칸에 보이는 글자 (SQL). 법인카드 줄은 업체 칸에 카드 번호(card_gbn, 끝 네 자리 등)만 적혀 있어(repo/cards)
 * 그대로 보이면 「7564」 같은 숫자만 남는다 → 「법인카드 7564」. 이미 「법인카드」로 시작하면 그대로 둔다.
 * 줄을 읽을 때(repo/lines LINE_COLS) 한 번 만들어 company_text 로 돌려주고, 화면·인쇄·정렬·업체명 찾기가 모두 이 값을 쓴다.
 */
export const lineCompanySql = (a = "") => {
  const c = teamNameSql(`${a}quo_company`);
  return `(CASE WHEN NOT ${cardLineSql(a)} THEN ${c} WHEN ${c} = '' THEN '법인카드' WHEN ${c} LIKE '법인카드%' THEN ${c} ELSE CONCAT('법인카드 ', ${c}) END)`;
};
/**
 * 줄의 비고 칸에 보이는 글자 (SQL). 법인카드 줄은 카드 사용을 등록할 때 비고 칸에 「카드사용」을 고정으로 적는다
 * (예전 인트라넷 Card_m·repo/cards 같음). 직원이 적은 내용은 그 사용 내역의 「사용 내용」(CARD_USED.used_remark)에 있으니 그것을 보인다.
 * 사용 내역이 이 프로젝트에 붙어 있을 때만 읽는다(다른 프로젝트로 옮겨 간 내역의 사용 내용이 남은 옛 줄에 보이지 않게).
 * 사용 내용이 비었거나 사용 내역이 지워졌으면 줄의 비고(「카드사용」) 그대로. 줄을 읽을 때 remark_text 로 돌려준다.
 */
export const lineRemarkSql = (a = "") => {
  const own = teamNameSql(`${a}quo_remark`);
  const used = `(SELECT NULLIF(${teamNameSql("cu.used_remark")}, '') FROM CARD_USED cu WHERE cu.num = ${a}card_num AND cu.event_num = ${a}pro_num)`;
  return `(CASE WHEN ${cardLineSql(a)} THEN COALESCE(${used}, ${own}) ELSE ${own} END)`;
};

/** 잠긴 프로젝트에서도 페이먼트로 올릴 수 있는 줄(묶이지 않은 페이먼트등록 줄, 업체명 있음)의 SQL. 실행가 화면의 고르는 칸(canPick)과 같은 조건. a: 줄 표 별칭(점 포함) */
export const linePayableSql = (a: string) => `(${lineOpenSql(a)} AND NOT ${lineBoundSql(a)} AND ${teamNameSql(`${a}quo_company`)} <> '')`;

/** 줄을 담은 페이먼트의 결재 칸 (lineStateOf·lineEditable 이 본다) */
export type LinePay = Pick<PaymentFlags, "PAY_STATUS" | "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO">;

/**
 * 묶인 페이먼트까지 본 줄의 지금 상태.
 * 「이 줄을 페이먼트로 올렸나」는 두 곳에 적힌다: 줄 상태 칸(pay_status)과 페이먼트의 줄 번호 칸(quo_num).
 * 예전 인트라넷 자료엔 페이먼트(팀장 승인까지 난 것 포함)에 묶였는데 줄 상태가 '페이먼트등록'으로 남은 줄이 있다.
 * 결재·승인요청·반려·지우기가 모두 페이먼트의 줄 번호 칸으로 줄을 찾으므로, 둘이 어긋나면 페이먼트 쪽을 믿는다:
 * 묶였는데 상태가 '페이먼트등록'·'조정'이면 그 페이먼트의 결재 단계로 읽는다(올라왔으면 approvalLineStatus, 아니면 '임시저장').
 * 그래서 묶인 줄은 조정 줄이 아니고(지급 없는 줄이 지급 요청에 들지 않게), 결재가 난 페이먼트의 줄은 고칠 수 없다.
 * pay: 이 줄을 담은 페이먼트(repo payments.paymentForLine·linePayments), 없으면 null. 묶였는지를 모르는 곳은 이 함수를 쓰지 말고 먼저 찾아 넘긴다.
 */
export function lineStateOf(l: LineState, pay: LinePay | null): string {
  const st = lineStatusOf(l);
  if (!pay || isCardLine(l) || (st !== LINE_STATUS.registered && st !== LINE_STATUS.adjust)) return st;
  return paymentRequested(pay) ? approvalLineStatus(pay) : LINE_STATUS.draft;
}

/**
 * 이 줄을 담은 페이먼트가 있나 (lineStateOf 의 pay 가 null 이 아닌가)의 SQL 짝. a: 줄 표 별칭(점 포함, 예 "QUOTATION_LINE.").
 * 줄 상태 칸이 '페이먼트등록'이어도 묶인 옛 줄이 있다. JS 쪽은 repo payments.paymentForLine·linePayments 로 찾아 lineStateOf 에 넘긴다.
 */
export const lineBoundSql = (a: string) =>
  `EXISTS (SELECT 1 FROM app_payment_line BPL JOIN QUOTATION_PAYMENT BP ON BP.num = BPL.pay_num WHERE BPL.line_num = ${a}num AND BP.pro_num = ${a}pro_num)`;
/**
 * 아직 아무 페이먼트에도 묶이지 않은 줄(묶인 페이먼트까지 본 상태가 '페이먼트등록'·'조정'). SQL 짝 lineFreeSql.
 * 여러 줄을 한꺼번에 바꾸는 곳(업체 이름 바꾸기가 따라 고칠 줄, 줄 저장이 상태를 다시 적을 줄)은 이 판단으로만 줄을 고른다.
 * 예전엔 업체 이름 바꾸기가 줄 상태 칸만 보고(lineUnpaidSql) 페이먼트에 묶인 옛 줄의 업체명까지 바꿔, 페이먼트 업체와 줄 업체가 갈렸다.
 */
export const isFreeLine = (l: LineState, pay: LinePay | null) => {
  const st = lineStateOf(l, pay);
  return !isCardLine(l) && (st === LINE_STATUS.registered || st === LINE_STATUS.adjust);
};
/** isFreeLine 의 SQL 짝 (a: 줄 표 별칭, 점 포함) */
export const lineFreeSql = (a: string) => `(${lineUnpaidSql(a)} AND NOT ${lineBoundSql(a)})`;

/**
 * 줄 수정은 '페이먼트등록'·'조정'·'임시저장'(승인요청 전)이거나 반려(팀장·관리팀·대표)된 상태이고 프로젝트가 잠기지 않았을 때만.
 * 상태는 묶인 페이먼트까지 본다(lineStateOf). 줄 상태가 무엇이든 담은 페이먼트에 승인이 났으면 고칠 수 없다.
 */
export function lineEditable(line: LineState, project: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">, pay: LinePay | null) {
  if (isCardLine(line) || projectLocked(project)) return false;
  if (pay && !paymentEditable(pay)) return false;
  const st = lineStateOf(line, pay);
  return st === LINE_STATUS.registered || st === LINE_STATUS.adjust || st === LINE_STATUS.draft || REJECTED_LINE.includes(st);
}

/**
 * 새 줄을 더할 수 있는가. 잠기지 않은 프로젝트는 볼 수 있는 사람 누구나, 관리팀·대표 승인으로 잠긴 프로젝트는 관리팀이 조정 줄만
 * (2026-12-17 사용자 결정 : 잠긴 뒤에도 관리팀은 조정 줄을 넣는다, 다른 줄은 잠금 유지). 화면(「줄 추가」)과 서버가 함께 쓴다.
 */
export const canAddLine = (m: Pick<Member, "neo_subteam" | "neo_manager">, project: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">, adjust: boolean) =>
  !projectLocked(project) || (adjust && isAdminTeam(m));
/** 잠긴 프로젝트에 관리팀이 조정 줄만 더할 수 있는 경우 (화면이 「조정」을 골라 둔 채 고정한다) */
export const adjustOnlyAdd = (m: Pick<Member, "neo_subteam" | "neo_manager">, project: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) =>
  projectLocked(project) && isAdminTeam(m);

/**
 * 승인이 끝난 프로젝트의 줄은 고칠 수 없다. 그런데 업체명이 비었거나 업체 등록의 이름과 달라지면 지급요청도 올릴 수 없으므로,
 * 경영관리가 업체명만 고칠 수 있다. (아직 지급요청서를 쓰지 않은 줄만. 다른 칸은 바꾸지 않는다)
 */
export function canFixCompany(m: Member, line: LineState, project: Pick<ProjectFlags, "confirm_admin" | "confirm_ceo">) {
  return isMgmt(m) && projectLocked(project) && isOpenLine(line);
}

/* ───────── 지급요청 3단 결재 ───────── */

export type PaymentFlags = {
  pay_wirteid: string | null;
  REQ_MANAGER: string | null;
  REQ_MANAGER_ID: string | null;
  REQ_ADMIN: string | null;
  REQ_CEO: string | null;
  PAY_STATUS: string | null;
  /**
   * 이 페이먼트를 지금 팀장 결재할(승인한 뒤에는 취소할) 사람. 팀장 승인 전: roles.approverSubteam 의 팀장(등록자가 그 프로젝트를 볼 수 있으면 등록자 팀, 계정이 없어졌거나 다른 팀으로 옮겨 못 보면 프로젝트 담당 팀. 승인요청 stepFor 와 같다).
   * 팀장 승인 뒤: 결재한 팀(app_payment_team)의 지금 팀장. 등록자가 팀을 옮겨도 바뀌지 않는다. 적어 둔 팀이 없는 옛 건은 승인한 사람(REQ_MANAGER_ID)이 지금도 이끄는 팀.
   * 조회할 때 채운다(repo/payments.ts LEADER_NOW_SQL). 없으면 null: 팀장 결재·취소를 할 사람이 없다.
   * 팀장 결재 칸(REQ_MANAGER_ID)에 이름이 남았다는 것만으로는 권한이 없다: 그 팀의 지금 팀장이어야 한다.
   * 빠뜨리면 팀장 결재가 아무에게도 안 보이므로 늘 채워 넘긴다(선택 칸이 아니다).
   */
  leader_now: string | null;
  /** 저장해 둔 지급예정일("2026-12-10"). 없으면 null. 대표가 승인 끝난 건을 반려할 수 있는지(payoutPassed) 가르는 데 쓰므로 늘 채워 넘긴다 */
  due_date: string | null;
  /** 결재 기록의 마지막 동작(없으면 null). 누가 반려했는지(rejectedStepOf)와, 관리팀 단계가 자동 통과인지 사람이 승인한 것인지(canCancelRequest) 가른다 */
  last_action: string | null;
};

export type PaymentAction =
  | "leaderApprove"
  | "leaderReject"
  | "adminApprove"
  | "adminReject"
  | "ceoApprove"
  | "ceoReset"
  | "requestCancel"
  | "delete";

/**
 * 결재에 올라와 있는가(임시저장·반려 뒤가 아님). 진행 상태(PAY_STATUS)가 Y이거나, 승인 칸(팀장·관리팀·대표) 가운데 하나라도 Y이면 올라온 것이다.
 * 옛 자료엔 진행 상태가 비어 있거나 R인데 승인이 난 건이 있다(팀장만, 관리팀만 승인한 건). 그런 건도 올라온 것으로 보고 남은 결재를 이어 간다
 * (2026-12-17 사용자 결정 : 관리팀만 승인한 옛 페이먼트는 「올라온 건으로 본다」). 반려는 모든 승인 칸을 N으로 되돌리므로 여기에 걸리지 않는다.
 * SQL 판은 paymentRequestedSql. 결재 차례(paymentWaits)·지급예정일(paymentDueKept)·가져온 뒤 정리(scripts/syncMerge.ts)가 모두 이 규칙을 쓴다.
 */
export const paymentRequested = (p: Pick<PaymentFlags, "PAY_STATUS" | "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO">) =>
  yes(p.PAY_STATUS) || yes(p.REQ_MANAGER) || yes(p.REQ_ADMIN) || yes(p.REQ_CEO);
export const paymentRequestedSql = (a: string) =>
  `(${yesSql(`${a}PAY_STATUS`)} OR ${yesSql(`${a}REQ_MANAGER`)} OR ${yesSql(`${a}REQ_ADMIN`)} OR ${yesSql(`${a}REQ_CEO`)})`;
/**
 * 지급예정일을 둘 수 있는 페이먼트 = 결재에 올라와 있는 페이먼트(대표 승인 뒤 포함). 반려(승인 풀림)·임시저장이면 둘 수 없다.
 * 화면 권한(paymentDueEditable)과 가져온 뒤 정리(syncMerge, SQL 짝 paymentRequestedSql)가 같은 뜻을 쓴다 (예전엔 둘이 따로 적혀 한 조합에서 달랐다).
 */
export const paymentDueKept = paymentRequested;
export const paymentDueKeptSql = paymentRequestedSql;

/**
 * 페이먼트 진행 상태 칸(PAY_STATUS)의 뜻: 'Y'(올림) · 'R'(반려) · ''(그 밖: 빈 값·N·공백·옛 값 = 아직 올리지 않음).
 * 이 칸을 견주거나 가르는 곳은 모두 이 읽기를 쓴다 (가져오기가 빈 값 → N 을 「예전 인트라넷에서 바뀜」으로 적었다).
 * SQL 짝 payStatusKindSql.
 */
export const payStatusKind = (v: string | null | undefined): "Y" | "R" | "" => (yes(v) ? "Y" : (v ?? "").trim().toUpperCase() === "R" ? "R" : "");
export const payStatusKindSql = (col: string) => `(CASE WHEN ${yesSql(col)} THEN 'Y' WHEN UPPER(${teamNameSql(col)}) = 'R' THEN 'R' ELSE '' END)`;

type PayStepFlags = Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS">;

/**
 * 페이먼트가 지금 어느 결재를 기다리는가. 결재 단추(paymentActions)·결재 대기·목록 「결재 구분」·지급예정일 권한이 모두 이 규칙을 쓴다
 * (예전엔 단추·대기 SQL·목록이 따로 판단해 어긋났다). SQL은 아래 paymentWaitsSql 이 같은 규칙이다.
 *  - 승인요청 전(임시저장)이거나 반려 뒤 다시 요청하지 않은 건은 아무 결재도 기다리지 않는다. 옛 자료엔 PAY_STATUS가 비어 있어도
 *    팀장 승인이 난 건이 있어 REQ_MANAGER도 함께 본다.
 *  - 팀장과 관리팀은 순서 없이 승인한다(관리팀이 먼저 승인해도 된다). 대표는 둘 다 끝난 뒤.
 */
export function paymentWaits(p: PayStepFlags) {
  const mgr = yes(p.REQ_MANAGER);
  const adm = yes(p.REQ_ADMIN);
  const ceo = yes(p.REQ_CEO);
  const requested = paymentRequested(p);
  const open = requested && !ceo;
  return { requested, open, leader: open && !mgr, admin: open && !adm, ceo: open && mgr && adm };
}

/** 결재 중인 페이먼트가 지금 기다리는 단계(팀장 → 관리팀 → 대표). 결재 중이 아니면 null. 프로젝트의 projectStepNow 와 같은 뜻 */
export function paymentStepNow(p: PayStepFlags): PayStep | null {
  const w = paymentWaits(p);
  return w.leader ? "leader" : w.admin ? "admin" : w.ceo ? "ceo" : null;
}

/** 팀장 결재를 기다리는데 결재할 지금 팀장이 없다(팀장이 내려갔거나 팀을 옮김). 관리팀 결재 대기에 「팀장 없음」으로 알린다. 프로젝트 stuckNoLeader 와 같은 뜻 */
export const paymentStuckNoLeader = (p: PayStepFlags & Pick<PaymentFlags, "leader_now">) => paymentWaits(p).leader && !(p.leader_now ?? "").trim();

/**
 * 「팀장 없음」 안내 문구 한 벌. team 은 결재할 팀: 프로젝트는 담당 팀, 페이먼트는 결재할 팀(roles.approverSubteam = repo approver_team).
 * 목록 칸 설명·결재 대기·요청서·서버 막음이 모두 이 문구를 쓴다. 「등록자 팀」처럼 짐작한 팀을 말하지 않는다.
 */
export function noLeaderText(team: string | null | undefined, when: "stuck" | "request", column?: string): string {
  const t = (team ?? "").trim();
  // column: 표 위 안내처럼 팀이 여러 개일 때, 팀 이름 대신 그 팀을 보이는 칸 이름을 가리킨다
  const who = column ? `「${column}」 칸의 팀` : t ? `「${t}」` : "결재할 팀";
  return when === "stuck"
    ? `${who}에 지금 팀장이 없어 팀장 결재 단계에서 보류되어 있습니다. 「직원 현황」에서 그 팀의 팀장을 지정하면 새 팀장이 이어서 결재합니다.`
    : `${who}에 팀장이 없어 승인요청할 수 없습니다. 관리팀에 「직원 현황」에서 그 팀의 팀장 지정을 요청해 주세요.`;
}

/** paymentWaits 와 같은 규칙의 SQL 조건. a: 페이먼트 표 별칭(점 포함) */
export function paymentWaitsSql(a = "A.") {
  const y = (c: string) => yesSql(`${a}${c}`);
  const n = (c: string) => notYesSql(`${a}${c}`);
  const open = `(${paymentRequestedSql(a)} AND ${n("REQ_CEO")})`;
  return {
    open,
    leader: `(${open} AND ${n("REQ_MANAGER")})`,
    admin: `(${open} AND ${n("REQ_ADMIN")})`,
    ceo: `(${open} AND ${y("REQ_MANAGER")} AND ${y("REQ_ADMIN")})`,
    /** 팀장이 승인한 뒤 관리팀 승인 전: 팀장이 승인을 취소(반려)할 수 있는 동안 */
    leaderUndo: `(${open} AND ${y("REQ_MANAGER")} AND ${n("REQ_ADMIN")})`,
  };
}

/**
 * 페이먼트가 결재의 어느 단계에 있나 (목록 결재 칸·결재 구분 검색·정렬·요청서 담당 칸이 모두 이 하나로 본다).
 *  - notRequested: 승인요청 전(임시저장)
 *  - rejected: 반려된 뒤 다시 요청하지 않음 (진행 상태 R, 대소문자·공백 무시)
 *  - open: 결재 중 (paymentWaits 가 다음 차례를 알려 준다)
 *  - done: 대표 승인까지 끝남
 * SQL 판은 paymentStageSql.
 */
export type PaymentStage = "notRequested" | "rejected" | "open" | "done";
export function paymentStage(p: PayStepFlags): PaymentStage {
  if (yes(p.REQ_CEO)) return "done";
  if (paymentRequested(p)) return "open";
  return payStatusKind(p.PAY_STATUS) === "R" ? "rejected" : "notRequested";
}
/** paymentStage 의 SQL 짝: 단계마다 조건 하나. a: 페이먼트 표 별칭(점 포함) */
export function paymentStageSql(a = "A."): Record<PaymentStage, string> {
  const req = paymentRequestedSql(a);
  const isR = `(${payStatusKindSql(`${a}PAY_STATUS`)} = 'R')`;
  return {
    done: yesSql(`${a}REQ_CEO`),
    open: `(${req} AND ${notYesSql(`${a}REQ_CEO`)})`,
    rejected: `(NOT ${req} AND ${isR})`,
    notRequested: `(NOT ${req} AND NOT ${isR})`,
  };
}

/** 결재가 어디까지 왔는지 한 마디로(엑셀의 「결재 상태」 칸). 화면은 세 칸으로 나눠 보인다(paymentStepShow) */
export function paymentStageText(p: PayStepFlags & Pick<PaymentFlags, "leader_now">): string {
  const stage = paymentStage(p), now = paymentStepNow(p);
  if (stage === "done") return "승인 완료";
  if (stage === "rejected") return "반려";
  return !now ? "요청 전" : paymentStuckNoLeader(p) ? "팀장 없음" : `${PAY_STEP_NAME[now]} 승인 대기`;
}

/**
 * 누른 결재를 지금 할 수 없는 까닭: 페이먼트의 지금 상태를 말로. 화면을 연 사이 거둬들이거나 반려되거나 앞 단계가 풀린 때의 안내는
 * 모두 이것을 쓴다(프로젝트는 projectStateReason).
 */
export function paymentStateReason(p: PayStepFlags & Pick<PaymentFlags, "last_action">): string {
  const stage = paymentStage(p);
  if (stage === "done") return "이미 대표 승인까지 끝난 페이먼트입니다.";
  if (stage === "rejected") return "이미 반려된 페이먼트입니다. 등록자가 다시 승인요청하면 결재할 수 있습니다.";
  if (stage === "notRequested")
    return p.last_action === "requestCancel" ? "등록자가 승인요청을 취소한 페이먼트입니다. 다시 승인요청하면 결재할 수 있습니다." : "아직 승인요청 전인 페이먼트입니다.";
  const w = paymentWaits(p);
  const who = (["leader", "admin", "ceo"] as const).filter((s) => w[s]).map((s) => PAY_STEP_NAME[s]);
  return `지금은 ${who.join("·")} 승인 대기 중인 페이먼트입니다.`;
}

/** 결재 칸(팀장·관리팀·대표) 하나의 표시 상태 */
export type PayStep = "leader" | "admin" | "ceo";
/** notTurn: 반려된 건에서 반려하지 않은 단계의 칸 */
export type PayStepShow = "approved" | "rejected" | "notRequested" | "waiting" | "noLeader" | "notTurn";
const STEP_COL: Record<PayStep, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO"> = { leader: "REQ_MANAGER", admin: "REQ_ADMIN", ceo: "REQ_CEO" };
export const PAY_STEP_NAME: Record<PayStep, string> = { leader: "팀장", admin: "관리팀", ceo: "대표" };
const REJECTED_BY: Record<string, PayStep> = { [LINE_STATUS.leaderRejected]: "leader", [LINE_STATUS.adminRejected]: "admin", [LINE_STATUS.ceoRejected]: "ceo" };
/** 반려 쪽에서 본 반려 근거: 결재 기록의 마지막 동작(last_action)과 묶인 첫 줄의 상태(line_status). repo payments.listPayments 가 함께 읽는다 */
export type RejectSeen = { last_action?: string | null; line_status?: string | null };
/**
 * 반려된 페이먼트를 어느 단계가 반려했나. 결재 기록의 마지막 동작이 반려면 그 단계다(새 인트라넷에서 반려한 건: 누른 단계가 기록에 있다).
 * 결재 기록이 없거나 마지막이 「예전 인트라넷에서 바뀜」인 건만 예전 인트라넷이 묶인 줄에 적은 상태(팀장반려 등)로 안다.
 * 예전엔 늘 묶인 첫 줄의 상태로만 짐작해, 줄 상태와 결재가 어긋난 옛 자료에서 다른 단계가 반려한 것으로 보였다.
 */
export const rejectedStepOf = (p: RejectSeen): PayStep | null => {
  const a = (p.last_action ?? "").trim();
  if (isRejectAction(a)) return (Object.keys(REJECT_OF) as PayStep[]).find((s) => REJECT_OF[s] === a) ?? null;
  // 마지막 기록이 반려가 아닌 다른 새 인트라넷 동작이면 반려한 단계를 모른다(줄 상태로 짐작하지 않는다)
  if (a && a !== OLD_INTRANET_ACTION) return null;
  return REJECTED_BY[(p.line_status ?? "").trim()] ?? null;
};
/**
 * 목록·결재 대기의 결재 칸 하나에 무엇을 보일지. 반려는 반려한 단계의 칸에만(누가 반려했는지는 rejectedStepOf, 모르는 옛 자료는 세 칸 모두).
 * 결재 중이면 「대기」, 팀장 차례인데 결재할 지금 팀장이 없으면 「팀장 없음」(paymentStuckNoLeader 와 같은 뜻).
 */
export function paymentStepShow(p: PayStepFlags & Pick<PaymentFlags, "leader_now"> & RejectSeen, step: PayStep): PayStepShow {
  if (yes(p[STEP_COL[step]])) return "approved";
  const stage = paymentStage(p);
  if (stage === "rejected") {
    const by = rejectedStepOf(p);
    return !by || by === step ? "rejected" : "notTurn";
  }
  if (stage === "notRequested") return "notRequested";
  if (step === "leader" && paymentStuckNoLeader(p)) return "noLeader";
  return "waiting";
}
/** 결재 칸 정렬 차례(화면 글자와 같은 차례: 요청 전 → 대기 → 반려 → 승인)의 SQL. 단계 판단은 paymentStageSql */
export function paymentStepRankSql(step: PayStep, a = "A.") {
  const st = paymentStageSql(a);
  return `CASE WHEN ${yesSql(`${a}${STEP_COL[step]}`)} THEN 3 WHEN ${st.rejected} THEN 2 WHEN ${st.notRequested} THEN 0 ELSE 1 END`;
}

/**
 * 관리팀이 지급예정일을 적을 수 있는가: 결재에 올라와 있는 건(paymentDueKept, 대표 승인 뒤 포함).
 * 자기 건 승인 금지와 별개로 지급 일정은 자기 건도 적을 수 있다.
 */
export function paymentDueEditable(m: Member, p: PayStepFlags) {
  return isAdminTeam(m) && paymentDueKept(p);
}

/**
 * 대표가 반려(승인 취소)할 수 없는 페이먼트. 단추(paymentActions)·서버·까닭(payoutPassedText)이 모두 이 하나를 본다.
 *  - 지급예정일이 비어 있으면(2026-12-28 결정) 이미 보냈는지 알 수 없다. 관리팀이 날짜(이미 보냈으면 보낸 날)를 적은 다음에만 반려한다.
 *  - 돈을 보낸 것으로 보는 페이먼트(paidOut).
 */
export const payoutPassed = (p: Pick<PaymentFlags, "REQ_CEO" | "due_date">, today = kstTodayIso()): boolean =>
  (yes(p.REQ_CEO) && !p.due_date) || paidOut(p, today);
/**
 * 돈을 보낸 것으로 보는 페이먼트(2026-12-28 결정): 대표 승인까지 끝났고 지급예정일이 오늘이거나 지났다. 「지급 완료」 칸을 따로 두지 않고 지급예정일을 지급한 날로 본다.
 * 이때는 대표가 반려(승인 취소)할 수 없다. 반려하면 새 건처럼 다시 올라와 같은 돈을 두 번 보낼 수 있다.
 * 아직 안 보냈다면 관리팀이 지급예정일을 뒤로 고친 다음 반려한다. 대표 승인 전에는 날짜가 지났어도 돈이 나가지 않았으므로 반려할 수 있다.
 */
export const paidOut = (p: Pick<PaymentFlags, "REQ_CEO" | "due_date">, today = kstTodayIso()): boolean =>
  yes(p.REQ_CEO) && !!p.due_date && p.due_date <= today;
/** 지급예정일 칸에 미리 넣을 날짜: 저장해 둔 것, 없으면 지급희망일. 지난 지급희망일은 넣지 않는다(그대로 승인하면 지급한 것으로 본다: paidOut) */
export function duePrefill(p: { due_date: string | null; pay_date: string | null }, today = kstTodayIso()): string {
  if (p.due_date) return p.due_date;
  const wish = toIso(p.pay_date);
  return wish >= today ? wish : "";
}
/** 이 승인으로 결재가 모두 끝나는가: 대표 승인, 또는 대표가 직접 올린 건의 관리팀 승인(ownPaymentRule.ceoAfterAdmin) */
export const finishesPayment = (a: PaymentAction, p: Pick<PaymentFlags, "REQ_MANAGER" | "last_action">): boolean =>
  a === "ceoApprove" || (a === "adminApprove" && p.last_action === CEO_OWN_REQUEST && yes(p.REQ_MANAGER));
/** 결재를 끝내는 승인을 물을 때 덧붙이는 말: 지급예정일이 이미 되었으면 승인하는 순간 지급한 것으로 본다(paidOut). 막지는 않는다 */
export const paidOnApproveText = (due: string | null, today = kstTodayIso()): string =>
  paidOut({ REQ_CEO: "Y", due_date: due }, today)
    ? `\n지급예정일(${showDate(due)})이 이미 되어, 승인하면 지급한 것으로 보고 대표가 반려할 수 없습니다. 아직 지급하지 않았다면 관리팀이 지급예정일을 이후 날짜로 바꿀 수 있습니다.`
    : "";
/** 반려를 막은 까닭(결재 칸 안내와 서버 막음이 함께 쓴다) */
export const payoutPassedText = (due: string | null) =>
  !due ? "지급예정일이 비어 있어 반려할 수 없습니다. 관리팀이 지급예정일을 먼저 입력해야 합니다(이미 지급했으면 지급한 날)." : `지급예정일(${showDate(due)})이 되어 지급한 것으로 보므로 반려할 수 없습니다. 아직 지급하지 않았다면 관리팀이 지급예정일을 이후 날짜로 바꾼 뒤 반려합니다.`;

/**
 * 등록자가 올린 승인요청을 스스로 거둘 수 있는가(「요청 취소」, 2026-12-28 결정): 결재 중이고 다른 사람이 아직 승인하지 않았을 때.
 * 등록자가 팀장이라 승인요청과 함께 통과한 팀장 단계(REQ_MANAGER_ID 가 등록자)는 다른 사람의 승인이 아니다.
 */
export function canCancelRequest(m: Member, p: PaymentFlags): boolean {
  if (!sameId(p.pay_wirteid, m.neo_id) || !paymentWaits(p).open) return false;
  // 관리팀장이 올려 함께 통과한 관리팀 단계도 마찬가지다. 사람이 승인했으면 마지막 기록이 adminApprove 다
  if (yes(p.REQ_ADMIN) && p.last_action !== AUTO_PASS_ACTION.admin) return false;
  return !yes(p.REQ_MANAGER) || sameId(p.REQ_MANAGER_ID, m.neo_id);
}

export function paymentActions(m: Member, p: PaymentFlags, today = kstTodayIso()): PaymentAction[] {
  const out: PaymentAction[] = [];
  const mgr = yes(p.REQ_MANAGER);
  const adm = yes(p.REQ_ADMIN);
  const ceo = yes(p.REQ_CEO);
  const w = paymentWaits(p);

  // 이 건의 팀장은 늘 지금 팀장(leader_now) 한 사람이다. 승인 전에는 결재할 팀의 지금 팀장이 결재하고, 승인 뒤에는 결재한 팀의 지금 팀장이 취소(반려)한다.
  // 팀장 결재 칸(REQ_MANAGER_ID)에 적혀 있어도 지금 그 팀의 팀장이 아니면 권한을 주지 않는다.
  // 지금 팀장이 없으면 팀장 결재는 멈춘다: 관리팀 결재 대기에 「팀장 없음」으로 보이고(paymentStuckNoLeader), 직원 현황에서 팀장을 지정하면 이어진다.
  const leaderId = (p.leader_now ?? "").trim();
  // 관리팀이 먼저 승인했어도 팀장 차례는 지나가지 않는다: 팀장 승인 전이면 대표 승인 전까지 팀장이 승인·반려한다.
  // 팀장이 이미 승인했으면 승인 취소(반려)는 관리팀 승인 전까지만
  if (leaderId && sameId(leaderId, m.neo_id)) {
    // 팀장은 승인 전에도 사유를 적어 반려할 수 있다 (예전엔 승인한 뒤에만 반려 가능)
    if (w.leader) out.push("leaderApprove", "leaderReject");
    else if (w.open && !adm) out.push("leaderReject");
  }
  const writer = sameId(p.pay_wirteid, m.neo_id);
  if (w.open && isAdminTeam(m)) {
    // 자기 건 규칙은 ownPaymentRule 한 곳: 결재 단추로는 자기 건을 관리팀 승인하지 않는다. 반려(되돌리기)는 그대로 둔다
    if (w.admin && ownPaymentRule.buttonApproves(m, p)) out.push("adminApprove");
    // 관리팀은 승인 전에도 사유를 적어 반려할 수 있다
    out.push("adminReject");
  }
  // 대표는 승인하지 않고 바로 반려할 수도 있다 (ceoReset: 승인 전이면 반려, 승인 뒤면 승인 취소)
  if (w.requested && isCeo(m) && adm) {
    if (w.ceo) out.push("ceoApprove");
    if (!payoutPassed(p, today)) out.push("ceoReset");
  }
  if (canCancelRequest(m, p)) out.push("requestCancel");

  // 삭제 권한도 승인 권한과 같은 함수로 가린다 (팀 칸이 「경영관리」인 계정 포함)
  if (isAdminTeam(m) || isCeo(m)) {
    if (!ceo) out.push("delete");
  } else if (writer && !mgr && !adm && !ceo) {
    out.push("delete");
  }
  return out;
}

/** 결재 동작의 화면 이름. 단추·요청서 결재 기록·변경 기록이 모두 이 이름표를 쓴다 (예전엔 다섯 곳에 따로 적었다) */
export const PAYMENT_ACTION_LABEL: Record<PaymentAction, string> = {
  leaderApprove: "팀장 승인",
  leaderReject: `${PAY_STEP_NAME.leader} 반려`,
  adminApprove: "관리팀 승인",
  adminReject: `${PAY_STEP_NAME.admin} 반려`,
  ceoApprove: "대표 승인",
  ceoReset: `${PAY_STEP_NAME.ceo} 반려`,
  requestCancel: "요청 취소",
  delete: "삭제",
};
/** 반려 동작: 사유를 받고, 모든 승인을 풀고, 결재란을 비우고, 등록자에게 메일을 보낸다 */
export const REJECT_ACTIONS = ["leaderReject", "adminReject", "ceoReset"] as const;
export type RejectAction = (typeof REJECT_ACTIONS)[number];
export const isRejectAction = (a: string): a is RejectAction => (REJECT_ACTIONS as readonly string[]).includes(a);
/** 단계마다 반려 동작 */
export const REJECT_OF: Record<PayStep, RejectAction> = { leader: "leaderReject", admin: "adminReject", ceo: "ceoReset" };
/** 반려한 단계 이름 (메일·안내 문구). 단계 이름은 PAY_STEP_NAME 한 곳에서 온다 */
export const REJECT_STEP = Object.fromEntries((Object.keys(REJECT_OF) as PayStep[]).map((s) => [REJECT_OF[s], PAY_STEP_NAME[s]])) as Record<RejectAction, string>;
/** 반려 이름표 한 벌: 「팀장 반려」처럼 단계를 붙인다. 반려한 단계를 모르는 옛 자료는 「반려」만 */
export const rejectLabel = (step: PayStep | null | undefined) => (step ? PAYMENT_ACTION_LABEL[REJECT_OF[step]] : "반려");

/**
 * 가져오기가 예전 인트라넷에서 바뀐 결재 칸을 받아 올 때 결재 기록에 남기는 동작.
 * 이 기록 앞의 결재자 이름·반려 사유는 지금 결재 상태와 맞는다고 볼 수 없어, 결재란·반려 안내는 이 뒤 기록만 믿는다.
 */
export const OLD_INTRANET_ACTION = "oldIntranet";
/** 가져오기가 남긴 기록 가운데 예전 인트라넷에서 (다시) 승인요청한 것의 사유 글자. 며칠째 기다리는지는 이것도 요청으로 센다 */
export const REQUEST_AGAIN = "승인요청";
export const OLD_INTRANET_LABEL = "예전 인트라넷에서 결재 상태나 내용이 바뀜";
/** 반려 안내에 보일 마지막 반려 기록(사유 있는 것). 그 뒤에 예전 인트라넷에서 바뀐 기록이 있으면 없음 */
export function lastRejectOf<T extends { action: string; reason: string | null }>(log: readonly T[]): T | undefined {
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].action === OLD_INTRANET_ACTION) return undefined;
    if (isRejectAction(log[i].action) && log[i].reason) return log[i];
  }
  return undefined;
}

/**
 * 승인 칸 묶음(팀장·관리팀·대표)에서 줄 상태를 정한다. 「방금 누른 동작」이 아니라 「결재가 어디까지 끝났나」로 정해,
 * 팀장 → 관리팀 순이든 관리팀 → 팀장 순이든 같은 처지의 줄은 같은 상태다.
 * 대표 승인 → 대표승인, 관리팀 승인(팀장 승인 여부와 상관없이) → 관리팀승인, 팀장만 → 팀장승인, 아무 승인 없음 → 팀장승인요청중.
 */
export function approvalLineStatus(p: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO">): string {
  if (yes(p.REQ_CEO)) return LINE_STATUS.ceo;
  if (yes(p.REQ_ADMIN)) return LINE_STATUS.admin;
  if (yes(p.REQ_MANAGER)) return LINE_STATUS.leader;
  return LINE_STATUS.requested;
}

const REJECTED_LINE_OF: Record<RejectAction, string> = {
  leaderReject: LINE_STATUS.leaderRejected,
  adminReject: LINE_STATUS.adminRejected,
  ceoReset: LINE_STATUS.ceoRejected,
};
const APPROVE_SET: Record<"leaderApprove" | "adminApprove" | "ceoApprove", "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO"> = {
  leaderApprove: "REQ_MANAGER",
  adminApprove: "REQ_ADMIN",
  ceoApprove: "REQ_CEO",
};

/**
 * 각 결재 동작이 바꾸는 값. now 는 동작 전 승인 칸이다: 승인 뒤 줄 상태는 바뀐 승인 칸 묶음(approvalLineStatus)으로 정한다.
 * 반려는 어느 단계든 모든 승인을 함께 푼다. 등록자가 고쳐서 처음부터 다시 올린다.
 */
export function paymentTransition(
  action: Exclude<PaymentAction, "delete">,
  now: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO">,
): {
  set: Partial<Record<"REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS", string>>;
  lineStatus: string;
  needsReason: boolean;
} {
  // 요청 취소: 승인요청 전(임시저장)으로 돌아간다. 반려가 아니라 사유·메일이 없다
  if (action === "requestCancel")
    return { set: { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "N" }, lineStatus: LINE_STATUS.draft, needsReason: false };
  if (isRejectAction(action))
    return { set: { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", PAY_STATUS: "R" }, lineStatus: REJECTED_LINE_OF[action], needsReason: true };
  const key = APPROVE_SET[action];
  return { set: { [key]: "Y" }, lineStatus: approvalLineStatus({ ...now, [key]: "Y" }), needsReason: false };
}

const LEVELS = ["staff", "leader", "admin", "ceo"] as const;

/**
 * 등록자 자기 페이먼트의 결재 규칙 한 곳: 자기 건은 결재 단추로 승인하지 못하고, 관리팀장 자기 건만 승인요청 때 관리팀 단계를 자동 통과한다(예외, decisions.md).
 *  - 결재 단추(buttonApproves): 등록자는 올라온 자기 건을 관리팀 승인하지 않는다. 팀장 결재를 건너뛰고 스스로 대표 단계로 보내지 못하게.
 *  - 예외(autoLevel): 승인요청 때는 등록자 등급까지 자동 통과한다(옛 Preview.php payrequest, 예전 방식 유지).
 *    관리팀장(requestLevel "admin")이 자기 건을 올리면 팀장·관리팀 단계가 그때 함께 통과되고 대표 결재만 남는다.
 *    관리팀 직원(팀장 아님)은 직원 등급이라 자동 통과가 없고, 다른 관리팀 사람이 승인한다.
 *  - 대표 자기 건도 관리팀 확인을 거친다(2026-12-28 결정): 승인요청 때는 팀장 단계만 통과하고, 관리팀이 승인하는 순간 대표 단계가 자동 통과해 끝난다(ceoAfterAdmin).
 *  - 자동 통과한 단계는 결재 기록에 사람이 누른 승인과 다른 동작(AUTO_PASS_ACTION)으로 남는다.
 * 두 규칙을 paymentActions·requestTransition 이 따로 적지 않고 여기만 본다 (tests/rules: 자기 건 규칙).
 */
export const ownPaymentRule = {
  buttonApproves: (m: Member, p: Pick<PaymentFlags, "pay_wirteid">) => !sameId(p.pay_wirteid, m.neo_id),
  /**
   * 승인요청 때 자동 통과할 등급. m 은 등록자, actor 는 버튼을 누른 사람. 둘 중 낮은 등급까지만.
   *  - 팀장 단계 자동 통과는 등록자가 지금 그 팀의 팀장(teamLeaderId)일 때뿐. 로그인이 막힌 등록자(neo_auth 0)·없어진 등록자는 자동 통과 없음.
   */
  autoLevel(m: Member | undefined, teamLeaderId: string | null, actor: Member | undefined = m): (typeof LEVELS)[number] {
    if (!m || !actor) return "staff";
    const own = m.neo_auth === 0 ? "staff" : requestLevel(m) === "leader" && !(!!teamLeaderId && sameId(m.neo_id, teamLeaderId)) ? "staff" : requestLevel(m);
    return LEVELS[Math.min(LEVELS.indexOf(own), sameId(actor.neo_id, m.neo_id) ? 3 : LEVELS.indexOf(requestLevel(actor)))];
  },
  /**
   * 관리팀이 승인하는 순간 대표 단계까지 끝나는 건인가: 대표가 직접 쓰고 직접 승인요청한 페이먼트.
   * 관리팀이 대표가 쓴 초안을 대신 요청한 건은 대표가 아직 올린다고 한 적이 없으므로 대표 승인을 기다린다.
   * 승인요청할 때 이 규칙으로 정해 기록(CEO_OWN_REQUEST)에 남기고, 승인할 때는 그 기록이 있고 등록자가 여전히 대표인지 본다.
   * writer: 등록자(없어진 계정이면 undefined), requester: 승인요청한 사람
   */
  ceoAfterAdmin: (writer: Member | undefined, requester: Member | undefined) =>
    !!writer && writer.neo_auth !== 0 && isCeo(writer) && sameId(requester?.neo_id, writer.neo_id),
};

/**
 * 승인요청 때 자동 통과한 관리팀·대표 단계의 결재 기록 동작. 사람이 누른 승인(adminApprove·ceoApprove)과 다른 동작으로 남긴다.
 * 예전엔 같은 adminApprove 에 작성자 아이디와 사유 글자 「자동 통과(작성자 단계)」로만 구분해, 기록만 보면 작성자가 자기 건을 관리팀 승인한 것처럼 보였다.
 * 결재란 이름(repo payments.signers)은 이 기록의 이름을 그 단계 이름으로 쓴다. 이 동작이 생기기 전 기록(adminApprove + 사유 글자)도 그대로 읽힌다.
 */
export const AUTO_PASS_ACTION = { admin: "adminAuto", ceo: "ceoAuto" } as const;
/** 대표가 직접 쓰고 직접 승인요청한 건이라는 기록. 승인요청(request) 바로 뒤에 남긴다 */
export const CEO_OWN_REQUEST = "ceoOwn";
export const CEO_OWN_LABEL = "대표 본인 건 확인";
export const AUTO_PASS_LABEL: Record<string, string> = {
  [AUTO_PASS_ACTION.admin]: "관리팀 자동 통과(등록자 단계)",
  [AUTO_PASS_ACTION.ceo]: "대표 자동 통과(등록자 단계)",
};

/**
 * 승인요청: 등록자 단계까지 자동 통과 (ownPaymentRule.autoLevel).
 * m 은 지급요청서 등록자, actor 는 버튼을 누른 사람. 둘 중 낮은 등급까지만 자동 통과한다.
 *  - 관리팀·대표가 직원 건을 대신 요청해도 팀장 결재를 건너뛰지 않는다(등록자가 낮다).
 *  - 대표가 쓴 건은 누가 올려도 관리팀 단계가 자동 통과하지 않는다. 관리팀이 대신 요청했으면 대표 승인도 따로 기다린다.
 *  - 등록자가 팀장 단계를 자동 통과하는 것은 등록자가 지금 그 팀의 팀장(teamLeaderId, 로그인할 수 있는 사람)일 때뿐이다.
 *    로그인이 막힌 등록자는 어느 단계도 자동 통과하지 않는다 (내려간·막힌 팀장 이름으로 팀장 승인이 적히던 것)
 *  - 등록자 계정이 없어진 옛 요청서(m 없음)는 어느 단계도 자동 통과하지 않는다.
 */
export function requestTransition(m: Member | undefined, teamLeaderId: string | null, actor: Member | undefined = m) {
  const lv = ownPaymentRule.autoLevel(m, teamLeaderId, actor);
  if (!m || lv === "staff") return staffRequest(teamLeaderId);
  // 대표 자기 건은 팀장 단계만 통과한다. 관리팀 확인은 누가 대신 올렸든 남긴다(ownPaymentRule.ceoAfterAdmin)
  const flags =
    lv === "admin" && !isCeo(m) ? { REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" }
    : { REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" };
  return { ...flags, REQ_MANAGER_ID: m.neo_id, lineStatus: approvalLineStatus(flags), ceoOwn: ownPaymentRule.ceoAfterAdmin(m, actor) };
}
function staffRequest(teamLeaderId: string | null) {
  const flags = { REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" };
  return { ...flags, REQ_MANAGER_ID: teamLeaderId, lineStatus: approvalLineStatus(flags), ceoOwn: false };
}

/** 지급요청서 저장은 어느 단계든 승인이 하나도 나기 전까지만 (팀장 결재가 빠진 채 관리팀·대표 승인이 난 건 포함) */
export const paymentEditable = (p: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO"> | null) =>
  !p || (!yes(p.REQ_MANAGER) && !yes(p.REQ_ADMIN) && !yes(p.REQ_CEO));

/** 승인요청은 아직 요청하지 않았거나 반려된 건만 (요청 중인 건을 다시 요청해 기록이 쌓이지 않게) */
export const paymentRequestable = (p: Pick<PaymentFlags, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS"> | null) =>
  !!p && paymentEditable(p) && !yes(p.PAY_STATUS);

/** 페이먼트 업체명 칸(QUOTATION_PAYMENT.com_name) 길이 */
export const PAY_COMPANY_MAX = 45;
/** 페이먼트의 업체 담당자·연락처 칸(pay_name·pay_phone) 길이. 업체 등록의 담당자·전화·휴대폰이 이 칸에 채워진다 */
export const PAY_CONTACT_MAX = 45;

/**
 * 한 페이먼트로 묶을 줄 검사: 고른 줄의 업체명(저장된 값). 문제가 있으면 안내, 없으면 "".
 * 줄 화면(창을 열기 전, 브라우저)·페이먼트 화면·저장이 모두 이 함수를 쓴다 (예전엔 세 곳에 따로 적어 조건이 어긋났다).
 */
export function groupPickProblem(companies: readonly (string | null | undefined)[]): string {
  if (!companies.length)
    return "묶을 항목을 먼저 선택해 주세요. 표 맨 왼쪽 「선택」 칸을 체크한 뒤 「그룹페이먼트」를 누릅니다. 한 항목만 올릴 때는 그 항목 오른쪽의 「페이먼트등록」을 누릅니다.";
  const names = [...new Set(companies.map((c) => (c ?? "").trim()))];
  if (names.includes("")) return "업체명이 비어 있는 항목은 페이먼트를 올릴 수 없습니다. 표에서 업체명을 입력하고 저장한 뒤 다시 눌러 주세요.";
  if (names.length > 1) return `「그룹페이먼트」는 업체명이 같은 항목끼리만 할 수 있습니다. 선택한 항목의 업체: ${names.join(", ")}`;
  if (names[0].length > PAY_COMPANY_MAX) return `업체명이 ${names[0].length}자입니다. 페이먼트에는 ${PAY_COMPANY_MAX}자까지 저장됩니다. 항목의 업체명을 줄여 주세요.`;
  return "";
}

/**
 * 페이먼트에 묶인 견적 줄 번호(quo_num): "2160,2161,2163" → [2160,2161,2163].
 * 쉼표 사이 앞뒤 공백은 무시하고, 숫자만인 조각(앞 0 허용, 0 제외)만 번호로 본다. 같은 번호는 한 번만.
 * SQL 판은 quoNumHasSql(그 번호가 있나)·firstQuoNumSql(첫 번호). 옛 칸을 다루는 곳(가져오기 비교·연결 표 맞추기·옛 값 정리)만 쓴다: 화면·목록은 연결 표(app_payment_line)로 읽는다.
 */
export function parseQuoNums(v: string | null | undefined): number[] {
  const out: number[] = [];
  for (const x of String(v ?? "").split(",")) {
    const t = x.trim();
    if (!/^[0-9]+$/.test(t)) continue;
    const n = Number(t);
    if (n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}
/** quo_num 을 ",12,13," 꼴로 (쉼표 둘레 공백을 빼고 조각 앞 0 을 뗀다). 아래 두 SQL 판만 쓴다 */
const quoCanonSql = (col: string) =>
  `REGEXP_REPLACE(CONCAT(',', REGEXP_REPLACE(REGEXP_REPLACE(COALESCE(${col}, ''), '\\\\s*,\\\\s*', ','), '^\\\\s+|\\\\s+$', ''), ','), ',0+(?=[0-9])', ',')`;
/** parseQuoNums(col) 에 번호(num: SQL 식, 양의 정수)가 있는가 */
export const quoNumHasSql = (num: string, col: string) => `(LOCATE(CONCAT(',', ${num}, ','), ${quoCanonSql(col)}) > 0)`;
/** parseQuoNums(col)[0] (없으면 NULL) */
export const firstQuoNumSql = (col: string) => `CAST(SUBSTRING(REGEXP_SUBSTR(${quoCanonSql(col)}, ',[1-9][0-9]*(?=,)'), 2) AS UNSIGNED)`;

/**
 * 페이먼트에 묶인 줄의 지금 실행가 합계. 목록·요청서 화면·세금 식 바꾸기 전 적어 두기가 모두 이것을 쓴다.
 * 묶인 번호(페이먼트의 line_nums: 연결 표) 가운데 하나라도 그 프로젝트 줄로 찾지 못하면(지워짐) null: 남은 줄로 합계를 내면 금액이 달라 보인다.
 */
export function linkedExecSum(
  p: { pro_num: number | string | null; line_nums: readonly number[] },
  lines: Iterable<{ num: number | string; pro_num: number | string | null; quo_execute: number | string | null }>,
): number | null {
  const nums = [...new Set(p.line_nums)];
  if (!nums.length) return null;
  const byNum = new Map<number, number>();
  for (const l of lines) if (Number(l.pro_num) === Number(p.pro_num)) byNum.set(Number(l.num), Number(l.quo_execute ?? 0));
  let sum = 0;
  for (const n of nums) {
    const v = byNum.get(n);
    if (v === undefined) return null;
    sum += v;
  }
  return sum;
}

/**
 * 묶인 실행가 항목이 삭제된 페이먼트(lines_gone: paymentLines.LINES_GONE_SQL)는 승인하지 못한다(사용자 결정 2026-12-31). 못 하면 그 까닭, 되면 "".
 * 반려·요청 취소·삭제는 된다. 화면의 승인 단추(PaymentButtons)와 서버(applyPaymentAction)가 이것 하나로 막는다.
 * paymentActions 에서 승인을 빼지 않는다: 결재 대기와 건수에 남아 있어야 결재자가 반려한다.
 */
export const approveBlock = (a: PaymentAction, p: { lines_gone: number | string }) =>
  a.endsWith("Approve") && Number(p.lines_gone) ? "묶인 실행가 항목이 삭제되어 승인할 수 없습니다. 반려하면 등록자가 페이먼트를 삭제하고 다시 등록합니다." : "";

/* ───────── 법인카드 ───────── */

type CardOwner = { writeID: string | null; neo_subteam: string | null };
/** 카드 사용이 붙은 프로젝트(지금 있는 것). 지워졌으면 null 로 넘긴다 */
export type CardProject = ProjectFlags & { subteam: string | null; common_project: string | null };

/**
 * 법인카드 사용 열람 (목록 SQL 판은 roleSql.seeCardWhere: tests/role-sql.test.ts 가 같은 답인지 확인).
 * 경영관리는 전체. 행사가 있으면 그 행사를 볼 수 있을 때. 행사가 없으면(일반관리비·접대비, 행사가 지워진 내역)
 * 사용 팀이 「대표」가 아니고, 사용 팀이 내 팀이거나 내가 등록한 것.
 */
export function canSeeCardUse(m: Member, c: CardOwner, p: Pick<CardProject, "subteam" | "common_project"> | null) {
  if (isMgmt(m)) return true;
  if (p) return canSeeProject(m, p);
  if (sameName(roleTeam(c.neo_subteam), CEO_SUBTEAM)) return false;
  const mine = roleOf(m).team;
  return (mine !== "" && sameName(roleTeam(c.neo_subteam), mine)) || sameId(c.writeID, m.neo_id);
}

/**
 * 법인카드 사용 내역을 고치거나 지울 수 없는 까닭, 할 수 있으면 null. 막는 규칙과 그 안내 글이 여기 하나다.
 * 등록할 수 있는 동안(관리팀·대표 승인 전, repo/projects.openProjectsFor)에는 등록한 사람이 고치고 지울 수도 있다: 승인요청 뒤에 등록은 되는데 바로 뒤에 틀린 금액을 본인이 고칠 수 없었다.
 * 팀장 승인 뒤에 직원이 실행가를 바꾸면 새 등록과 같이 팀장 승인이 풀린다(repo/cards.reopenForCard).
 */
export function cardUseBlock(m: Member, c: CardOwner, p: CardProject | null, verb: "수정할" | "삭제할" | "수정하거나 삭제할"): string | null {
  // 목록에서 안 보이는 내역은 등록한 본인도 다루지 않는다 (열람 규칙 하나: canSeeCardUse)
  if (!canSeeCardUse(m, c, p)) return `지금은 볼 수 없는 내역이라 ${verb} 수 없습니다.`;
  if (!isMgmt(m) && !sameId(c.writeID, m.neo_id)) return `등록자와 관리팀·대표만 ${verb} 수 있습니다.`;
  if (p && projectLocked(p)) return `${lockedProject(p)}의 내역이라 ${verb} 수 없습니다.`;
  return null;
}

/** 저장이 팀장 승인을 풀었을 때 결과 글 뒤에 붙이는 말. 화면은 이 말만 떼어 닫을 때까지 남긴다(Flash·RowToasts) */
export const REOPEN_NOTE = " 팀장 승인 뒤 내용이 바뀌어 팀장 승인을 해제했습니다.";
/** 승인요청 중인 프로젝트를 고쳐 승인요청이 취소됐다는 말(repo/projects). REOPEN_NOTE 와 같이 닫을 때까지 남긴다 */
export const REQUEST_OFF_NOTE = " 행사일이 아직 지나지 않아 승인요청을 취소했습니다. 행사가 끝난 뒤 다시 승인요청해 주세요.";

/** 업체명이 업체등록에 있는지 한 번에 물을 수 있는 수(partners/names). 화면은 이만큼씩 나누어 묻는다 */
export const NAMES_MAX = 1000;
