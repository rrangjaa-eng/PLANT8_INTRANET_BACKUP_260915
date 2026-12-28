"use client";
import { useCallback, useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { showDate } from "@/lib/dates";
import { SENT } from "./ActionForm";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** 저장할 때 함께 보낼 「화면이 본 저장된 값」: 이 칸이 마지막으로 받아들인 값이다. 적던 중에 저장된 값이 바뀌면 옛 값 그대로라 서버가 알아챈다 */
  seen?: { name: string; value: string };
  /** 여러 건을 골라 한 번에 저장하는 폼: 고르기 칸의 id(pick), 그 폼(form)에 보낼 「본 값」의 이름(name) */
  bulk?: { pick: string; name: string; form: string };
};

/**
 * 날짜 입력 칸(균형-09). 브라우저 날짜 칸은 브라우저 언어에 따라 「07/09/2026」·「연도-월-일」로 보여
 * 표의 「2026.07.09」와 모양이 달랐다. 칸은 브라우저 날짜 칸 그대로 두고(달력·키보드 입력·보내는 값 2026-07-09 그대로),
 * 칸 위에 앱 표기 「2026.07.09」를 겹쳐 보인다. 칸을 눌러 고치는 동안만 브라우저 표기가 보인다.
 * 값은 브라우저 이벤트로 따라간다: 임시 저장 되채우기(FormKeeper)처럼 코드가 값을 넣고 input 이벤트를 보내도 맞게.
 * 화면이 새 값(defaultValue)을 보내면(저장 뒤·검색 초기화) 칸도 따라간다. 단, 적고 저장하지 않은 칸은 그대로 둔다.
 * 모든 날짜 칸은 이 부품으로 그린다(tests/balance-ui.test.ts 가 type="date" 직접 쓰기를 막는다).
 */
export function DateInput({ className, seen, bulk, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const def = String(props.defaultValue ?? "");
  const [v, setV] = useState(String(props.value ?? def));
  const [was, setWas] = useState(seen?.value ?? "");
  /** 칸이 마지막으로 받아들인 값: 칸의 값이 이것과 다르면 적던 중이다 */
  const taken = useRef(def);
  /** 화면이 마지막으로 보낸 값 */
  const sent = useRef({ def, seen: seen?.value ?? "" });
  const controlled = props.value !== undefined;

  const take = useCallback(() => {
    taken.current = sent.current.def;
    setWas(sent.current.seen);
  }, []);
  const seenNow = seen?.value ?? "";
  useEffect(() => {
    sent.current = { def, seen: seenNow };
    const el = ref.current;
    if (!el || controlled) return;
    if (el.value === taken.current || el.value === def) {
      if (el.value !== def) el.value = def;
      take();
    }
    setV(el.value);
  }, [def, seenNow, controlled, take]);

  const pick = bulk?.pick;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setV(el.value);
    // 양식 초기화(reset) 이벤트는 값이 돌아가기 전에 온다: 돌아갈 값(defaultValue)을 바로 보여 준다(시간 짐작 없이)
    const reset = (e: Event) => {
      if (e.target !== el.form) return;
      setV(el.defaultValue);
      take();
    };
    sync();
    el.addEventListener("input", sync);
    el.addEventListener("change", sync);
    document.addEventListener("reset", reset);
    /** 이 줄을 골라 보낸 여러 건 저장 폼 */
    let picked: HTMLFormElement | null = null;
    const onSubmit = (e: Event) => {
      const box = pick ? document.getElementById(pick) : null;
      if (box instanceof HTMLInputElement && box.form === e.target) picked = box.checked ? box.form : null;
    };
    // 이 칸을 보낸 전송이 끝남. 새 화면의 값을 받은 뒤에 본다(같은 때 도는 effect 가 모두 끝난 다음).
    // 골라서 한 번에 저장했으면 적던 날짜 대신 저장된 날짜를 보인다. 오류로 돌아왔으면 적던 날짜는 두되, 안내가 지금 값을 알렸으니 그것을 본 것으로 친다
    const onSent = (e: Event) => {
      const form = (e as CustomEvent<HTMLFormElement>).detail;
      const many = !!picked && form === picked;
      if (!many && form !== el.form) return;
      picked = null;
      queueMicrotask(() => {
        if (many && !document.querySelector('[data-flash="error"]:not([hidden])')) el.value = sent.current.def;
        take();
        sync();
      });
    };
    window.addEventListener("submit", onSubmit, true);
    window.addEventListener(SENT, onSent);
    return () => {
      el.removeEventListener("input", sync);
      el.removeEventListener("change", sync);
      document.removeEventListener("reset", reset);
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener(SENT, onSent);
    };
  }, [pick, take]);
  const shown = controlled ? String(props.value) : v;
  return (
    <span className={className ? `date-in ${className}` : "date-in"}>
      <input ref={ref} type="date" {...props} />
      <span className={shown ? "date-show" : "date-show empty"} aria-hidden="true">{shown ? showDate(shown) : "연도.월.일"}</span>
      {seen && <input type="hidden" name={seen.name} value={was} form={props.form} />}
      {bulk && <input type="hidden" name={bulk.name} value={was} form={bulk.form} />}
    </span>
  );
}
