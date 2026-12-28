/**
 * 승인요청 차례(round): 그 건의 마지막 승인요청 기록 번호. 없으면 0.
 * 화면이 본 번호를 숨은 칸 ROUND_FIELD 로 보내고, 승인·반려·요청 취소·승인 취소가 잠근 뒤 견준다. 그사이 요청이 거둬졌다가(반려되었다가) 다시 올라왔으면
 * 상태만으로는 구분되지 않아, 옛 화면에서 누른 결재가 새 요청에 들어갔다. 프로젝트와 페이먼트가 함께 쓴다.
 */
import { FormError } from "./form";
import { OLD_INTRANET_ACTION, REQUEST_AGAIN } from "./rules";

export const ROUND_FIELD = "_round";
const REQUEST: Record<"project" | "payment", string> = { project: "manager", payment: "request" };
/** 승인요청 기록인가(예전 인트라넷에서 올라온 것도 요청이다). a: 결재 기록 표 별칭(점 포함) */
export const isRequestSql = (target: keyof typeof REQUEST, a: string) =>
  `(${a}action = '${REQUEST[target]}' OR (${a}action = '${OLD_INTRANET_ACTION}' AND ${a}reason = '${REQUEST_AGAIN}'))`;
/** 차례를 읽는 하위 질의. numCol: 그 건의 번호 칸("A.num", "p.pro_num") 또는 "?" */
export const roundSql = (target: keyof typeof REQUEST, numCol: string) =>
  `(SELECT COALESCE(MAX(RQ.id), 0) FROM app_approval_log RQ WHERE RQ.target = '${target}' AND RQ.target_num = ${numCol} AND ${isRequestSql(target, "RQ.")})`;

export const ROUND_MOVED = "그사이 요청이 취소되었다가 다시 올라왔습니다. 내용을 다시 확인해 주세요.";
/** 지급예정일 칸이 보내는 「화면이 본 값」: 차례와 날짜. 날짜만 보내면, 요청이 거둬졌다가 다시 올라와 둘 다 빈 날짜일 때 옛 화면의 날짜가 새 요청에 들어간다 */
export const dueSeenOf = (p: { round: number; due_date: string | null }) => `${p.round}/${p.due_date ?? ""}`;
/** 화면이 보낸 dueSeenOf 값을 차례와 날짜로 나눈다. 「/」가 없는 옛 화면의 값은 날짜로만 읽혀 차례가 맞지 않는다 */
export function splitDueSeen(seen: string): { round: string; due: string } {
  const at = seen.indexOf("/");
  return at < 0 ? { round: "", due: seen } : { round: seen.slice(0, at), due: seen.slice(at + 1) };
}
/** 잠근 뒤 부른다. seen: 화면이 보낸 값(빈 값은 같다고 보지 않는다, ver.sameVer 와 같다). undefined 면 견주지 않는다(화면 없이 부를 때) */
export function checkRound(seen: string | undefined, now: number | string) {
  if (seen !== undefined && seen !== String(now)) throw new FormError(ROUND_MOVED);
}
