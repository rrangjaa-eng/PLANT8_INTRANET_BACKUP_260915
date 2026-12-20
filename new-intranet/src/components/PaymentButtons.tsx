import { paymentActions, type PaymentAction } from "@/lib/rules";
import type { Member } from "@/lib/roles";
import type { Payment } from "@/lib/repo/payments";
import { ConfirmButton } from "./Confirm";
import { decidePayment, removePayment } from "@/app/(app)/payments/actions";
import { DelButton } from "./DelButton";
import { ReasonPick } from "./ReasonPick";

const LABEL: Record<PaymentAction, string> = {
  leaderApprove: "팀장 승인",
  leaderReject: "팀장 반려",
  adminApprove: "관리팀 승인",
  adminReject: "관리팀 반려",
  ceoApprove: "대표 승인",
  ceoReset: "대표 리셋(반려)",
  delete: "삭제",
};
/** 목록 칸 안에서 쓰는 짧은 이름: 누구 결재인지는 칸 머리(팀장·관리팀·대표)가 말해 준다 */
const SHORT: Record<PaymentAction, string> = {
  leaderApprove: "승인", leaderReject: "반려", adminApprove: "승인", adminReject: "반려", ceoApprove: "승인", ceoReset: "리셋", delete: "삭제",
};
const REJECT: PaymentAction[] = ["leaderReject", "adminReject", "ceoReset"];

/** 지급요청 결재 버튼. 반려는 사유 칸을 펼쳐, 시스템 설정에 등록된 사유(reasons)에서 골라야 보낼 수 있다. */
export function PaymentButtons({ me, p, back, only, compact, reasons }: { me: Member; p: Payment; back: string; only?: PaymentAction[]; compact?: boolean; reasons: readonly string[] }) {
  const acts = paymentActions(me, p).filter((a) => !only || only.includes(a));
  if (!acts.length) return null;
  const name = (a: PaymentAction) => (compact ? SHORT[a] : LABEL[a]);
  const size = compact ? "btn mini" : "btn small";
  return (
    <div className={compact ? "row-actions tight" : "row-actions"}>
      {acts.map((a) =>
        a === "delete" ? (
          <form key={a} action={removePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
            <DelButton message="지급요청서를 삭제하시겠습니까?" label={!compact} />
          </form>
        ) : REJECT.includes(a) ? (
          <details key={a} className="reject">
            <summary className={`${size} ${compact ? "line-danger" : "danger"}`} title={LABEL[a]}>{name(a)}</summary>
            <form action={decidePayment}>
              <input type="hidden" name="num" value={p.num} />
              <input type="hidden" name="action" value={a} />
              <input type="hidden" name="back" value={back} />
              <ReasonPick name="reason_pick" textName="reason" options={reasons} required label="반려 사유" textLabel="사유 직접 입력" maxLength={1000} />
              <button className="btn small danger" type="submit">{LABEL[a]} 보내기</button>
            </form>
          </details>
        ) : (
          <form key={a} action={decidePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            <ConfirmButton message={`${LABEL[a]} 하시겠습니까?`} className={`${size} ok`} title={LABEL[a]}>{name(a)}</ConfirmButton>
          </form>
        ),
      )}
    </div>
  );
}
