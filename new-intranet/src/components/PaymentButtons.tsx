import { paymentActions, type PaymentAction } from "@/lib/rules";
import type { Member } from "@/lib/roles";
import { PAYMENT_BODY, type Payment } from "@/lib/repo/payments";
import { verOf } from "@/lib/action";
import { ConfirmButton } from "./Confirm";
import { decidePayment, removePayment, savePayDue } from "@/app/(app)/payments/actions";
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
export function PaymentButtons({ me, p, back, only, compact, reasons, approveFormId, dueDefault, dueSaved }: {
  me: Member; p: Payment; back: string; only?: PaymentAction[]; compact?: boolean; reasons: readonly string[];
  /** 관리팀 승인 폼의 id: 표의 다른 칸에 둔 지급예정일 칸(form 속성)을 이 승인과 함께 보낸다 */
  approveFormId?: string;
  /** 관리팀 승인 단추 옆에 지급예정일 칸과 「지급예정일 저장」(승인 없이 날짜만)을 함께 그린다(지급요청서 화면). 값은 미리 넣어 둘 날짜 */
  dueDefault?: string;
  /** 지급예정일이 이미 저장돼 있는가. 아니면 칸의 날짜(희망일을 미리 넣은 것) 옆에 「저장 전」을 붙인다 */
  dueSaved?: boolean;
}) {
  const acts = paymentActions(me, p).filter((a) => !only || only.includes(a));
  if (!acts.length) return null;
  // 대표: 승인 전에는 「반려」, 승인한 뒤에는 「리셋(반려)」. 둘 다 모든 단계의 승인을 푼다
  const ceoDone = (p.REQ_CEO ?? "").trim() === "Y";
  const full = (a: PaymentAction) => (a === "ceoReset" && !ceoDone ? "대표 반려" : LABEL[a]);
  const name = (a: PaymentAction) => (compact ? (a === "ceoReset" && !ceoDone ? "반려" : SHORT[a]) : full(a));
  const size = compact ? "btn mini" : "btn small";
  return (
    <div className={compact ? "row-actions tight" : "row-actions"}>
      {acts.map((a) =>
        a === "delete" ? (
          <form key={a} action={removePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
            <DelButton message="페이먼트를 삭제하시겠습니까?" label={!compact} what={compact ? `P.NO ${p.num} 페이먼트` : undefined} />
          </form>
        ) : REJECT.includes(a) ? (
          <details key={a} className="reject">
            <summary className={`${size} ${compact ? "line-danger" : "danger"}`} title={full(a)}>{name(a)}</summary>
            <form action={decidePayment}>
              <input type="hidden" name="num" value={p.num} />
              <input type="hidden" name="action" value={a} />
              <input type="hidden" name="back" value={back} />
              <ReasonPick name="reason_pick" textName="reason" options={reasons} required label="반려 사유" textLabel="사유 직접 입력" maxLength={1000} />
              <button className="btn small danger" type="submit">{full(a)} 보내기</button>
            </form>
          </details>
        ) : (
          <form key={a} action={decidePayment} id={a === "adminApprove" ? approveFormId : undefined} className={a === "adminApprove" && dueDefault !== undefined ? "due-approve" : undefined}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="_seen" value={verOf(p, PAYMENT_BODY)} />
            {a === "adminApprove" && dueDefault !== undefined ? (
              <>
                <label>지급예정일{dueSaved ? null : <span className="due-unsaved">저장 전</span>} <input type="date" name="due_date" defaultValue={dueDefault} min="1990-01-01" max="2100-12-31" data-twin={`due-${p.num}`} /></label>
                <button className={size} type="submit" formAction={savePayDue}>지급예정일 저장</button>
              </>
            ) : null}
            <ConfirmButton message={`${LABEL[a]} 하시겠습니까?`} className={`${size} ok`} title={LABEL[a]}>{name(a)}</ConfirmButton>
          </form>
        ),
      )}
    </div>
  );
}
