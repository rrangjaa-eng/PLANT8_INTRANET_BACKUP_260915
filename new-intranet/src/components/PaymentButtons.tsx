import { PayDueField } from "./PayDueField";
import { dueKeep } from "@/lib/keepForm";
import { PAY_APPROVE_TONE } from "./btnTone";
import { showDate } from "@/lib/dates";
import { won } from "@/lib/money";
import { approveBlock, duePrefill, finishesPayment, isRejectAction, PAYMENT_ACTION_LABEL, paymentActions, type PaymentAction } from "@/lib/rules";
import type { Member } from "@/lib/roles";
import { PAYMENT_BODY, PAYMENT_DELETE_VER, type Payment } from "@/lib/repo/payments";
import { verOf } from "@/lib/action";
import { dueSeenOf } from "@/lib/round";
import { ConfirmButton } from "./Confirm";
import { decidePayment, removePayment, savePayDue } from "@/app/(app)/payments/actions";
import { ApproveButton } from "@/app/(app)/payments/ApproveButton";
import { PayDelButton } from "./PayDelButton";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";
import { ActionForm } from "@/components/ActionForm";
import { FilesHold } from "./FilesHold";
import { payCompany } from "./PayCells";
import { payAsk } from "@/lib/payAsk";
import { ODD_OK } from "@/lib/oddValues";

const LABEL = PAYMENT_ACTION_LABEL;
/** 목록 칸 안에서 쓰는 짧은 이름: 누구 결재인지는 칸 머리(팀장·관리팀·대표)가 말해 준다 */
const SHORT = (a: PaymentAction) => (a === "delete" ? "삭제" : a === "requestCancel" ? "요청 취소" : isRejectAction(a) ? "반려" : "승인");

/** 지급요청 결재 버튼. 반려는 사유 칸을 펼쳐, 시스템 설정에 등록된 사유(reasons)에서 골라야 보낼 수 있다. */
export function PaymentButtons({ me, p, back, only, compact, reasons, approveFormId, dueSaved }: {
  me: Member; p: Payment; back: string; only?: PaymentAction[]; compact?: boolean; reasons: readonly string[];
  /** 관리팀 승인 폼의 id: 표의 다른 칸에 둔 지급예정일 칸(form 속성)을 이 승인과 함께 보낸다 */
  approveFormId?: string;
  /** 관리팀 승인 단추 옆에 지급예정일 칸과 「지급예정일 저장」(승인 없이 날짜만)을 함께 그린다(지급요청서 화면). 값은 저장돼 있는 지급예정일(없으면 빈 값) */
  dueSaved?: string;
}) {
  const acts = paymentActions(me, p).filter((a) => !only || only.includes(a));
  if (!acts.length) return null;
  // 대표 반려(ceoReset)는 승인 전후 모두 같은 이름: 어느 때든 모든 단계의 승인을 푼다
  const full = (a: PaymentAction) => LABEL[a];
  const name = (a: PaymentAction) => (compact ? SHORT(a) : full(a));
  // 묻는 글은 한 곳(lib/payAsk)에서 만든다. 어느 건인지 늘 적는다: 옆 줄을 잘못 누른 것을 알아채게 (여러 명이 쓸 때 보고서 68번)
  const ask = (a: PaymentAction) => payAsk(payCompany(p), won(p.pay_money) || p.pay_money || 0, LABEL[a]);
  const size = compact ? "btn mini" : "btn small";
  return (
    <div className={compact ? "row-actions tight" : "row-actions"}>
      {acts.map((a) =>
        a === "delete" ? (
          <ActionForm key={a} data-drops={`pay:${p.num}`} ver={verOf(p, PAYMENT_DELETE_VER)} action={removePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
            {!compact && <FilesHold free />}
            <PayDelButton message={ask(a)} files={p.body_files ?? ""} label={!compact} what={compact ? `P.NO ${p.num} 페이먼트` : undefined} />
          </ActionForm>
        ) : isRejectAction(a) ? (
          <RejectBox key={a}>
            <summary className={`${size} danger`} title={full(a)}>{name(a)}</summary>
            <ActionForm data-item={`pay:${p.num}`} round={p.round} action={decidePayment}>
              <input type="hidden" name="num" value={p.num} />
              <input type="hidden" name="action" value={a} />
              <input type="hidden" name="back" value={back} />
              <p className="reject-what">{payCompany(p)} {won(p.pay_money) || p.pay_money}원</p>
              {p.due_date ? <p className="error">반려하면 지급예정일 {showDate(p.due_date)}도 삭제됩니다.</p> : null}
              <ReasonPick name="reason_pick" textName="reason" options={reasons} required label="반려 사유" textLabel="사유 직접 입력" moreName="reason_more" maxLength={1000} />
              {!compact && <FilesHold free />}
              <button className="btn small danger" type="submit">{full(a)} 보내기</button>
            </ActionForm>
          </RejectBox>
        ) : a === "requestCancel" ? (
          <ActionForm key={a} round={p.round} action={decidePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            {!compact && <FilesHold free />}
            <ConfirmButton message={`${ask(a)}\n승인요청 전 상태로 돌아가고, 수정한 뒤 다시 승인요청할 수 있습니다.${p.due_date ? `\n지급예정일 ${showDate(p.due_date)}도 삭제됩니다.` : ""}`} className={size} title={LABEL[a]}>{name(a)}</ConfirmButton>
          </ActionForm>
        ) : (
          <ActionForm key={a} data-item={`pay:${p.num}`} round={p.round} action={decidePayment} data-keep={a === "adminApprove" ? dueKeep(p.num) : undefined} id={a === "adminApprove" ? approveFormId : undefined} className={a === "adminApprove" && dueSaved !== undefined ? "due-approve" : undefined}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="_seen" value={verOf(p, PAYMENT_BODY)} />
            <FilesHold num={p.num} seen={verOf(p, PAYMENT_BODY)} />
            {a === "adminApprove" && dueSaved !== undefined ? (
              <PayDueField seen={dueSeenOf(p)} saved={dueSaved} wish={duePrefill(p)} approve title="지급예정일" save={{ action: savePayDue, className: size, text: "지급예정일 저장" }} />
            ) : null}
            {/* 지급예정일 칸이 함께 가는 승인만: 비었으면 묻고, 답을 이 칸으로 보낸다(oddValues.askNoDue) */}
            {a === "adminApprove" && (dueSaved !== undefined || approveFormId) ? <input type="hidden" name={ODD_OK} /> : null}
            <ApproveButton act={a} wish={duePrefill(p)} off={!!approveBlock(a, p)} message={ask(a)} finishes={finishesPayment(a, p)} due={p.due_date} className={`${size} ${PAY_APPROVE_TONE}`} title={LABEL[a]}>{name(a)}</ApproveButton>
          </ActionForm>
        ),
      )}
    </div>
  );
}
