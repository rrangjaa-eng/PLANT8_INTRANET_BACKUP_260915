"use client";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE } from "@/lib/dates";
import { useState } from "react";
import { ReasonPick } from "./ReasonPick";

/**
 * 지급요청서의 지급희망일과 그 사유.
 * 날짜를 적으면 사유를 골라야 저장된다. 날짜를 비우면 사유 칸도 사라진다.
 * lenient: 사유 없이 저장된 옛 요청서는 날짜를 그대로 두는 동안 사유를 요구하지 않는다.
 */
export function PayDateReason(props: { date: string; reason: string; options: readonly string[]; lenient: boolean; oddNote?: string }) {
  const [date, setDate] = useState(props.date);
  const must = !(props.lenient && date === props.date);
  return (
    <>
      <label>지급희망일
        <DateInput name="pay_date" value={date} {...DATE_RANGE} onChange={(e) => setDate(e.target.value)} />
        {props.oddNote && <small className="muted">{props.oddNote}</small>}
      </label>
      {date && (
        <ReasonPick name="date_reason_pick" textName="date_reason_text" options={props.options} value={props.reason} required={must}
          label="지급희망일 사유" textLabel="사유 직접 입력" maxLength={200} />
      )}
    </>
  );
}
