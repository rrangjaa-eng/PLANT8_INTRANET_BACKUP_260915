"use client";
import { useEffect, useRef } from "react";
import { PHONE_QUERY } from "@/lib/breakpoints";
import { REFILLED } from "./ActionForm";

/**
 * 화면이나 양식이 열릴 때 커서를 둘 자리. 규칙이 여기 하나다: 이 표시를 넣은 폼(폼 밖이면 본문)의 첫 입력 칸에 둔다.
 * 양식을 주소로 여는 화면(?new=1, ?edit=번호)은 연 뒤 커서가 어디에도 없어, 키보드로는 첫 칸까지 Tab 을 스무 번 넘게 눌렀다.
 * 손가락으로 쓰는 화면에서는 두지 않는다(자판이 화면을 가린다). 적으러 연 화면(검색, 로그인)만 touch 로 둔다.
 * 이미 다른 칸에 있는 커서와, 거절된 저장의 틀린 칸으로 가는 커서(fieldNote.markBad)는 빼앗지 않는다.
 */
export function FirstFocus({ on, touch = false, blank = false }: {
  /** 첫 칸이 아니라 이 이름의 칸 */ on?: string;
  touch?: boolean;
  /** 빈 칸 가운데 첫 칸. 적던 값을 되채우면 다시 본다(로그인이 틀리면 아이디는 남고 비밀번호만 빈다) */ blank?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = box.current?.closest("form") ?? null;
    const scope = form ?? document.getElementById("main") ?? document.body;
    const go = () => {
      const el = [...scope.querySelectorAll<HTMLInputElement>("input:not([type=hidden], [type=checkbox], [type=radio]), select, textarea")]
        .find((x) => (on ? x.name === on : !blank || !x.value) && !x.disabled && !x.readOnly && x.getClientRects().length > 0);
      if (!el) return;
      const at = document.activeElement;
      const free = !at || at === document.body || (blank && at instanceof HTMLInputElement && at.form === form && !!at.value);
      if (!free || (!blank && document.querySelector('[data-flash="error"]'))) return;
      if (touch || !matchMedia(`(pointer: coarse), ${PHONE_QUERY}`).matches) el.focus({ preventScroll: true });
      const { top, bottom } = el.getBoundingClientRect();
      if (on && (top < 0 || bottom > innerHeight * 0.8)) el.scrollIntoView({ block: "center", behavior: "instant" });
    };
    go();
    if (!blank) return;
    const again = (e: Event) => { if ((e as CustomEvent<HTMLFormElement>).detail === form) go(); };
    window.addEventListener(REFILLED, again);
    return () => window.removeEventListener(REFILLED, again);
  }, [on, touch, blank]);
  return <span ref={box} hidden />;
}
