"use client";
import { OopsBody } from "@/components/OopsBody";
/** 맨 바깥 화면(layout)까지 깨졌을 때. 안내와 적던 내용 지키기는 app/error.tsx 와 같다 */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", padding: 40 }} data-oops=""><OopsBody error={error} /></body>
    </html>
  );
}
