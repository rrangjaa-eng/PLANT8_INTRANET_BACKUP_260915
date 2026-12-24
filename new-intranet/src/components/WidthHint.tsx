"use client";
import { PHONE_QUERY } from "@/lib/breakpoints";
import { useEffect, useRef } from "react";

/**
 * 로그인 폼에 지금 화면 폭이 휴대폰 폭(760px 이하)인지 실어 보낸다.
 * 화면 모양(카드·아래쪽 메뉴)을 정하는 폭과 로그인 뒤 첫 화면을 정하는 기준을 같게 하려는 것이다.
 * 스크립트가 돌지 않으면 빈 값으로 가고, 서버는 예전처럼 기기 종류로 정한다.
 */
export function WidthHint() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.value = window.matchMedia(PHONE_QUERY).matches ? "1" : "0";
  }, []);
  return <input ref={ref} type="hidden" name="narrow" defaultValue="" />;
}
