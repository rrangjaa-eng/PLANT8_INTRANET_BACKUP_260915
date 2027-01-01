/**
 * 지금 할 수 있는가: 화면의 단추와 서버(잠근 뒤 다시 보기)가 함께 쓰는 답. 승인 차례와 단추는 rules.ts(projectActions·paymentActions), 나머지 「할 수 있는가」는 여기다.
 * 화면이 따로 적은 조건과 서버 조건이 달라, 등록은 되는데 바로 뒤에 고칠 수 없거나 할 수 있는 일에 단추가 없던 것을 한 답으로 맞춘다.
 */
import { yes } from "./flags";
import { isMgmt, sameId, type Member } from "./roles";
import {
  cardUseBlock as ruleBlock, isOpenLine, lineBoundSql, lineOpenSql, lineStateOf, LINE_STATUS, projectActions, projectLocked, projectWaits,
  type CardProject, type LinePay, type LineState, type ProjectFlags,
} from "./rules";

type Steps = Pick<ProjectFlags, "confirm_manager" | "confirm_kuckjang" | "confirm_admin" | "confirm_ceo">;

/* ───────── 법인카드 내역 ───────── */

/**
 * 법인카드 사용 내역을 고치거나 지울 수 없는 까닭, 할 수 있으면 null. 등록할 수 있는 동안(관리팀·대표 승인 전, repo/projects.openProjectsFor)에는
 * 등록한 사람이 고치고 지울 수도 있다: 승인요청 뒤에 등록은 되는데 바로 뒤에 틀린 금액을 본인이 고칠 수 없었다(B-04).
 * 팀장 승인 뒤에 직원이 실행가를 바꾸면 새 등록과 같이 팀장 승인이 풀린다(repo/cards.reopenForCard).
 * 볼 수 있는가·등록한 사람인가·잠겼는가와 그 글은 rules.cardUseBlock 그대로다. 그 함수의 「승인요청한 뒤」 줄만 여기서는 보지 않는다.
 */
export const cardUseBlock = (m: Member, c: Parameters<typeof ruleBlock>[1], p: CardProject | null, verb: Parameters<typeof ruleBlock>[3]): string | null =>
  ruleBlock(m, c, p && { ...p, confirm_manager: null, confirm_kuckjang: null }, verb);

/* ───────── 프로젝트 승인요청 취소 ───────── */

/** 취소할 수 있는지 볼 때 함께 보는 결재 기록의 마지막 동작과 그 사람(목록 줄의 last_action·last_actor_id) */
export type LastSign = { last_action?: string | null; last_actor_id?: string | null };
/**
 * 올린 승인요청을 스스로 거둘 수 있는가(「요청 취소」, 페이먼트의 rules.canCancelRequest 와 같은 규칙): 다른 사람이 아직 아무도 승인하지 않았을 때, 승인요청할 수 있는 그 사람이.
 * 담당자이고, 담당자가 승인요청할 수 없게 된 건은 대신 요청하는 담당 팀 팀장·관리팀이다(rules.projectActions 에 요청 전 모습으로 물어 같은 사람이 나온다).
 * 담당자가 팀장이라 승인요청과 함께 통과한 팀장 단계(마지막 기록이 내가 한 leader)는 다른 사람의 승인이 아니다.
 */
export function canCancelProjectRequest(m: Member, p: ProjectFlags & LastSign, projectLeaderId: string | null, writerGone = false): boolean {
  if (!yes(p.confirm_manager) || projectLocked(p)) return false;
  if (yes(p.confirm_kuckjang) && !(p.last_action === "leader" && sameId(p.last_actor_id, m.neo_id))) return false;
  const before = { writeid: p.writeid, confirm_manager: null, confirm_kuckjang: null, confirm_admin: null, confirm_ceo: null, project_date: "2000.01.01" };
  return projectActions(m, before, projectLeaderId, writerGone).includes("manager");
}

/* ───────── 저장하면 팀장 승인이 풀리는가 ───────── */

/** 내용이나 견적 항목을 고쳐 저장하면 팀장 승인이 풀리는 프로젝트인가: 저장이 푸는 조건(repo/projects.reopenLeaderReview)과 같은 답. 저장 단추가 이름을 고를 때 쓴다(saveLabel) */
export const saveReopens = (p: Steps): boolean => projectWaits(p).admin && !yes(p.confirm_ceo);
/** 법인카드 내역의 저장·삭제는 관리팀·대표가 하면 풀지 않는다(repo/cards.reopenForCard) */
export const saveReopensCard = (m: Member, p: Steps | null): boolean => !!p && !isMgmt(m) && saveReopens(p);
/** 저장 단추의 이름 */
export const saveLabel = (reopens: boolean, label = "저장"): string => (reopens ? `${label}(팀장 승인 해제)` : label);

/* ───────── 페이먼트로 올릴 항목 ───────── */

/**
 * 「페이먼트 미등록 항목만」과 미등록 건수가 세는 항목: 아직 페이먼트로 올리지 않았고 실행가가 0이 아닌 것. SQL 짝 payTodoSql.
 * 올릴 수 있는 항목(고르는 칸, rules.linePayableSql)과는 다르다: 실행가 0인 항목도 고르면 올릴 수는 있다.
 */
export const payTodo = (l: LineState, pay: LinePay | null): boolean =>
  isOpenLine(l) && lineStateOf(l, pay) === LINE_STATUS.registered && Number(l.quo_execute ?? 0) !== 0;
/** payTodo 의 SQL 판. a: 견적 줄 별칭(점 포함) */
export const payTodoSql = (a: string) => `(${lineOpenSql(a)} AND NOT ${lineBoundSql(a)} AND COALESCE(${a}quo_execute, 0) <> 0)`;
