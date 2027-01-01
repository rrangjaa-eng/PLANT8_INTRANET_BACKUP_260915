"use client";
import { useEffect, useState } from "react";
import { keptForm, markRetry } from "@/components/FormKeeper";
import { ErrorRef } from "@/components/ErrorRef";
import { sendBrowserError } from "@/lib/browserError";
import { STALE_DO, STALE_TITLE, isNotRun, isStaleVersion } from "@/lib/staleVersion";
const UNSURE = "저장하던 중이었다면 저장되었는지 확인하지 못했습니다. 다시 저장하기 전에 목록에서 이미 저장되었는지 먼저 확인해 주세요.";
/**
 * 오류 화면의 안내와 「적던 내용 다시 채우기」 표시. 보통 오류 화면(app/error.tsx)과 틀까지 깨진 화면(app/global-error.tsx)이 함께 쓴다:
 * 한쪽에만 있으면 그 화면에서 새로고침했을 때 적던 내용이 버려진다. 감싸는 칸에 data-oops 를 단다(FormKeeper 가 오류 화면인지 안다)
 */
export function OopsBody({ error }: { error: Error & { digest?: string } }) {
  // 배포 뒤 옛 화면에서 저장을 누른 것: 연결 문제가 아니라 새로고침하면 된다(lib/staleVersion.ts)
  const stale = isStaleVersion(error);
  // 서버에 그 저장 함수가 없었으면 저장은 돌지 않았다. 그 밖(연결 끊김, 저장 뒤 옮겨 갈 화면 조각을 못 받음)은 저장됐는지 알 수 없다
  const notRun = isNotRun(error);
  const [kept, setKept] = useState(true);
  useEffect(() => {
    // 저장하던 중이었다면 적던 내용에 "다시 시도 뒤 채우기" 표시를 남긴다 (FormKeeper 가 읽는다).
    // 이미 저장된 것을 다시 보내도 같은 표(Once)와 지문으로 서버가 알아보므로 두 번 저장되지 않는다
    markRetry();
    setKept(keptForm());
    sendBrowserError(error);
  }, [error]);
  return (
    <>
      <h1>{stale ? STALE_TITLE : "화면을 불러오지 못했습니다"}</h1>
      {notRun ? <p data-stale-version>{STALE_DO} 방금 요청한 저장은 반영되지 않았습니다.</p>
        : stale ? <p data-stale-version>「새로고침」을 눌러 주세요. {UNSURE}</p>
        : <p>연결이 잠깐 끊겼을 수 있습니다. 잠시 뒤 「다시 시도」를 눌러 주세요. {UNSURE}</p>}
      {kept
        ? <p>두 시간 안에 화면이 돌아오면 입력하던 내용이 다시 채워집니다. 비밀번호와 첨부 파일은 보관하지 않으니, 비밀번호는 다시 입력하고 파일은 다시 첨부해 주세요.</p>
        : <p>저장하던 중이었다면 입력하던 내용이 이 브라우저에 보관되지 않아 다시 채워지지 않을 수 있습니다. 화면이 돌아온 뒤 누락된 칸이 없는지 확인해 주세요.</p>}
      {/* 새 버전 안내는 새로고침하면 되는 일이라 알려 달라고 하지 않는다 */}
      {!stale && <ErrorRef digest={error.digest} />}
      <div className="row-actions">
        {/* 화면을 통째로 다시 불러온다 (reset 만으로는 서버에서 자료를 다시 받지 않아 같은 오류 화면이 남았다) */}
        <button className="btn primary" type="button" onClick={() => window.location.reload()}>{stale ? "새로고침" : "다시 시도"}</button>{" "}
        <a className="btn" href="/projects">프로젝트 목록으로</a>
      </div>
    </>
  );
}
