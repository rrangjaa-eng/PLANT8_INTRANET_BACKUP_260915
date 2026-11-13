import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "PLANT8 인트라넷" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
