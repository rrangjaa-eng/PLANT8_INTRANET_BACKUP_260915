"use client";
import { useState } from "react";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { splitDueSeen } from "@/lib/round";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";

/**
 * 지급예정일 칸. 고칠 수 있는 화면(페이먼트 목록·결재 대기·지급요청서)은 모두 이 부품으로 그린다(tests/pay-due.test.ts 가 본다).
 * 날짜와 함께 「화면이 본 승인요청 차례와 저장된 날짜」(seen)·「미리 넣어 준 날짜」를 보내, 저장·승인이 다른 사람이 그사이 바꾼 날짜를 덮거나 다시 올라온 요청에 옛 날짜를 넣지 않게 한다(lib/payDue.decideDue).
 * saved: 저장된 날짜(없으면 빈 값). wish: 칸에 미리 넣을 날짜(rules.duePrefill). 다른 사람이 바꿨는지는 saved 로 본다: 지운 것도 바꾼 것이다.
 * 다른 사람이 날짜를 바꿔 새 값이 오면: 내가 손대지 않았으면 새 날짜로 바뀌고, 고치던 중이면 내 날짜를 두고 다른 사람 날짜를 아래에 보인다.
 * 예전엔 새 값이 오면 칸을 새로 그려, 같은 화면에서 다른 건을 저장하는 사이 적던 날짜가 말없이 사라졌다.
 * 적던 날짜는 그때 본 승인요청(차례)에 딸린 것이다(of): 요청이 거둬졌다가 다시 올라왔으면 새 요청에 붙이지 않고 글로 남긴다.
 *
 * approve: 관리팀 승인과 함께 보내는 칸인가. 그때는 희망일이 들어 있던 칸을 비운 것도 내가 정한 것이다(비운 채 승인).
 * 날짜만 저장하는 칸이면 저장된 값과 같은 칸에는 저장할 것이 없다. 다른 사람이 지운 것을 「그 값으로」 받아들인 것도 같다(at).
 * 예전엔 넣어 준 희망일과만 견줘, 비우고 승인했거나 남이 지운 것을 받아들인 칸을 계속 저장 안 한 것으로 들고 있었다(5차 검토 23).
 * 「저장 전」도 여기서 붙인다: 칸의 날짜가 저장된 날짜와 다르면(미리 넣은 희망일·고친 날짜·비운 칸) 늘 보인다(5차 검토 74).
 *
 * bulk: 여러 건을 골라 한 날짜로 저장하는 폼(form). 거기에도 이 건의 본 값(seen)을 name 으로 보낸다. 고르기 칸(pick)이 체크된 채 저장되면 적던 날짜 대신 저장된 날짜를 보인다.
 */
export function PayDueField({ seen, saved, wish, form, label, approve = false, bulk }: {
  /** 화면이 본 값: 승인요청 차례와 저장된 날짜(round.dueSeenOf) */ seen: string; saved: string; wish: string; form?: string; label?: string; approve?: boolean;
  bulk?: { pick: string; name: string; form: string };
}) {
  // 저장된 그대로 두기로 정한 때의 본 값. 저장된 값이나 승인요청 차례가 바뀌면 뜻이 없다
  const [at, setAt] = useState<string | null>(null);
  const shown = at === seen ? saved : saved || wish;
  const picked = () => {
    const el = bulk ? document.getElementById(bulk.pick) : null;
    return el instanceof HTMLInputElement && el.checked ? el.form : null;
  };
  const { box, val, setVal, clash, take } = useKeptValue<string>({ key: "due", now: saved, of: splitDueSeen(seen).round, same: Object.is, start: shown, also: picked, tell: (v) => `${label ?? "지급예정일"}: ${showDate(v) || "(빈칸)"}` });
  if (!approve && clash === null && val === saved && at !== seen) setAt(seen);
  return (
    <span className="keep-own" data-keep-own="">
      <input type="hidden" name="_due_seen" value={seen} form={form} ref={box as React.Ref<HTMLInputElement>} />
      <input type="hidden" name="_due_shown" value={shown} form={form} />
      {bulk && <input type="hidden" name={bulk.name} value={seen} form={bulk.form} />}
      {val !== saved && <span className="due-unsaved">저장 전</span>}
      <DateInput name="due_date" form={form} value={val} onChange={(e) => setVal(e.target.value)} {...DATE_RANGE} aria-label={label} data-clash={clash !== null ? "1" : undefined} />
      {clash !== null && <ClashNote label={label ?? "지급예정일"} other={showDate(clash)} onTake={() => { setAt(seen); take(); }} />}
    </span>
  );
}

/** 고른 여러 건에 넣을 날짜 칸. 건마다 본 날짜는 각 줄의 PayDueField(bulk)가 보낸다 */
export const PayDueManyField = () => <DateInput name="due_date" required {...DATE_RANGE} />;
