"use client";
import { FieldName } from "@/components/FieldName";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DateInput } from "@/components/DateInput";
import { BLIND, daysText, isLeaveKind, kindLabel, LEAVE_KINDS, leaveInput, leaveSpan, planKey, planOf, QUARTER_TIMES, usedDays, type LeaveFacts, type LeaveKind, type LeavePart, type LeavePlan } from "@/lib/leaveRules";
import { periodText, skippedText, spanText } from "@/lib/leaveText";

const KINDS = Object.keys(LEAVE_KINDS) as LeaveKind[];
type Typed = { kind: LeaveKind; start: string; end: string; time: string };
/** 창을 열 때 미리 채울 것 */
export type LeaveFirst = Pick<Typed, "kind" | "start" | "end"> & { time?: string; reason?: string };
const EMPTY: Typed = { kind: "연차", start: "", end: "", time: QUARTER_TIMES[QUARTER_TIMES.length - 1] };

/**
 * 연차·휴가 신청 창의 칸과 미리 계산. 칸은 브라우저가 쥐고(입력 보관이 칸마다 되채운다), 여기서는 읽기만 해 서버와 같은 계산(planOf)을 보인다.
 * first: 「이 날짜로 신청」(1-1 점검 33번)과 「다시 신청」으로 연 창에 미리 채울 것.
 * _plan: 화면에서 확인한 나뉨. 그사이 남은 연차가 바뀌었으면 서버가 저장하지 않는다. 신청할 수 없는 동안은 「신청」이 눌리지 않는다.
 */
export function LeaveForm({ facts, today, back, first }: { facts: LeaveFacts; today: string; back: string; first?: LeaveFirst }) {
  const box = useRef<HTMLDivElement>(null);
  const [v, setV] = useState<Typed>({ kind: first?.kind ?? EMPTY.kind, start: first?.start ?? "", end: first?.end ?? "", time: first?.time ?? EMPTY.time });
  useEffect(() => {
    const el = box.current!;
    const read = () => {
      const f = el.closest("form")!, get = (k: string) => (f.elements.namedItem(k) as HTMLInputElement).value, kind = get("kind");
      const now: Typed = { kind: isLeaveKind(kind) ? kind : EMPTY.kind, start: get("start_date"), end: get("end_date"), time: get("start_time") };
      setV((o) => (JSON.stringify(o) === JSON.stringify(now) ? o : now));
    };
    read();
    el.addEventListener("input", read);
    el.addEventListener("change", read);
    return () => {
      el.removeEventListener("input", read);
      el.removeEventListener("change", read);
    };
  }, []);
  const { min, max } = leaveSpan(today), oneDay = LEAVE_KINDS[v.kind].oneDay, quarter = v.kind === "반반차";
  const input = v.start ? leaveInput(v.kind, v.start, v.end, v.time) : null;
  const plan = input && planOf(facts, input, today);
  const ok = plan && typeof plan !== "string" ? plan : null;
  return (
    <>
      <div className="ask-fields" ref={box}>
        <label><FieldName req>{oneDay ? "날짜" : "시작일"}</FieldName><DateInput name="start_date" data-together="days" required min={min} max={max} defaultValue={first?.start} /></label>
        <div hidden={oneDay}><label><FieldName opt>종료일</FieldName><DateInput name="end_date" data-together="days" min={min} max={max} defaultValue={first?.end} /></label></div>
        <label>구분<select name="kind" defaultValue={first?.kind ?? EMPTY.kind}>{KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></label>
        <div hidden={!quarter}><label>시작 시각<select name="start_time" defaultValue={first?.time ?? EMPTY.time}>{QUARTER_TIMES.map((t) => <option key={t}>{t}</option>)}</select></label></div>
        <label className="w"><FieldName opt>사유</FieldName><input name="reason" maxLength={300} defaultValue={first?.reason} /></label>
      </div>
      <input type="hidden" name="_plan" value={ok ? planKey(ok) : ""} />
      {input && (
        <div className="mt12" role="status">
          {ok ? <PlanRows p={ok} kind={v.kind} span={quarter && input.start_time ? spanText(input.start_time) : skippedText(input.start_date, input.end_date, new Set(facts.off))} /> : <p className="error">{plan as string}</p>}
        </div>
      )}
      <div className="actions">
        <Link className="btn" data-close href={back} scroll={false}>취소</Link>
        <button className="btn primary" disabled={!ok}>신청</button>
      </div>
    </>
  );
}

export function PlanRows({ p, kind, span }: { p: LeavePlan; kind: LeaveKind; span: string }) {
  const name = (x: LeavePart) => (kind === "병가" ? kindLabel(x.kind) : usedDays(x.kind, x.q).rest === null ? "사용 연차" : "사용 휴가");
  return (
    <>
      <div className="stats">
        {p.parts.map((x) => <span key={x.kind} className="stat"><span>{name(x)}{p.parts.length > 1 && ` ${periodText(x.start_date, x.end_date)}`}</span><b>{daysText(usedDays(x.kind, x.q).leave ?? x.q)}</b></span>)}
        {p.left !== null && <span className="stat"><span>신청 뒤 남은 연차</span><b>{daysText(p.left)}</b></span>}
        {p.next !== null && <span className="stat"><span>신청 뒤 내년 남은 연차</span><b>{daysText(p.next)}</b></span>}
      </div>
      {p.blind && <p className="muted">{BLIND}</p>}
      {(span || p.late) && <p className="muted">{[span, p.late && "사후 신청"].filter(Boolean).join(" · ")}</p>}
    </>
  );
}
