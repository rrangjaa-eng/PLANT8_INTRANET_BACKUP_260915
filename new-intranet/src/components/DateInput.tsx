"use client";
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { showDate, toIso } from "@/lib/dates";

/**
 * 칸에 넣을 값. 저장된 모양(2026.11.10)도 받아 달력 칸 모양으로 바꾼다. 바꾸지 않으면 브라우저가 말없이 빈칸으로 둔다.
 * 화면마다 바꿔 넘기게 했더니 빠진 화면이 생겨 여기 한 곳에서 한다(tests/date-input.test.ts).
 * 이미 달력 칸 모양이면 그대로 둔다: 해를 입력하는 중의 값(0002-11-10)은 날짜로 읽히지 않아, 바꾸면 입력하던 것이 지워진다.
 */
const forCell = (v: unknown): string => {
  const s = String(v ?? "");
  return /^\d{4,6}-\d{2}-\d{2}$/.test(s) ? s : toIso(s);
};

/**
 * 날짜 입력 칸(균형-09). 브라우저 날짜 칸은 브라우저 언어에 따라 「07/09/2026」·「연도-월-일」로 보여
 * 표의 「2026.07.09」와 모양이 달랐다. 칸은 브라우저 날짜 칸 그대로 두고(달력·키보드 입력·보내는 값 2026-07-09 그대로),
 * 칸 위에 앱 표기 「2026.07.09」를 겹쳐 보인다. 칸을 눌러 고치는 동안만 브라우저 표기가 보인다.
 * 값을 부품이 스스로 쥔 칸(defaultValue)은 브라우저 이벤트로 따라간다: 임시 저장 되채우기(FormKeeper)처럼 코드가 값을 넣고 input 이벤트를 보내도 맞게.
 * 값을 바깥에서 쥔 칸(value)은 브라우저 이벤트를 듣지 않는다: 이 칸의 이벤트는 React 의 onChange 보다 먼저 와서, 여기서 다시 그리면
 * 고른 날짜가 바깥에 전해지기 전에 옛 날짜로 되돌아간다(달력을 마우스로 눌러도 지급예정일이 안 바뀌던 오류, 2026-12-31).
 * 화면이 새 값(defaultValue)을 보내면(저장 뒤·검색 초기화) 칸도 따라간다. 단, 적고 저장하지 않은 칸은 그대로 둔다.
 * 모든 날짜 칸은 이 부품으로 그린다(tests/balance-ui.test.ts 가 type="date" 직접 쓰기를 막는다).
 */
export function DateInput({ className, value, defaultValue, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const ref = useRef<HTMLInputElement>(null);
  const controlled = value !== undefined;
  const def = forCell(defaultValue);
  const now = forCell(value);
  const [v, setV] = useState(controlled ? now : def);
  /** 칸이 마지막으로 받아들인 값: 칸의 값이 이것과 다르면 적던 중이다 */
  const taken = useRef(def);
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
    if (!el || controlled) return;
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
  }, [controlled]);
  const shown = controlled ? now : v;
  return (
    <span className={className ? `date-in ${className}` : "date-in"}>
      <input ref={ref} type="date" {...props} {...(controlled ? { value: now } : { defaultValue: def })} />
      <span className={shown ? "date-show" : "date-show empty"} aria-hidden="true">{shown ? showDate(shown) : "연도.월.일"}</span>
    </span>
  );
}
