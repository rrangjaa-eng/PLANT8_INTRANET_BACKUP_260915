"use client";
import { useEffect, useState } from "react";
import { keptForm, markStale, markRetry } from "@/components/FormKeeper";
import { sentFailed, tableKept } from "@/lib/rowKeep";
import { STALE_DO, STALE_TITLE, isNotRun, isStaleVersion } from "@/lib/staleVersion";
/**
 * 오류 화면의 안내와 「적던 내용 다시 채우기」 표시. 보통 오류 화면(app/error.tsx)과 틀까지 깨진 화면(app/global-error.tsx)이 함께 쓴다:
 * 한쪽에만 있으면 그 화면에서 새로고침했을 때 적던 내용이 버려진다
 */
export function OopsBody({ error }: { error: Error & { digest?: string } }) {
  // 배포 뒤 옛 화면에서 저장을 누른 것: 연결 문제가 아니라 새로고침하면 된다(lib/staleVersion.ts)
  const stale = isStaleVersion(error);
  const notRun = isNotRun(error);
  const [saved, setSaved] = useState(false);
  const [kept, setKept] = useState(true);
  useEffect(() => {
    // 저장하던 중이었다면 적던 내용에 "다시 시도 뒤 채우기" 표시를 남긴다 (FormKeeper 가 읽는다)
    markRetry();
    if (stale) markStale();
    setKept(keptForm() || tableKept());
    // 페이먼트 표에서 보낸 것이면 저장됐는지 정한다(lib/rowKeep.ts): 새 버전이라 돌지 않은 것이 확실하면 되살리고, 아니면 서버에 묻는다.
    // 연결 끊김도 화면 조각을 못 받은 것도 저장이 끝난 뒤일 수 있다. 답을 못 받으면 적어 둔 채로 두고, 표가 있는 화면이 열릴 때 다시 묻는다
    let gone = false;
    void sentFailed(notRun).then((done) => void (done && !gone && setSaved(true)));
    return () => void (gone = true);
  }, [stale, notRun]);
  return (
    <>
      <h1>{stale ? STALE_TITLE : "화면을 불러오지 못했습니다"}</h1>
      {saved ? <p data-stale-version>방금 한 저장은 끝났습니다. 아래 단추를 누르면 저장된 내용이 보입니다.</p>
        : notRun ? <p data-stale-version>{STALE_DO} 방금 누른 저장은 되지 않았습니다.</p>
        : stale ? <p data-stale-version>「새로고침」을 눌러 주세요. 저장하던 중이었다면 먼저 저장됐는지 확인하고, 되지 않았을 때만 다시 저장해 주세요.</p>
        : <p>연결이 잠깐 끊겼을 수 있습니다. 잠시 뒤 「다시 시도」를 눌러 주세요. 저장하던 중이었다면 먼저 저장됐는지 확인하고, 되지 않았을 때만 다시 저장해 주세요.</p>}
      {!saved && (kept
        ? <p>적던 내용은 화면이 돌아올 때 다시 채워집니다. 비밀번호와 첨부 파일은 보관하지 않으니 다시 넣어 주세요.</p>
        : <p>저장하던 중이었다면 적던 내용이 이 브라우저에 보관되지 않아 다시 채워지지 않을 수 있습니다. 화면이 돌아온 뒤 빠진 칸이 없는지 봐 주세요.</p>)}
      <div className="row-actions">
        {/* 화면을 통째로 다시 불러온다 (reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남았다) */}
        <button className="btn primary" type="button" onClick={() => window.location.reload()}>{stale ? "새로고침" : "다시 시도"}</button>{" "}
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </>
  );
}
