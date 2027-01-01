"use client";
import { useEffect, useRef } from "react";
import { REFILLED } from "@/components/ActionForm";
import { followEnd, overnightEnd } from "@/lib/eventTime";

/**
 * 일정 창: 종료일을 비운 채 종료 시간이 시작 시간보다 이르면 종료일을 다음 날로 채워 보인다(1-1 점검 37번). 저장 전에 눈으로 확인한다.
 * 다시 바꾸거나 비우는 규칙은 eventTime.followEnd 한 곳이다. 종료일을 입력하는 중에는 채우지 않고, 칸을 떠날 때 본다.
 */
export function EndNextDay() {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = at.current?.closest("form");
    if (!form) return;
    // 종류는 고르는 동그라미 여럿이거나 숨은 칸 하나다: 둘 다 value 로 읽힌다
    const cell = (k: string) => form.elements.namedItem(k) as HTMLInputElement, end = cell("end_date");
    const auto = () => (cell("kind").value === "휴일" ? "" : overnightEnd(cell("start_date").value, cell("start_time").value, cell("end_time").value));
    let was = auto(), filled = "";
    const look = () => {
      const now = auto(), next = followEnd({ end: end.value, filled }, was, now), want = next.end;
      was = now;
      filled = next.filled;
      if (end.value === want) return;
      end.value = want;
      end.dispatchEvent(new Event("input", { bubbles: true })); // 날짜 칸의 글자와 입력 보관이 따라온다
    };
    const typed = (e: Event) => { if (e.target !== end) look(); }, left = (e: Event) => { if (e.target === end) look(); };
    const again = (e: Event) => { if ((e as CustomEvent).detail === form) was = auto(); }; // 저장이 거절돼 되채운 값에서 다시 시작한다
    form.addEventListener("input", typed);
    form.addEventListener("focusout", left);
    window.addEventListener(REFILLED, again);
    return () => { window.removeEventListener(REFILLED, again); form.removeEventListener("input", typed); form.removeEventListener("focusout", left); };
  }, []);
  return <span ref={at} hidden />;
}
