import type { Metadata } from "next";
import { Suspense } from "react";
import { FormKeeper } from "@/components/FormKeeper";
import { InputGuard } from "@/components/InputGuard";
import "./fonts/pretendard.css";
import "./globals.css";

export const metadata: Metadata = { title: "PLANT8 인트라넷" };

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
