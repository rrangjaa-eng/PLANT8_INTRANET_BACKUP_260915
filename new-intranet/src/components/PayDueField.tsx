import type { ComponentProps } from "react";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE } from "@/lib/dates";

/**
 * 지급예정일 칸. 고칠 수 있는 화면(페이먼트 목록·결재 대기·지급요청서)은 모두 이 부품으로 그린다(tests/pay-due.test.ts 가 본다).
 * 날짜와 함께 「칸이 마지막으로 받아들인 저장된 날짜」(DateInput seen)·「미리 넣어 준 날짜」를 보내, 저장·승인이 다른 사람이 그사이 바꾼 날짜를 덮지 않게 한다(lib/payDue.decideDue).
 * saved: 저장된 날짜(없으면 빈 값), shown: 칸에 넣을 날짜, bulk: 여러 건을 골라 저장하는 폼에도 본 날짜를 보낼 때(DateInput).
 * 다른 사람이 바꾸면 칸도 새 날짜로 바뀐다. 적던 중이면 적던 날짜를 두고, 저장할 때 서버가 두 날짜를 알린다.
 */
export function PayDueField({ saved, shown, form, label, bulk }: { saved: string; shown: string; form?: string; label?: string; bulk?: ComponentProps<typeof DateInput>["bulk"] }) {
  return (
    <>
      <input type="hidden" name="_due_shown" value={shown} form={form} />
      <DateInput name="due_date" form={form} defaultValue={shown} seen={{ name: "_due_seen", value: saved }} bulk={bulk} {...DATE_RANGE} aria-label={label} />
    </>
  );
}

/** 고른 여러 건에 넣을 날짜 칸. 건마다 본 날짜는 각 줄의 PayDueField(bulk)가 보낸다 */
export const PayDueManyField = () => <DateInput name="due_date" required {...DATE_RANGE} />;
