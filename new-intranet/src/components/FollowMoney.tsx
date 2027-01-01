"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "./ActionForm";
import { AmountInput } from "./AmountInput";
import { FieldName } from "./FieldName";
import { tidyAmount } from "@/lib/money";

/** 따라갈 칸의 지금 금액. 그 칸이 쉼표를 다시 넣기 전의 글자로 올 수 있다 */
const amountOf = (form: HTMLFormElement | null | undefined, name: string) => tidyAmount((form?.elements.namedItem(name) as HTMLInputElement | null | undefined)?.value ?? "");

/**
 * 같은 양식의 다른 금액 칸(of)과 대개 같은 금액 칸. 사람이 고치기 전에는 그 칸을 그대로 따라간다.
 * 고친 금액은 두고(지운 것도), 다시 같은 금액이 되면 따라간다: 저장이 거절돼 두 칸이 되채워진 뒤에도 이어서 따라간다.
 */
export function FollowMoney({ name, label, of, start }: { name: string; label: string; of: string; start: number | "" }) {
  const spot = useRef<HTMLSpanElement>(null);
  const [from, setFrom] = useState(() => tidyAmount(String(start)));
  const [own, setOwn] = useState<string | null>(null);
  useEffect(() => {
    const form = spot.current?.closest("form");
    if (!form) return;
    const again = () => setFrom(amountOf(form, of));
    // 이 칸 자신의 입력에는 다시 그리지 않는다(이 이벤트는 onChange 보다 먼저 온다)
    const typed = (e: Event) => { if ((e.target as HTMLInputElement | null)?.name === of) again(); };
    again();
    form.addEventListener("input", typed);
    window.addEventListener(REFILLED, again);
    return () => { form.removeEventListener("input", typed); window.removeEventListener(REFILLED, again); };
  }, [of]);
  return (
    <label><FieldName req>{label}</FieldName>
      <span ref={spot} hidden />
      <AmountInput name={name} required value={own ?? from} onValue={(v) => setOwn(v === amountOf(spot.current?.closest("form"), of) ? null : v)} />
    </label>
  );
}
