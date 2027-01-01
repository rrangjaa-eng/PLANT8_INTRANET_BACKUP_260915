"use client";
import { useEffect, useRef, useState } from "react";
import { PHONE_QUERY } from "@/lib/breakpoints";
import type { Logo } from "@/lib/siteLogo";

/** 회사 로고 한 곳: 로그인·위 띠·인쇄 문서가 함께 쓴다. 크기는 자리마다 globals.css 가 정한다. 진한 바탕에서는 light. 불러오지 못하면 이름을 글자로 보인다 */
export function SiteLogo({ logo, light = false }: { logo: Logo; light?: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const src = light ? logo.light : logo.src;
  const [bad, setBad] = useState("");
  // 화면 코드가 붙기 전에 이미 실패한 것은 onError 가 오지 않는다
  useEffect(() => {
    const el = ref.current;
    if (el?.complete && !el.naturalWidth) setBad(src);
  }, [src]);
  if (bad === src) return <span className="site-name">{logo.name}</span>;
  const img = <img ref={ref} className="site-logo" src={src} width={logo.width} height={logo.height} alt={logo.name} onError={() => setBad(src)} />;
  // 휴대폰의 위 띠는 밝은 바탕이라 원래 로고를 쓴다
  return light ? <picture><source media={PHONE_QUERY} srcSet={logo.src} width={logo.width} height={logo.height} />{img}</picture> : img;
}
