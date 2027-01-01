/**
 * 사유 고르기: 지급희망일 사유, 페이먼트 반려 사유, 프로젝트 반려 사유, PO 없음 사유는
 * 시스템 설정에 등록한 목록에서 고른다. 목록은 일마다 따로 둔다: 하나를 함께 쓰면 프로젝트를 반려할 때 「계좌 정보 확인 필요」 같은 페이먼트 사유가 나왔다. 목록에 없는 경우를 위해 「기타(직접 입력)」을 늘 끝에 둔다.
 * 순수 함수라 화면과 서버가 같이 쓴다.
 */
import { josa } from "./josa";
export const REASON_ETC = "기타(직접 입력)";

export const DEFAULT_PAY_DATE_REASONS = ["업체 요청", "계약서에 정한 지급일", "선금·착수금", "행사 전에 지급 필요", "세금계산서 발행일 기준"];
export const DEFAULT_REJECT_REASONS = ["금액이 견적·계약과 다름", "증빙(세금계산서·견적서) 누락", "계좌 정보 확인 필요", "세부사항 보완 필요", "중복 요청"];
export const DEFAULT_PROJECT_REJECT_REASONS = ["실행가 확인 필요", "견적 항목 확인 필요", "미등록 페이먼트 있음", "계산서 확인 필요"];
export const DEFAULT_PO_REASONS = ["발주서 추후 발행", "클라이언트가 발행하지 않음"];

export type Reason = { pick: string; typed: string };
/** 저장된 사유 한 줄 → 고르는 칸·적는 칸. 목록에 없는 글은 기타로 */
export function reasonOf(saved: string, options: readonly string[]): Reason {
  const s = saved.trim();
  return options.includes(s) ? { pick: s, typed: "" } : { pick: s ? REASON_ETC : "", typed: s };
}
/** 고른 것을 사람이 읽는 한 줄로 (저장되는 글과 같다) */
export const reasonShown = (r: Reason) => (r.pick === REASON_ETC ? r.typed : r.pick);

/** 고른 값과 직접 적은 글 → 저장할 사유. 고르지 않았거나 기타인데 글이 없으면 "" */
export function resolveReason(pick: string, typed: string, list: readonly string[]): string {
  const p = pick.trim();
  if (p === REASON_ETC) return typed.trim();
  return list.includes(p) ? p : "";
}

/** 고른 사유에 덧붙인 말(안 적어도 됨). 「금액이 견적·계약과 다름 · 견적은 110만원」처럼 한 줄로 저장된다 */
export const REASON_MORE = "덧붙일 말";
export const withMore = (reason: string, more: string) => (reason && more.trim() ? `${reason} · ${more.trim()}` : reason);

/** 사유가 빈 채로 온 까닭(resolveReason 이 "" 일 때). 화면을 연 뒤 설정에서 빠진 사유는 적는 칸이 없으므로 적으라고 하지 않는다(5차 검토 77) */
export function reasonMissing(pick: string, label: string): string {
  const p = pick.trim();
  if (!p) return `${label}를 선택해 주세요.`;
  if (p === REASON_ETC) return `${label}를 입력해 주세요.`;
  return `선택한 ${label} 「${p}」${josa(p, "은는")} 그사이 설정에서 제외되었습니다. 다시 선택해 주세요.`;
}

/** 사유 목록 검사. 문제가 있으면 안내 문구, 없으면 "" */
export function checkReasons(list: string[], label: string): string {
  if (list.length > 20) return `${label}는 20개까지 등록할 수 있습니다.`;
  for (const r of list) {
    if (r.length > 60) return `${label} 「${r}」${josa(String(r), "이가")} 너무 깁니다. 60자 안으로 입력해 주세요.`;
    if (r === REASON_ETC || r === "기타") return `「${r}」${josa(String(r), "은는")} 입력하지 않아도 됩니다. 「${REASON_ETC}」${josa(String(REASON_ETC), "은는")} 목록 끝에 항상 표시됩니다.`;
  }
  return "";
}
