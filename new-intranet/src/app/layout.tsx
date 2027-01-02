import type { Metadata } from "next";
import { Suspense } from "react";
import { FormKeeper } from "@/components/FormKeeper";
import { getSettings } from "@/lib/settings";
import { DEFAULTS } from "@/lib/settingsRules";
import { EARLY_SCRIPT } from "@/components/formDom";
import { DropList } from "@/components/DropList";
import { InputGuard } from "@/components/InputGuard";
import { PopBridge } from "@/components/Pop";
import { ScrollCue } from "@/components/ScrollCue";
import { SureHost } from "@/components/Sure";
import "./fonts/pretendard.css";
import "./globals.css";

/** 브라우저 제목: 시스템 설정의 화면 이름. DB를 읽지 못해도 화면은 떠야 하므로 기본값으로 돌아간다. */
export async function generateMetadata(): Promise<Metadata> {
  const name = await getSettings().then((s) => s.siteName, () => DEFAULTS.siteName);
  return { title: { default: `${name} 인트라넷`, template: `%s · ${name} 인트라넷` } };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        {/* 팝업 창(이름 p8pop_…)이면 그리기 전에 표시해 메뉴가 잠깐 보였다 사라지지 않게 한다 */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(/^p8pop_/.test(window.name))document.documentElement.dataset.pop='1'}catch(e){}" }} />
        {/* 화면이 다 켜지기 전에 적은 것을 잃지 않게(formDom, ActionForm) */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_SCRIPT }} />
      </head>
      <body>
        {children}
        <Suspense fallback={null}><FormKeeper /></Suspense>
        <Suspense fallback={null}><InputGuard /></Suspense>
        <Suspense fallback={null}><PopBridge /></Suspense>
        <ScrollCue />
        <DropList />
        <SureHost />
      </body>
    </html>
  );
}
