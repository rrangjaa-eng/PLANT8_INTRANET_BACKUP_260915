import { statusOf } from "@/lib/reserveRules";

/** PO별 리저브의 상태 표시(목록·상세·계산서 화면이 같이 쓴다). 지정할 잔액이 남은 것은 초록 굵은 글자, 끝난 「소진」은 회색 */
export function ReserveState({ left, uses }: { left: number; uses: number }) {
  const s = statusOf(left, uses);
  return s === "소진" ? <span className="chip no">{s}</span> : <b className="chip info">{s}</b>;
}
