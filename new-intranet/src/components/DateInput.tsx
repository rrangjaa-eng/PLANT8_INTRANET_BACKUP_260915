"use client";
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { showDate } from "@/lib/dates";

/**
 * 날짜 입력 칸(균형-09). 브라우저 날짜 칸은 브라우저 언어에 따라 「07/09/2026」·「연도-월-일」로 보여
 * 표의 「2026.07.09」와 모양이 달랐다. 칸은 브라우저 날짜 칸 그대로 두고(달력·키보드 입력·보내는 값 2026-07-09 그대로),
 * 칸 위에 앱 표기 「2026.07.09」를 겹쳐 보인다. 칸을 눌러 고치는 동안만 브라우저 표기가 보인다.
 * 값은 브라우저 이벤트로 따라간다: 임시 저장 되채우기(FormKeeper)처럼 코드가 값을 넣고 input 이벤트를 보내도 맞게.
 * 모든 날짜 칸은 이 부품으로 그린다(tests/balance-ui.test.ts 가 type="date" 직접 쓰기를 막는다).
 */
export function DateInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(String(props.value ?? props.defaultValue ?? ""));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setV(el.value);
    // 양식 초기화(reset) 이벤트는 값이 돌아가기 전에 온다: 돌아갈 값(defaultValue)을 바로 보여 준다(시간 짐작 없이)
    const reset = () => setV(el.defaultValue);
    sync();
    el.addEventListener("input", sync);
    el.addEventListener("change", sync);
    el.form?.addEventListener("reset", reset);
    return () => { el.removeEventListener("input", sync); el.removeEventListener("change", sync); el.form?.removeEventListener("reset", reset); };
  }, []);
  const shown = props.value !== undefined ? String(props.value) : v;
  return (
    <span className={className ? `date-in ${className}` : "date-in"}>
      <input ref={ref} type="date" {...props} />
      <span className={shown ? "date-show" : "date-show empty"} aria-hidden="true">{shown ? showDate(shown) : "연도.월.일"}</span>
    </span>
  );
}
