"use client";
import { useState } from "react";
import { amountInput, isAmountText, tidyAmount } from "@/lib/money";

/**
 * 금액 칸: 세 자리마다 쉼표를 넣는다. 소수점·글자가 섞이면 적은 그대로 두고 저장을 막아 알려 준다.
 * 읽는 규칙은 lib/money 한 곳에 있다.
 */
export function MoneyInput(props: {
  name: string;
  defaultValue?: string | number | null;
  allowNegative?: boolean;
  required?: boolean;
  size?: number;
  form?: string;
  placeholder?: string;
  "aria-label"?: string;
}) {
  const neg = !!props.allowNegative;
  const [v, setV] = useState(() => tidyAmount(String(props.defaultValue ?? "").split(".")[0], neg));
  const valid = isAmountText(v, neg);
  return (
    <input
      className={valid ? "num" : "num bad"}
      name={props.name}
      form={props.form}
      value={v}
      required={props.required}
      size={props.size}
      maxLength={20}
      placeholder={props.placeholder}
      aria-label={props["aria-label"]}
      {...amountInput(neg)}
      aria-invalid={!valid}
      onChange={(e) => setV(tidyAmount(e.target.value, neg))}
    />
  );
}
