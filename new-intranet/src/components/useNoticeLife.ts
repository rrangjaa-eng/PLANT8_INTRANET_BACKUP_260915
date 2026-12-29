"use client";
import { useEffect, useRef, type RefObject } from "react";
import { noticeMs } from "@/lib/noticeLife";

/**
 * 잘된 결과 안내를 잠시 보이고 치운다. 얼마나 보일지는 lib/noticeLife 가 정한다.
 * 볼 수 없거나 읽는 중이면 치우지 않고, 볼 수 있게 된 때부터 처음부터 다시 잰다:
 * 창이 뒤에 있음, 대화창(휴대폰 「전체」 메뉴 등)에 가림, 넘겨서 화면 밖에 있음, 마우스를 올렸거나 초점이 안에 있음.
 * on: 어느 안내인가. 바뀌면 새로 잰다(같은 글이 다시 와도). hold: 그 밖에 아직 치우면 안 되는 까닭
 */
export function useNoticeLife(box: RefObject<HTMLElement | null>, text: string, on: unknown, gone: () => void, hold?: () => boolean) {
  const now = useRef({ gone, hold });
  now.current = { gone, hold };
  useEffect(() => {
    const ms = text ? noticeMs(text) : null;
    if (ms === null) return;
    const el = box.current;
    let t: ReturnType<typeof setTimeout>;
    let seen = true;
    const held = () => !seen || document.hidden || !document.hasFocus() || !!document.querySelector("dialog[open]") || !!el?.matches(":hover, :focus-within") || !!now.current.hold?.();
    const wait = () => {
      clearTimeout(t);
      t = setTimeout(() => (held() ? wait() : now.current.gone()), ms);
    };
    wait();
    const eye = el && new IntersectionObserver(([e]) => { seen = e.isIntersecting; wait(); });
    if (el) eye?.observe(el);
    document.addEventListener("visibilitychange", wait);
    document.addEventListener("close", wait, true); // 대화창의 close 는 위로 올라오지 않아 내려가는 길에서 듣는다
    window.addEventListener("focus", wait);
    el?.addEventListener("pointerleave", wait);
    el?.addEventListener("focusout", wait);
    return () => {
      clearTimeout(t);
      eye?.disconnect();
      document.removeEventListener("visibilitychange", wait);
      document.removeEventListener("close", wait, true);
      window.removeEventListener("focus", wait);
      el?.removeEventListener("pointerleave", wait);
      el?.removeEventListener("focusout", wait);
    };
  }, [box, text, on]);
}
