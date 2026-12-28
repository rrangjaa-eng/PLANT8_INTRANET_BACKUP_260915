"use client";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";

/**
 * 지급예정일 칸. 고칠 수 있는 화면(페이먼트 목록·결재 대기·지급요청서)은 모두 이 부품으로 그린다(tests/pay-due.test.ts 가 본다).
 * 날짜와 함께 「화면을 그릴 때 저장돼 있던 날짜」·「미리 넣어 준 날짜」를 보내, 저장·승인이 다른 사람이 그사이 바꾼 날짜를 덮지 않게 한다(lib/payDue.decideDue).
 * saved: 저장된 날짜(없으면 빈 값), shown: 칸에 넣을 날짜(저장된 날짜가 없으면 지급희망일). 다른 사람이 바꿨는지는 saved 로 본다: 지운 것도 바꾼 것이다.
 * 다른 사람이 날짜를 바꿔 새 값이 오면: 내가 손대지 않았으면 새 날짜로 바뀌고, 고치던 중이면 내 날짜를 두고 다른 사람 날짜를 아래에 보인다.
 * 예전엔 새 값이 오면 칸을 새로 그려, 같은 화면에서 다른 건을 저장하는 사이 적던 날짜가 말없이 사라졌다.
 */
export function PayDueField({ saved, shown, form, label }: { saved: string; shown: string; form?: string; label?: string }) {
  const { box, val, setVal, clash, take } = useKeptValue<string>({ key: "due", now: saved, same: Object.is, start: shown, tell: (v) => `${label ?? "지급예정일"}: ${showDate(v) || "(빈칸)"}` });
  return (
    <span className="keep-own" data-keep-own="">
      <input type="hidden" name="_due_seen" value={saved} form={form} ref={box as React.Ref<HTMLInputElement>} />
      <input type="hidden" name="_due_shown" value={shown} form={form} />
      <DateInput name="due_date" form={form} value={val} onChange={(e) => setVal(e.target.value)} {...DATE_RANGE} aria-label={label} data-clash={clash !== null ? "1" : undefined} />
      {clash !== null && <ClashNote label={label ?? "지급예정일"} other={showDate(clash)} onTake={take} />}
    </span>
  );
}
