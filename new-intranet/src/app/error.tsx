"use client";
import { useEffect } from "react";
import { markRetry } from "@/components/FormKeeper";
/** 서버 오류가 났을 때 영어 "Application error" 대신 보이는 화면 */
export default function ErrorPage(_: { error: Error & { digest?: string }; reset: () => void }) {
  // 저장하던 중이었다면 적던 내용에 "다시 시도 뒤 채우기" 표시를 남긴다 (FormKeeper 가 읽는다)
  useEffect(markRetry, []);
  return (
    <div className="oops" data-oops="">
      <h1>화면을 불러오지 못했습니다</h1>
      <p>연결이 잠깐 끊겼을 수 있습니다. 잠시 뒤 「다시 시도」를 눌러 주세요.</p>
      <p>저장하던 중이었다면 저장됐는지 아직 알 수 없습니다. 화면이 돌아오면 저장돼 있는지 먼저 확인해 주세요. 적던 내용은 다시 채워지니, 저장돼 있지 않으면 한 번 더 저장해 주세요.</p>
      <div className="row-actions">
        {/* 화면을 통째로 다시 불러온다 (reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남았다) */}
        <button className="btn primary" type="button" onClick={() => window.location.reload()}>다시 시도</button>
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </div>
  );
}
