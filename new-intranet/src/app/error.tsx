"use client";
import { useEffect, useState } from "react";
import { dropKept, markStale, markRetry, rowsToken } from "@/components/FormKeeper";
import { confirmSent, forgetSent } from "@/lib/rowKeep";
import { STALE_DO, STALE_TITLE, isNotRun, isStaleVersion } from "@/lib/staleVersion";
/** 서버 오류가 났을 때 영어 "Application error" 대신 보이는 화면 */
export default function ErrorPage({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  // 저장하던 중이었다면 적던 내용에 "다시 시도 뒤 채우기" 표시를 남긴다 (FormKeeper 가 읽는다)
  useEffect(markRetry, []);
  // 배포 뒤 옛 화면에서 저장을 누른 것: 연결 문제가 아니라 새로고침하면 된다(lib/staleVersion.ts)
  const stale = isStaleVersion(error);
  const notRun = isNotRun(error);
  const [saved, setSaved] = useState(false);
  // 표가 있는 화면에서 보낸 것이 새 버전 탓에 안 됐으면 표의 줄에 적던 내용은 줄마다 되살린다(lib/rowKeep.ts). 같은 칸을 두 곳이 채우지 않게 한쪽은 버린다
  useEffect(() => {
    if (!stale) return;
    const restore = () => void (confirmSent() && dropKept());
    markStale();
    // 화면 조각을 못 받은 것은 저장이 끝난 뒤일 수도 있다. 「일괄 저장」이었으면 새 항목이 이미 등록됐는지 그 한 번용 표로 서버에 묻고 정한다
    // (등록된 것을 또 되살리면 두 번 등록된다). 물어보지 못하면 FormKeeper 가 보낸 표까지 되돌려 채운다: 서버가 같은 표를 알아본다
    const token = notRun ? undefined : rowsToken();
    if (!token) return restore();
    let gone = false;
    fetch(`/submit-check?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ saved: boolean }>) : null))
      .then((d) => {
        if (gone || !d) return;
        if (!d.saved) return restore();
        forgetSent();
        dropKept();
        setSaved(true);
      })
      .catch(() => {});
    return () => void (gone = true);
  }, [stale, notRun]);
  return (
    <div className="oops">
      <h1>{stale ? STALE_TITLE : "화면을 불러오지 못했습니다"}</h1>
      {saved ? <p data-stale-version>방금 한 저장은 끝났습니다. 새로고침하면 저장된 내용이 보입니다.</p> : stale ? <p data-stale-version>{STALE_DO}</p> : <p>연결이 잠깐 끊겼을 수 있습니다. 잠시 뒤 「다시 시도」를 눌러 주세요.</p>}
      {!saved && <p>저장하던 중이었다면 적던 내용은 화면이 돌아올 때 다시 채워집니다. {notRun ? "저장은 되지 않았으니 한 번 더 저장해 주세요." : "저장됐는지 확인하고, 되지 않았으면 한 번 더 저장해 주세요."}</p>}
      <div className="row-actions">
        {/* 화면을 통째로 다시 불러온다 (reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남았다) */}
        <button className="btn primary" type="button" onClick={() => window.location.reload()}>{stale ? "새로고침" : "다시 시도"}</button>
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </div>
  );
}
