"use client";
import { useEffect } from "react";
import { markRetry } from "@/components/FormKeeper";
import { ErrorRef } from "@/components/ErrorRef";
import { STALE_DO, STALE_TITLE, isStaleVersion } from "@/lib/staleVersion";
/** 맨 바깥 화면(layout)까지 깨졌을 때. 안내 글은 app/error.tsx 와 같은 규칙(lib/staleVersion.ts) */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  // 저장하던 중이었다면 적던 내용에 「다시 시도 뒤 채우기」 표시를 남긴다(app/error.tsx 와 같음)
  useEffect(markRetry, []);
  const stale = isStaleVersion(error);
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", padding: 40 }}>
        <h1 style={{ fontSize: 18 }}>{stale ? STALE_TITLE : "화면을 불러오지 못했습니다"}</h1>
        <p>{stale ? STALE_DO : "잠시 뒤 다시 시도해 주세요. 새 버전이 올라온 직후라면 새로고침하면 해결됩니다."}</p>
        {!stale && <ErrorRef digest={error.digest} />}
        {/* 화면을 통째로 다시 불러온다(reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남는다, app/error.tsx 와 같음) */}
        <button type="button" onClick={() => window.location.reload()}>{stale ? "새로고침" : "다시 시도"}</button>{" "}
        <a href="/projects">프로젝트 목록으로</a>
      </body>
    </html>
  );
}
