import type { Metadata } from "next";
import { Suspense } from "react";
import { FormKeeper } from "@/components/FormKeeper";
import { InputGuard } from "@/components/InputGuard";
import { PopBridge } from "@/components/Pop";
import "./fonts/pretendard.css";
import "./globals.css";

export const metadata: Metadata = { title: "PLANT8 인트라넷" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        {/* 팝업 창(이름 p8pop_…)이면 그리기 전에 표시해 메뉴가 잠깐 보였다 사라지지 않게 한다 */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(/^p8pop_/.test(window.name))document.documentElement.dataset.pop='1'}catch(e){}" }} />
      </head>
      <body>
        {children}
        <Suspense fallback={null}><FormKeeper /></Suspense>
        <Suspense fallback={null}><InputGuard /></Suspense>
        <Suspense fallback={null}><PopBridge /></Suspense>
      </body>
    </html>
  );
}
