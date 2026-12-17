"use client";
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { amountInput, editAmount, isAmountText, tidyAmount } from "@/lib/money";

type Rest = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "pattern" | "inputMode" | "type">;

/**
 * 화면의 금액 칸은 모두 이것 하나다 (분야 A-01). 예전엔 칸마다 쉼표 넣는 코드가 따로 있어(4벌) 커서가 맨 끝으로 튀었다.
 *   - 적는 대로 세 자리마다 쉼표, 커서는 적던 자리에 남는다(lib/money editAmount)
 *   - 금액으로 읽을 수 없는 글자는 적은 그대로 두고 빨간 테두리(저장은 막힌다)
 *   - neg: 마이너스를 받는 칸(할인·환불)
 * 값을 부모가 쥐면 value·onValue, 칸이 쥐면 MoneyInput(defaultValue).
 * tests/amount-input.test.ts 가 다른 화면 코드가 금액 칸을 따로 만들지 않는지 본다.
 */
export function AmountInput({ value, onValue, neg = false, className = "num", ...rest }: Rest & { value: string; onValue: (v: string) => void; neg?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && caret.current !== null && document.activeElement === el) el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);
  const bad = !isAmountText(value, neg);
  return (
    <input
      ref={ref}
      {...amountInput(neg)}
      {...rest}
      className={bad ? `${className} bad` : className}
      aria-invalid={bad || undefined}
      value={value}
      onChange={(e) => {
        const forward = (e.nativeEvent as InputEvent).inputType === "deleteContentForward";
        const r = editAmount(value, e.target.value, e.target.selectionStart ?? e.target.value.length, neg, forward);
        caret.current = r.caret;
        onValue(r.value);
      }}
    />
  );
}

/** 값을 칸이 쥐는 금액 칸(서버 화면의 양식에 그냥 놓는 칸). 처음 값의 소수점 뒤는 버린다 */
export function MoneyInput({ defaultValue, allowNegative, ...rest }: Rest & { name: string; defaultValue?: string | number | null; allowNegative?: boolean }) {
  const neg = !!allowNegative;
  const [v, setV] = useState(() => tidyAmount(String(defaultValue ?? "").split(".")[0], neg));
  return <AmountInput maxLength={20} {...rest} neg={neg} value={v} onValue={setV} />;
}
