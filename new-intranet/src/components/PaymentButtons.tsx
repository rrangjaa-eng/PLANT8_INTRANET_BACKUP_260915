import { DateInput } from "@/components/DateInput";
import { PAY_APPROVE_TONE } from "./btnTone";
import { DATE_RANGE } from "@/lib/dates";
import { isRejectAction, PAYMENT_ACTION_LABEL, paymentActions, type PaymentAction } from "@/lib/rules";
import type { Member } from "@/lib/roles";
import { PAYMENT_BODY, type Payment } from "@/lib/repo/payments";
import { verOf } from "@/lib/action";
import { ConfirmButton } from "./Confirm";
import { decidePayment, removePayment, savePayDue } from "@/app/(app)/payments/actions";
import { DelButton } from "./DelButton";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";
import { ActionForm } from "@/components/ActionForm";
import { FilesHold } from "./FilesHold";

const LABEL = PAYMENT_ACTION_LABEL;
/** 목록 칸 안에서 쓰는 짧은 이름: 누구 결재인지는 칸 머리(팀장·관리팀·대표)가 말해 준다 */
const SHORT = (a: PaymentAction) => (a === "delete" ? "삭제" : isRejectAction(a) ? "반려" : "승인");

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
  // 대표 반려(ceoReset)는 승인 전후 모두 같은 이름: 어느 때든 모든 단계의 승인을 푼다
  const full = (a: PaymentAction) => LABEL[a];
  const name = (a: PaymentAction) => (compact ? SHORT(a) : full(a));
  const size = compact ? "btn mini" : "btn small";
  const files = parseInt(p.body_files ?? "", 10) || 0; // 「개수:지문」
  return (
    <div className={compact ? "row-actions tight" : "row-actions"}>
      {acts.map((a) =>
        a === "delete" ? (
          <ActionForm key={a} action={removePayment}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="back" value={back} />
            {!compact && <FilesHold free />}
            <DelButton message={`페이먼트를 삭제하시겠습니까?${files ? ` 첨부한 증빙 ${files}개도 함께 제외됩니다.` : ""}`} label={!compact} what={compact ? `P.NO ${p.num} 페이먼트` : undefined} />
          </ActionForm>
        ) : isRejectAction(a) ? (
          <RejectBox key={a}>
            <summary className={`${size} danger`} title={full(a)}>{name(a)}</summary>
            <ActionForm action={decidePayment}>
              <input type="hidden" name="num" value={p.num} />
              <input type="hidden" name="action" value={a} />
              <input type="hidden" name="back" value={back} />
              <ReasonPick name="reason_pick" textName="reason" options={reasons} required label="반려 사유" textLabel="사유 직접 입력" maxLength={1000} />
              {!compact && <FilesHold free />}
              <button className="btn small danger" type="submit">{full(a)} 보내기</button>
            </ActionForm>
          </RejectBox>
        ) : (
          <ActionForm key={a} action={decidePayment} id={a === "adminApprove" ? approveFormId : undefined} className={a === "adminApprove" && dueDefault !== undefined ? "due-approve" : undefined}>
            <input type="hidden" name="num" value={p.num} />
            <input type="hidden" name="action" value={a} />
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="_seen" value={verOf(p, PAYMENT_BODY)} />
            {/* 목록에는 증빙 칸이 없어 두지 않는다 */}
            {!compact && <FilesHold />}
            {a === "adminApprove" && dueDefault !== undefined ? (
              <>
                <label>지급예정일{dueSaved ? null : <span className="due-unsaved">저장 전</span>} <DateInput name="due_date" defaultValue={dueDefault} {...DATE_RANGE} /></label>
                <button className={size} type="submit" formAction={savePayDue} data-files-free="">지급예정일 저장</button>
              </>
            ) : null}
            <ConfirmButton message={`${LABEL[a]} 하시겠습니까?`} className={`${size} ${PAY_APPROVE_TONE}`} title={LABEL[a]}>{name(a)}</ConfirmButton>
          </ActionForm>
        ),
      )}
    </div>
  );
}
