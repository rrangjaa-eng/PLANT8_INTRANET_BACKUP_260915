import { yes } from "@/lib/flags";
import { PO_REASON, poList } from "@/lib/po";
import { Why } from "./Why";

/** PO 번호 없이 승인요청한 프로젝트의 표시. 누르면 요청 때 적은 사유가 보인다(프로젝트 목록·결재 대기) */
export const PoNone = ({ p }: { p: { confirm_manager: string | null; po_number: string | null; po_reason: string | null } }) =>
  yes(p.confirm_manager) && p.po_reason && !poList(p.po_number).length ? <> <Why className="chip info" text={`${PO_REASON}: ${p.po_reason}`}>PO 없음</Why></> : null;
