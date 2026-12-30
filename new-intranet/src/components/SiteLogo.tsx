"use client";
import { useEffect, useRef, useState } from "react";
import type { Logo } from "@/lib/siteLogo";

/** 회사 로고 한 곳: 로그인·위 띠·인쇄 문서가 함께 쓴다. 크기는 자리마다 globals.css 가 정한다. 불러오지 못하면 이름을 글자로 보인다 */
export function SiteLogo({ logo }: { logo: Logo }) {
  const ref = useRef<HTMLImageElement>(null);
  const [bad, setBad] = useState("");
  // 화면 코드가 붙기 전에 이미 실패한 것은 onError 가 오지 않는다
  useEffect(() => {
    const el = ref.current;
    if (el?.complete && !el.naturalWidth) setBad(logo.src);
  }, [logo.src]);
  if (bad === logo.src) return <span className="site-name">{logo.name}</span>;
  return <img ref={ref} className="site-logo" src={logo.src} width={logo.width} height={logo.height} alt={logo.name} onError={() => setBad(logo.src)} />;
}
