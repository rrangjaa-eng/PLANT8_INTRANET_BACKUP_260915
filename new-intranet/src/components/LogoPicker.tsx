"use client";
import { useEffect, useState } from "react";
import { FieldName } from "@/components/FieldName";
import { LOGO_ACCEPT, LOGO_BIG, LOGO_BROKEN, LOGO_MAX_BYTES, LOGO_MIN_WIDTH, logoSmall } from "@/lib/logoRules";
import { showBytes } from "@/lib/fileKinds";
import type { Logo } from "@/lib/siteLogo";
import { SiteLogo } from "./SiteLogo";

/** 시스템 설정 「회사 로고」의 파일 칸. 선택한 파일을 저장하기 전에 흰 바탕에 보인다(흰 글씨 로고처럼 묻히는 것을 알아보게) */
export function LogoPicker({ logo }: { logo: Logo }) {
  const [url, setUrl] = useState("");
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const block = (why: string) => (document.getElementById("st-logo") as HTMLInputElement | null)?.setCustomValidity(why);
  return (
    <>
      <span className="label">{url ? "저장할 로고" : "현재 로고"}</span>
      <span className="logo-view">
        {url
          ? <img className="site-logo" src={url} alt="저장할 로고 미리보기" onError={() => block(LOGO_BROKEN)}
            // 여백까지 재도 작은 파일은 보내기 전에 막는다. 여백을 뺀 크기는 서버가 본다
            onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w < LOGO_MIN_WIDTH) block(logoSmall(`${w}×${h}`)); }} />
          : <SiteLogo logo={logo} />}
      </span>
      <label className="label" htmlFor="st-logo"><FieldName req>로고 파일</FieldName></label>
      <span>
        <input id="st-logo" name="logo" type="file" accept={LOGO_ACCEPT} required onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.setCustomValidity(f && f.size > LOGO_MAX_BYTES ? LOGO_BIG : "");
          if (f) e.target.reportValidity();
          setUrl(f ? URL.createObjectURL(f) : "");
        }} />
        <small className="muted"> PNG·JPG·WebP, {showBytes(LOGO_MAX_BYTES)}까지, 빈 여백은 자동으로 제외하고 가로 {LOGO_MIN_WIDTH}픽셀 이상</small>
      </span>
    </>
  );
}
