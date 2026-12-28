"use client";
import type { Ref } from "react";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";
import { ReasonPick } from "./ReasonPick";
import { reasonOf, reasonShown } from "@/lib/reasons";
import { samePayAsk, type PayAsk } from "@/lib/sameSaved";

/**
 * 지급요청서의 지급희망일과 그 사유.
 * 날짜를 적으면 사유를 골라야 저장된다. 날짜를 비우면 사유 칸도 사라진다.
 * lenient: 사유 없이 저장된 옛 요청서는 날짜를 그대로 두는 동안 사유를 요구하지 않는다.
 * 날짜와 사유는 한 덩어리로 합친다: 따로 합치면 한 사람의 날짜에 다른 사람이 적은 사유가 붙는다(2차 검토 3).
 */
export function PayDateReason(props: { date: string; reason: string; options: readonly string[]; lenient: boolean; oddNote?: string }) {
  const { box, val, setVal, clash, take } = useKeptValue<PayAsk>({
    key: "pay-date", now: { date: props.date, ...reasonOf(props.reason, props.options) }, same: samePayAsk,
    tell: (v) => `지급희망일·사유: ${v.date ? [showDate(v.date), reasonShown(v)].filter(Boolean).join(" · ") : "(빈칸)"}`,
  });
  const must = !(props.lenient && val.date === props.date);
  return (
    <span className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as Ref<HTMLSpanElement>}>
      <label>지급희망일
        <DateInput name="pay_date" value={val.date} {...DATE_RANGE} onChange={(e) => setVal({ ...val, date: e.target.value })} />
        {props.oddNote && <small className="muted">{props.oddNote}</small>}
      </label>
      {val.date && (
        <ReasonPick name="date_reason_pick" textName="date_reason_text" options={props.options} required={must}
          held={{ v: val, set: (r) => setVal({ ...val, ...r }) }} label="지급희망일 사유" textLabel="사유 직접 입력" maxLength={200} />
      )}
      {clash && <ClashNote label="지급희망일·사유" other={clash.date ? [showDate(clash.date), reasonShown(clash)].filter(Boolean).join(" · ") : ""} onTake={take} />}
    </span>
  );
}
