"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "@/components/ActionForm";
import { firstYear } from "@/lib/leaveRules";

/** 시작 입력 표의 「첫해 매월분」: 같은 줄의 입사일이 1년이 안 됐을 때만 입력할 수 있다. 저장이 거절돼 입사일을 되채울 때도 따라간다 */
export function FirstLeft({ no, name, hire, today }: { no: number; name: string; hire: string; today: string }) {
  const at = useRef<HTMLInputElement>(null), [on, setOn] = useState(!!hire && !!firstYear(hire, today));
  useEffect(() => {
    const form = at.current?.form, date = form?.elements.namedItem(`hire_${no}`) as HTMLInputElement | null;
    if (!form || !date) return;
    const read = () => setOn(/^\d{4}-\d{2}-\d{2}$/.test(date.value) && !!firstYear(date.value, today));
    const again = (e: Event) => { if ((e as CustomEvent).detail === form) read(); };
    read();
    date.addEventListener("input", read);
    date.addEventListener("change", read);
    window.addEventListener(REFILLED, again);
    return () => { date.removeEventListener("input", read); date.removeEventListener("change", read); window.removeEventListener(REFILLED, again); };
  }, [no, today]);
  return <input ref={at} name={`first_${no}`} aria-label={`${name} 첫해 매월분(일)`} inputMode="decimal" maxLength={7} disabled={!on} />;
}
