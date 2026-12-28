"use client";
import { useState } from "react";

/** 글자를 복사하는 작은 단추. 브라우저가 막아 복사하지 못하면 못 했다고 적는다(복사된 줄 알고 옛 글자를 붙여 넣지 않게) */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<"" | "done" | "fail">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("fail");
    }
    setTimeout(() => setState(""), 2500);
  };
  return (
    <>
      <button type="button" className="btn mini noprint" onClick={copy} aria-label={`${what} 복사`}>복사</button>
      <span className="copy-state noprint" role="status">{state === "done" ? "복사했습니다" : state === "fail" ? "복사하지 못했습니다. 직접 골라 복사해 주세요." : ""}</span>
    </>
  );
}
