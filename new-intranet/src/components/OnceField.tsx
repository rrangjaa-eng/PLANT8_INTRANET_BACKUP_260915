"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { newOnceToken } from "@/lib/onceToken";
import { listen } from "./formDom";
import { FORM_SAVED } from "./keepGroup";

/** 보냈던 표를 이 폼에 돌려준다(FormKeeper 의 되채우기) */
export const ONCE_BACK = "p8:onceback";
export function giveOnce(form: HTMLFormElement, token: string) {
  const el = form.elements.namedItem("_once");
  if (!(el instanceof HTMLInputElement)) return;
  el.value = token; // 상태가 그려지기 전에 바로 보내거나 보관해도 이 표다
  window.dispatchEvent(new CustomEvent(ONCE_BACK, { detail: { form, token } }));
}

/**
 * 폼의 한 번용 표를 화면이 쥔다. 서버가 화면을 다시 그리며 보낸 새 표(first)는 쓰지 않는다: 예전엔 답이 끊긴 뒤 팝업을 닫거나 정렬만 해도
 * 적던 내용은 그대로인데 표만 새것이 되어 두 번 등록됐다. 새 표는 이 폼의 저장이 끝났을 때만 받는다.
 */
export function OnceField({ first }: { first: string }) {
  const box = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState(first);
  // 되채우기(FormKeeper 의 useEffect)보다 먼저 듣는다
  useLayoutEffect(() => listen([[window, ONCE_BACK, (e: CustomEvent<{ form: HTMLFormElement; token: string }>) => { if (box.current && e.detail.form === box.current.form) setToken(e.detail.token); }]]), []);
  useEffect(() => listen([[window, FORM_SAVED, (e: CustomEvent<HTMLFormElement>) => { if (box.current && e.detail === box.current.form) setToken(newOnceToken()); }]]), []);
  return <input ref={box} type="hidden" name="_once" value={token} readOnly />;
}
