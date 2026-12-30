"use client";
import { useEffect, useRef, useState } from "react";
import { ConfirmButton } from "@/components/Confirm";

const picks = (el: Element | null) => [...(el?.closest("form")?.querySelectorAll<HTMLInputElement>('input[name="pick"]:not(:disabled)') ?? [])];
/** 「1차 발송 3명」. 고른 직원이 없으면 눌리지 않는다. n: 화면이 처음 고른 수 */
export function SendButton({ step, n: first }: { step: number; n: number }) {
  const [n, setN] = useState(first), at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = at.current, form = el?.closest("form"), read = () => setN(picks(el).filter((x) => x.checked).length);
    read();
    form?.addEventListener("change", read);
    return () => form?.removeEventListener("change", read);
  }, [first]);
  return (
    <span ref={at}>
      {n ? <ConfirmButton className="btn primary" message={`${n}명에게 ${step}차를 보냅니다. 보낸 뒤에는 되돌릴 수 없습니다.`}>{step}차 발송 {n}명</ConfirmButton>
        : <button type="button" className="btn" disabled>{step}차 발송</button>}
    </span>
  );
}
/** 표 머리의 모두 선택 */
export function PickAll({ off }: { off: boolean }) {
  return <input type="checkbox" aria-label="모두 선택" defaultChecked={!off} disabled={off} onChange={(e) => {
    const on = e.currentTarget.checked, list = picks(e.currentTarget);
    for (const x of list) x.checked = on;
    list[0]?.dispatchEvent(new Event("change", { bubbles: true }));
  }} />;
}
