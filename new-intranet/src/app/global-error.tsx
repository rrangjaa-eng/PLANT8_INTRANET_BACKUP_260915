"use client";
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", padding: 40 }}>
        <h1 style={{ fontSize: 18 }}>화면을 불러오지 못했습니다</h1>
        <p>잠시 뒤 다시 시도해 주세요. 새 버전이 올라온 직후라면 새로고침하면 해결됩니다.</p>
        <button type="button" onClick={() => reset()}>다시 시도</button>{" "}
        <a href="/projects">프로젝트 목록으로</a>
      </body>
    </html>
  );
}
