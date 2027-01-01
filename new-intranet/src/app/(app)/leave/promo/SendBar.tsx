"use client";
import { useRef } from "react";
import { ConfirmButton } from "@/components/Confirm";
import { usePicks } from "@/components/Picks";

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
