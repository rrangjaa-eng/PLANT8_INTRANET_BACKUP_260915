"use client";
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { showDate } from "@/lib/dates";

/**
 * 날짜 입력 칸(균형-09). 브라우저 날짜 칸은 브라우저 언어에 따라 「07/09/2026」·「연도-월-일」로 보여
 * 표의 「2026.07.09」와 모양이 달랐다. 칸은 브라우저 날짜 칸 그대로 두고(달력·키보드 입력·보내는 값 2026-07-09 그대로),
 * 칸 위에 앱 표기 「2026.07.09」를 겹쳐 보인다. 칸을 눌러 고치는 동안만 브라우저 표기가 보인다.
 * 값은 브라우저 이벤트로 따라간다: 임시 저장 되채우기(FormKeeper)처럼 코드가 값을 넣고 input 이벤트를 보내도 맞게.
 * 화면이 새 값(defaultValue)을 보내면(저장 뒤·검색 초기화) 칸도 따라간다. 단, 적고 저장하지 않은 칸은 그대로 둔다.
 * 모든 날짜 칸은 이 부품으로 그린다(tests/balance-ui.test.ts 가 type="date" 직접 쓰기를 막는다).
 */
export function DateInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const ref = useRef<HTMLInputElement>(null);
  const def = String(props.defaultValue ?? "");
  const [v, setV] = useState(String(props.value ?? def));
  /** 칸이 마지막으로 받아들인 값: 칸의 값이 이것과 다르면 적던 중이다 */
  const taken = useRef(def);
  const controlled = props.value !== undefined;
  useEffect(() => {
    const el = ref.current;
    if (!el || controlled) return;
    if (el.value === taken.current || el.value === def) {
      if (el.value !== def) el.value = def;
      taken.current = def;
    }
    setV(el.value);
  }, [def, controlled]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setV(el.value);
    // 양식 초기화(reset) 이벤트는 값이 돌아가기 전에 온다: 돌아갈 값(defaultValue)을 바로 보여 준다(시간 짐작 없이)
    const reset = (e: Event) => {
      if (e.target !== el.form) return;
      setV(el.defaultValue);
      taken.current = el.defaultValue;
    };
    sync();
    el.addEventListener("input", sync);
    el.addEventListener("change", sync);
    document.addEventListener("reset", reset);
    return () => {
      el.removeEventListener("input", sync);
      el.removeEventListener("change", sync);
      document.removeEventListener("reset", reset);
    };
  }, []);
  const shown = controlled ? String(props.value) : v;
  return (
    <span className={className ? `date-in ${className}` : "date-in"}>
      <input ref={ref} type="date" {...props} />
      <span className={shown ? "date-show" : "date-show empty"} aria-hidden="true">{shown ? showDate(shown) : "연도.월.일"}</span>
    </span>
  );
}
