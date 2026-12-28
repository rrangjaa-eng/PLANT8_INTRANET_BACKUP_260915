"use client";
import { useEffect } from "react";
import { dropKept, markRetry } from "@/components/FormKeeper";
import { ErrorRef } from "@/components/ErrorRef";
import { confirmSent } from "@/lib/rowKeep";
import { NEXT_ACTION_NOT_FOUND, NEXT_UNRECOGNIZED_ACTION, STALE_DO, STALE_TITLE, isStaleVersion } from "@/lib/staleVersion";
/** 서버 오류가 났을 때 영어 "Application error" 대신 보이는 화면 */
export default function ErrorPage({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  // 저장하던 중이었다면 적던 내용에 "다시 시도 뒤 채우기" 표시를 남긴다 (FormKeeper 가 읽는다)
  useEffect(markRetry, []);
  // 배포 뒤 옛 화면에서 저장을 누른 것: 연결 문제가 아니라 새로고침하면 된다(lib/staleVersion.ts)
  const stale = isStaleVersion(error);
  // 서버에 그 저장 함수가 없었으면 저장은 돌지 않았다. 그 밖(연결 끊김, 저장 뒤 옮겨 갈 화면 조각을 못 받음)은 저장됐는지 알 수 없다
  const notSaved = error.name === NEXT_UNRECOGNIZED_ACTION || error.message === NEXT_ACTION_NOT_FOUND;
  // 표가 있는 화면에서 보낸 것이 새 버전 탓에 안 됐으면 표의 줄에 적던 내용은 줄마다 되살린다(lib/rowKeep.ts). 같은 칸을 두 곳이 채우지 않게 한쪽은 버린다
  useEffect(() => {
    if (stale && confirmSent()) dropKept();
  }, [stale]);
  return (
    <div className="oops">
      <h1>{stale ? STALE_TITLE : "화면을 불러오지 못했습니다"}</h1>
      {stale ? <p data-stale-version>{STALE_DO}</p> : <p>연결이 잠깐 끊겼을 수 있습니다. 잠시 뒤 「다시 시도」를 눌러 주세요.</p>}
      {notSaved
        ? <p>저장하던 중이었다면 적던 내용은 화면이 돌아올 때 다시 채워집니다. 저장은 되지 않았으니 한 번 더 저장해 주세요.</p>
        : <p>저장하던 중이었다면 저장되었는지 확인하지 못했습니다. 다시 저장하기 전에 목록에서 이미 저장되었는지 먼저 확인해 주세요. 적던 내용은 화면이 돌아올 때 다시 채워집니다.</p>}
      {/* 새 버전 안내는 새로고침하면 되는 일이라 알려 달라고 하지 않는다 */}
      {!stale && <ErrorRef digest={error.digest} />}
      <div className="row-actions">
        {/* 화면을 통째로 다시 불러온다 (reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남았다) */}
        <button className="btn primary" type="button" onClick={() => window.location.reload()}>{stale ? "새로고침" : "다시 시도"}</button>
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </div>
  );
}
