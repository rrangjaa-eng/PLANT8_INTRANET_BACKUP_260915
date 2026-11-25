import type { Metadata } from "next";
import { Suspense } from "react";
import { FormKeeper } from "@/components/FormKeeper";
import { getSettings } from "@/lib/settings";
import { DEFAULTS } from "@/lib/settingsRules";
import { InputGuard } from "@/components/InputGuard";
import "./fonts/pretendard.css";
import "./globals.css";

/** 브라우저 제목: 시스템 설정의 화면 이름. DB를 읽지 못해도 화면은 떠야 하므로 기본값으로 돌아간다. */
export async function generateMetadata(): Promise<Metadata> {
  const name = await getSettings().then((s) => s.siteName, () => DEFAULTS.siteName);
  return { title: `${name} 인트라넷` };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        {children}
        <Suspense fallback={null}><FormKeeper /></Suspense>
        <Suspense fallback={null}><InputGuard /></Suspense>
      </body>
    </html>
  );
}
