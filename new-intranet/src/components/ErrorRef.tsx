"use client";
import { useState } from "react";
import { nowKst, showStamp } from "@/lib/dates";
import { errorNumber } from "@/lib/log";

/**
 * 오류 화면 아래에 보이는 시각(한국)과 오류 번호. 번호는 서버 기록의 digest 와 같은 글자다(lib/log.ts logRequestError).
 * 브라우저에서 난 오류에는 번호가 없어 시각만 보인다.
 */
export function ErrorRef({ digest }: { digest?: string }) {
  const [at] = useState(() => showStamp(nowKst()));
  const no = errorNumber(digest);
  return (
    <p data-error-ref>
      시각: <b>{at}</b>{no && <> · 오류 번호: <b>{no}</b></>}
      <br />
      계속되면 {no ? "관리팀에 이 시각과 오류 번호를 전달해 주세요." : "관리팀에 이 시각과 진행하던 작업을 전달해 주세요."}
    </p>
  );
}
