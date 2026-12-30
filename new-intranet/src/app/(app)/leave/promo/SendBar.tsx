"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { REFILLED } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";

/** 같은 폼에서 보낼 수 있는 직원과 고른 직원. 첫 화면은 보낼 수 있는 직원을 모두 고른 채다(first) */
function usePicks(first: number, at: RefObject<Element | null>) {
  const [n, setN] = useState({ on: first, all: first });
  useEffect(() => {
    const form = at.current?.closest("form");
    if (!form) return;
    const read = () => { const l = boxes(form); setN({ on: l.filter((x) => x.checked).length, all: l.length }); };
    // 저장이 거절돼 고른 것을 되채울 때는 change 가 오지 않는다(FormKeeper)
    const again = (e: Event) => { if ((e as CustomEvent).detail === form) read(); };
    read();
    form.addEventListener("change", read);
    window.addEventListener(REFILLED, again);
    return () => { form.removeEventListener("change", read); window.removeEventListener(REFILLED, again); };
  }, [first, at]);
  return n;
}
const boxes = (form: Element) => [...form.querySelectorAll<HTMLInputElement>('input[name="pick"]:not(:disabled)')];

/** 「1차 발송 3명」. 고른 직원이 없으면 눌리지 않는다. n: 화면이 처음 고른 수 */
export function SendButton({ step, n: first }: { step: number; n: number }) {
  const at = useRef<HTMLSpanElement>(null), { on: n } = usePicks(first, at);
  return (
    <span ref={at}>
      {n ? <ConfirmButton className="btn primary" message={`${n}명에게 ${step}차를 보냅니다. 보낸 뒤에는 되돌릴 수 없습니다.`}>{step}차 발송 {n}명</ConfirmButton>
        : <button type="button" className="btn" disabled>{step}차 발송</button>}
    </span>
  );
}
/** 표 머리의 모두 선택. 일부만 골랐으면 「-」로 보인다. n: 화면이 처음 고른 수 */
export function PickAll({ n: first }: { n: number }) {
  const at = useRef<HTMLInputElement>(null), { on, all } = usePicks(first, at);
  useEffect(() => { if (at.current) at.current.indeterminate = on > 0 && on < all; }, [on, all]);
  return <label className="pick-all"><input ref={at} type="checkbox" aria-label="모두 선택" checked={all > 0 && on === all} disabled={!all} onChange={(e) => {
    const list = boxes(e.currentTarget.closest("form")!), to = e.currentTarget.checked;
    for (const x of list) x.checked = to;
    list[0]?.dispatchEvent(new Event("change", { bubbles: true }));
  }} /><span className="m-only">모두 선택</span></label>;
}
