"use client";
import { paidOnApproveText } from "@/lib/rules";

/**
 * 페이먼트 승인 단추. 누르면 확인을 받는다. 결재를 끝내는 승인(finishes)인데 지급예정일이 이미 되었으면 지급한 것으로 본다고 함께 알린다.
 * 날짜는 누르는 순간의 것으로 본다: 같은 폼에 지급예정일 칸이 있으면 그 값(승인하면 그대로 저장된다), 없으면 저장된 날짜(due).
 */
export function ApproveButton({ off, message, finishes, due, className, title, children }: {
  /** 승인할 수 없는 건 (rules.approveBlock) */ off: boolean; message: string; finishes: boolean; due: string | null; className: string; title: string; children: React.ReactNode;
}) {
  return (
    <button type="submit" className={className} title={title} disabled={off}
      onClick={(e) => {
        // 막힌 까닭·빈 칸을 먼저 알린다(ConfirmButton 과 같게): 「하시겠습니까?」에 답한 뒤에 거절당하지 않게
        if (e.currentTarget.form && !e.currentTarget.form.reportValidity()) return e.preventDefault();
        const typed = e.currentTarget.form?.elements.namedItem("due_date");
        const day = typed instanceof HTMLInputElement ? typed.value : due;
        if (!window.confirm(message + (finishes ? paidOnApproveText(day) : ""))) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
