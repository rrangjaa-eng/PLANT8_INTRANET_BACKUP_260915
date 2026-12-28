import { DateInput } from "@/components/DateInput";
import { DATE_RANGE } from "@/lib/dates";

/**
 * 지급예정일 칸. 고칠 수 있는 화면(페이먼트 목록·결재 대기·지급요청서)은 모두 이 부품으로 그린다(tests/pay-due.test.ts 가 본다).
 * 날짜와 함께 「화면을 그릴 때 저장돼 있던 날짜」·「미리 넣어 준 날짜」를 보내, 저장·승인이 다른 사람이 그사이 바꾼 날짜를 덮지 않게 한다(lib/payDue.decideDue).
 * saved: 저장된 날짜(없으면 빈 값), shown: 칸에 넣을 날짜. key 가 저장된 날짜를 따라가 다른 사람이 바꾸면 칸도 새 날짜로 바뀐다.
 */
export function PayDueField({ saved, shown, form, label }: { saved: string; shown: string; form?: string; label?: string }) {
  return (
    <>
      <input type="hidden" name="_due_seen" value={saved} form={form} />
      <input type="hidden" name="_due_shown" value={shown} form={form} />
      <DateInput key={`${saved}|${shown}`} name="due_date" form={form} defaultValue={shown} {...DATE_RANGE} aria-label={label} />
    </>
  );
}
