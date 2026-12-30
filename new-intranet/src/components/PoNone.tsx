import { yes } from "@/lib/flags";
import { PO_REASON, poList } from "@/lib/po";
import { Why } from "./Why";

/**
 * PO 번호 없이 승인요청한 프로젝트의 표시. 누르면 요청 때 적은 사유가 보인다(프로젝트 목록·결재 대기).
 * 사유를 받기 전에 올라온 건도 결재가 남았으면 알린다. 이미 최종 승인된 예전 건은 결재할 것이 없어 표시하지 않는다
 */
export const PoNone = ({ p }: { p: { confirm_manager: string | null; confirm_ceo: string | null; po_number: string | null; po_reason: string | null } }) =>
  yes(p.confirm_manager) && !poList(p.po_number).length && (p.po_reason || !yes(p.confirm_ceo))
    ? <> <Why className="chip info" text={`${PO_REASON}: ${p.po_reason || "기록 없음"}`}>PO 없음</Why></> : null;
