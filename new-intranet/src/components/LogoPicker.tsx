"use client";
import { useEffect, useState } from "react";
import { LOGO_ACCEPT, LOGO_BIG, LOGO_BROKEN, LOGO_MAX_BYTES } from "@/lib/logoRules";
import { showBytes } from "@/lib/fileKinds";
import type { Logo } from "@/lib/siteLogo";
import { SiteLogo } from "./SiteLogo";

/** 시스템 설정 「회사 로고」의 파일 칸. 선택한 파일을 저장하기 전에 흰 바탕에 보인다(흰 글씨 로고처럼 묻히는 것을 알아보게) */
export function LogoPicker({ logo }: { logo: Logo }) {
  const [url, setUrl] = useState("");
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <>
      <span className="label">{url ? "저장할 로고" : "현재 로고"}</span>
      <span className="logo-view">
        {url
          ? <img className="site-logo" src={url} alt="저장할 로고 미리보기" onError={() => (document.getElementById("st-logo") as HTMLInputElement | null)?.setCustomValidity(LOGO_BROKEN)} />
          : <SiteLogo logo={logo} />}
      </span>
      <label className="label" htmlFor="st-logo">로고 파일 *</label>
      <span>
        <input id="st-logo" name="logo" type="file" accept={LOGO_ACCEPT} required onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.setCustomValidity(f && f.size > LOGO_MAX_BYTES ? LOGO_BIG : "");
          if (f) e.target.reportValidity();
          setUrl(f ? URL.createObjectURL(f) : "");
        }} />
        <small className="muted"> PNG·JPG·WebP, {showBytes(LOGO_MAX_BYTES)}까지</small>
      </span>
    </>
  );
}
