"use client";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AskDialog } from "@/components/AskDialog";
import { sureSubmit } from "@/components/Confirm";
import { DateInput } from "@/components/DateInput";
import { sayAgain } from "@/components/formDom";
import { submitForm } from "@/lib/browser";
import { DATE_RANGE } from "@/lib/dates";
import { askNoDue, NO_DUE_BUTTONS, ODD_OK, oddMark } from "@/lib/oddValues";
import { paidOnApproveText, type PaymentAction } from "@/lib/rules";

/**
 * 페이먼트 승인 단추. 누르면 확인을 받는다. 결재를 끝내는 승인(finishes)인데 지급예정일이 이미 되었으면 지급한 것으로 본다고 함께 알린다.
 * 날짜는 누르는 순간의 것으로 본다: 같은 폼에 지급예정일 칸이 있으면 그 값(승인하면 그대로 저장된다), 없으면 저장된 날짜(due).
 * 관리팀 승인인데 그 칸이 비었으면 날짜를 고르는 창을 연다(사용자 결정 2027-01-01): 막지 않고 「나중에 정하기」로도 승인한다. 서버도 같은 것을 본다(oddValues.askOdd).
 */
export function ApproveButton({ act, off, message, finishes, due, wish = "", className, title, children }: {
  act?: PaymentAction; /** 승인할 수 없는 건 (rules.approveBlock) */ off: boolean; message: string; finishes: boolean; due: string | null; /** 창의 날짜 칸에 미리 넣을 날짜(rules.duePrefill) */ wish?: string; className: string; title: string; children: React.ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null), sure = useRef(false); // sure: 창에서 정하고 보내는 중(옛 브라우저는 단추를 다시 눌러 보낸다, lib/browser.submitForm)
  const [pick, setPick] = useState<string | null>(null);
  const field = (name: string) => btn.current?.form?.elements.namedItem(name);
  const asks = act ? askNoDue(act, "") : [];
  /** date: 저장할 날짜. 빈 값이면 비운 채 승인하고, 물은 글에 답했다는 표시를 함께 보낸다 */
  const send = (date: string) => {
    const b = btn.current, day = field("due_date"), ok = field(ODD_OK);
    flushSync(() => setPick(null));
    if (!b?.form) return;
    if (date && day instanceof HTMLInputElement) flushSync(() => sayAgain([day, date]));
    if (ok instanceof HTMLInputElement) ok.value = date ? "" : oddMark(asks);
    sure.current = true;
    submitForm(b.form, b);
    sure.current = false;
  };
  return (
    <>
      <button ref={btn} type="submit" className={className} title={title} disabled={off}
        onClick={(e) => {
          if (sure.current) return;
          // 막힌 까닭·빈 칸을 먼저 알린다(ConfirmButton 과 같게): 「하시겠습니까?」에 답한 뒤에 거절당하지 않게
          if (e.currentTarget.form && !e.currentTarget.form.reportValidity()) return e.preventDefault();
          const typed = field("due_date");
          const day = typed instanceof HTMLInputElement ? typed.value : due;
          if (typed && !day && asks.length) {
            e.preventDefault();
            return setPick(wish);
          }
          e.preventDefault();
          const b = e.currentTarget;
          void sureSubmit(b, { title, text: message + (finishes ? paidOnApproveText(day) : "") }, () => { sure.current = true; submitForm(b.form!, b); sure.current = false; });
        }}
      >
        {children}
      </button>
      {pick !== null && (
        <AskDialog title={title} busy={false} onClose={() => setPick(null)}
          actions={<>
            <button type="button" className="btn" onClick={() => send("")}>{NO_DUE_BUTTONS.later}</button>
            <button type="button" className="btn primary" disabled={!pick} onClick={() => send(pick)}>{NO_DUE_BUTTONS.save}</button>
          </>}>
          <p>{message}</p>
          <p>{asks.join("\n")}</p>
          <div className="ask-fields">
            <label>지급예정일<DateInput value={pick} onChange={(e) => setPick(e.target.value)} autoFocus {...DATE_RANGE} /></label>
          </div>
          {finishes && paidOnApproveText(pick) && <p className="error">{paidOnApproveText(pick).trim()}</p>}
        </AskDialog>
      )}
    </>
  );
}
