"use client";
import { useEffect, useRef } from "react";
import { noticeMs } from "@/lib/noticeLife";

const TICK = 250;

/**
 * 잘된 결과 안내를 잠시 보이고 치운다. 얼마나 보일지는 lib/noticeLife 가 정한다.
 * 볼 수 있고 읽는 중이 아닌 때만 재고, 아니면 0부터 다시 잰다: 창이 뒤에 있음, 대화창(휴대폰 「전체」 메뉴 등)이나 고정된 메뉴에 가림,
 * 넘겨서 화면 밖에 있음, 마우스를 올렸거나 초점이 안에 있음. 까닭마다 이벤트를 듣지 않고 짧은 간격으로 지금 모습을 본다(빠뜨린 이벤트가 있으면 끝내 안 사라진다).
 * el: 안내 상자(useState 로 받은 요소. ref 로 받으면 늦게 붙는 상자를 모른다). text: 빈 글이면 재지 않는다.
 * on: 어느 안내인가. 바뀌면 새로 잰다(같은 글이 다시 와도). hold: 그 밖에 아직 재면 안 되는 까닭
 */
export function useNoticeLife(el: HTMLElement | null, text: string, on: unknown, gone: () => void, hold?: () => boolean) {
  const now = useRef({ gone, hold });
  now.current = { gone, hold };
  /** 손가락으로 누른 뒤에는 다른 곳을 누를 때까지 :hover 가 남는 기기가 있다: 마우스일 때만 본다 */
  const touched = useRef(false);
  useEffect(() => {
    const ms = text ? noticeMs(text) : null;
    if (ms === null || !el) return;
    let seen = 0;
    const t = setInterval(() => {
      if (el.hidden) return clearInterval(t); // 다음 입력을 시작해 이미 치웠다(InputGuard)
      seen = visible(el) && !el.matches(touched.current ? ":focus-within" : ":hover, :focus-within") && !now.current.hold?.() ? seen + TICK : 0;
      if (seen < ms) return;
      clearInterval(t);
      now.current.gone();
    }, TICK);
    const over = (e: PointerEvent) => { touched.current = e.pointerType === "touch"; if (!touched.current) seen = 0; };
    const into = () => { seen = 0; };
    el.addEventListener("pointerover", over);
    el.addEventListener("focusin", into);
    return () => {
      clearInterval(t);
      el.removeEventListener("pointerover", over);
      el.removeEventListener("focusin", into);
    };
  }, [el, text, on]);
}

/** 지금 사람 눈에 보이는가: 상자의 첫 줄·가운데·끝 줄 자리에 있는 것이 모두 이 안내인가(고정된 메뉴가 한 줄만 가려도 다 읽을 수 없다) */
function visible(el: HTMLElement): boolean {
  if (document.hidden || !document.hasFocus() || document.querySelector("dialog[open]")) return false;
  const r = el.getBoundingClientRect();
  return [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
}
