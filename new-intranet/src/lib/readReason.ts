/** 저장할 때 사유 칸을 읽는 한 곳: 고른 사유(또는 직접 입력)에 덧붙일 말을 이어 한 줄로 준다. 화면 부품은 components/ReasonPick */
import { checkLen, FormError, str, text } from "./form";
import { REASON_MORE, reasonMissing, resolveReason, withMore } from "./reasons";

const MAX = 1000;
/** list: 그 일의 사유 목록(시스템 설정). at: 칸 이름. 덧붙일 말은 칸이 없어도(예전 화면) 된다 */
export function readReason(fd: FormData, label: string, list: readonly string[], at = { pick: "reason_pick", typed: "reason", more: "reason_more" }): string {
  const pick = str(fd, at.pick, 80);
  const reason = resolveReason(pick, text(fd, at.typed, MAX, label), list);
  if (!reason) throw new FormError(reasonMissing(pick, label));
  return checkLen(withMore(reason, text(fd, at.more, MAX, REASON_MORE)), MAX, label);
}
/** PO 번호 없이 승인요청할 때의 칸 이름 */
export const PO_REASON_AT = { pick: "po_reason_pick", typed: "po_reason", more: "po_reason_more" };
