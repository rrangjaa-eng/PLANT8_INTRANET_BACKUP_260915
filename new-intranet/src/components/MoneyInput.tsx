"use client";
import { useState } from "react";

const fmt = (raw: string, neg: boolean) => {
  const minus = neg && raw.trim().startsWith("-");
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return minus ? "-" : "";
  return (minus ? "-" : "") + Number(digits.slice(0, 15)).toLocaleString("ko-KR");
};

/**
 * 금액 칸: 세 자리마다 쉼표를 넣는다. 소수점·글자가 섞이면 적은 그대로 두고 저장을 막아 알려 준다.
 * (글자를 조용히 지우면 "1000000.50"이 100,000,050이 되어 100배로 저장된다)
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
  const [v, setV] = useState(() => fmt(String(props.defaultValue ?? "").split(".")[0], neg));
  const valid = (neg ? /^-?[0-9,]*$/ : /^[0-9,]*$/).test(v.trim());
  const hint = neg ? "숫자만 적어 주세요. 소수점은 쓸 수 없습니다. (취소·환불은 앞에 - 를 붙입니다)" : "숫자만 적어 주세요. 소수점이나 글자는 쓸 수 없습니다.";
  return (
    <input
      className={valid ? "num" : "num bad"}
      name={props.name}
      form={props.form}
      value={v}
      inputMode={neg ? "text" : "numeric"}
      required={props.required}
      size={props.size}
      maxLength={20}
      placeholder={props.placeholder}
      aria-label={props["aria-label"]}
      pattern={neg ? "\\s*-?[0-9,]*\\s*" : "\\s*[0-9,]*\\s*"}
      title={hint}
      aria-invalid={!valid}
      onChange={(e) => {
        const raw = e.target.value;
        // 숫자·쉼표(·허용 시 맨 앞 -)만 있으면 쉼표를 다시 넣고, 다른 글자가 섞이면 적은 그대로 둔다(저장은 막힌다)
        setV((neg ? /^-?[0-9,]*$/ : /^[0-9,]*$/).test(raw.trim()) ? fmt(raw, neg) : raw);
      }}
    />
  );
}
