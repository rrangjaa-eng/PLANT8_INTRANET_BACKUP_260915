"use client";
import { useState } from "react";

/** 「크게 보기」: PC 화면의 글자·단추를 크게(불편-56). 배율은 globals.css 의 --big. 고른 것은 이 브라우저의 쿠키에 남는다. 휴대폰은 이미 커서 없다 */
export function BigToggle({ on }: { on: boolean }) {
  const [big, setBig] = useState(on);
  function toggle() {
    const next = !big;
    setBig(next);
    const shell = document.querySelector<HTMLElement>(".shell");
    if (shell) {
      if (next) shell.dataset.big = "1";
      else delete shell.dataset.big;
    }
    document.cookie = `big=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }
  return <button type="button" className="big-toggle" aria-pressed={big} onClick={toggle} title="글자와 단추를 크게 표시합니다">{big ? "기본 크기" : "크게 보기"}</button>;
}
