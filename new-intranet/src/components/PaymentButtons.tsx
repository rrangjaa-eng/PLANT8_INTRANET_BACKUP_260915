import { paymentActions, type PaymentAction } from "@/lib/rules";
import type { Member } from "@/lib/roles";
import type { Payment } from "@/lib/repo/payments";
import { ConfirmButton } from "./Confirm";
import { decidePayment, removePayment } from "@/app/(app)/payments/actions";

const LABEL: Record<PaymentAction, string> = {
  leaderApprove: "팀장 승인",
  leaderReject: "팀장 반려",
  adminApprove: "관리팀 승인",
  adminReject: "관리팀 반려",
  ceoApprove: "대표 승인",
  ceoReset: "대표 리셋(반려)",
  delete: "삭제",
};
const REJECT: PaymentAction[] = ["leaderReject", "adminReject", "ceoReset"];

/** 지급요청 결재 버튼. 반려는 사유 입력칸을 펼쳐 적어야 보낼 수 있다. */
export function PaymentButtons({ me, p, back, only }: { me: Member; p: Payment; back: string; only?: PaymentAction[] }) {
  const acts = paymentActions(me, p).filter((a) => !only || only.includes(a));
  if (!acts.length) return null;
  return (
    <div className="row-actions">
      {acts.map((a) =>
        a === "delete" ? (
          <form key={a} action={removePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
            <ConfirmButton message="지급요청서를 삭제하시겠습니까?" className="btn small danger">삭제</ConfirmButton>
          </form>
        ) : REJECT.includes(a) ? (
          <details key={a} className="reject">
            <summary className="btn small danger">{LABEL[a]}</summary>
            <form action={decidePayment}>
              <input type="hidden" name="num" value={p.num} />
              <input type="hidden" name="action" value={a} />
              <input type="hidden" name="back" value={back} />
              <label>반려 사유<textarea name="reason" required maxLength={1000} rows={2} /></label>
              <button className="btn small danger" type="submit">{LABEL[a]} 보내기</button>
            </form>
          </details>
        ) : (
          <form key={a} action={decidePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            <ConfirmButton message={`${LABEL[a]} 하시겠습니까?`} className="btn small ok">{LABEL[a]}</ConfirmButton>
          </form>
        ),
      )}
    </div>
  );
}
