"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "@/components/ActionForm";
import { DateInput } from "@/components/DateInput";
import { useKeepGroup } from "@/components/keepGroup";
import { daysText } from "@/lib/leaveRules";
import { pickDays, spansFrom, type PickRule, type Span } from "@/lib/leavePromo";

const MAX = 12;
/** 사용할 날짜 줄(시작일·종료일)과 정한 일수. 사용계획서와 2차의 「날짜 선택」이 함께 쓴다. 셈은 저장과 같은 규칙(leavePromo.pickDays) 하나다 */
export function PlanRows({ rule, spans }: { rule: PickRule; spans: Span[] }) {
  const first = Math.max(2, spans.length), [n, setN] = useState(first), [text, setText] = useState(""), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current, form = el?.closest("form");
    if (!el || !form) return;
    const read = () => {
      const all = (k: string) => [...el.querySelectorAll<HTMLInputElement>(`input[name="${k}"]`)].map((x) => x.value);
      let r: ReturnType<typeof pickDays>;
      try { r = pickDays(spansFrom(all("from"), all("to")), { ...rule, all: false }); } catch { r = ""; }
      const empty = ![...all("from"), ...all("to")].some(Boolean);
      setText(empty ? `${daysText(0)} / ${daysText(rule.limit)}` : typeof r === "string" ? r : `${daysText(r.reduce((s, d) => s + d.q, 0))} / ${daysText(rule.limit)}`);
    };
    const again = (e: Event) => { if ((e as CustomEvent).detail === form) read(); };
    read();
    form.addEventListener("input", read);
    window.addEventListener(REFILLED, again);
    return () => { form.removeEventListener("input", read); window.removeEventListener(REFILLED, again); };
  }, [rule, n]);
  // 저장이 거절돼 돌아오면 줄 수부터 되돌린다: 줄이 처음 수만큼만 서면 그 뒤 줄에 적은 날짜가 들어갈 칸이 없다. 값은 칸이 생긴 뒤 FormKeeper 가 채운다(QuoteRows 와 같다)
  useKeepGroup({
    key: "plan-rows",
    form: () => box.current?.closest("form") ?? null,
    get: () => (n > first ? { orig: first, mine: n } : null),
    put: (_orig, mine) => { setN((x) => Math.min(MAX, Math.max(x, Number(mine) || 0))); return false; },
    tell: () => "",
  });
  return (
    <div ref={box}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={i ? "inline mt12" : "inline"}>
          <DateInput name="from" aria-label={`${i + 1}번째 시작일`} min={rule.min} max={rule.max} defaultValue={spans[i]?.from ?? ""} />
          <span>~</span>
          <DateInput name="to" aria-label={`${i + 1}번째 종료일`} min={rule.min} max={rule.max} defaultValue={spans[i]?.to ?? ""} />
        </div>
      ))}
      <div className="inline mt12">{n < MAX && <button type="button" className="btn small" onClick={() => setN(n + 1)}>날짜 추가</button>}<b role="status">{text}</b></div>
    </div>
  );
}
