"use client";
/** 서버 오류가 났을 때 영어 "Application error" 대신 보이는 화면 */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="oops">
      <h1>화면을 불러오지 못했습니다</h1>
      <p>서버나 데이터베이스가 잠깐 응답하지 않았을 수 있습니다. 잠시 뒤 다시 시도해 주세요.</p>
      <p>새 버전이 올라온 직후라면 화면을 새로고침하면 해결됩니다.</p>
      <div className="row-actions">
        <button className="btn primary" type="button" onClick={() => reset()}>다시 시도</button>
        <button className="btn" type="button" onClick={() => window.location.reload()}>새로고침</button>
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </div>
  );
}
