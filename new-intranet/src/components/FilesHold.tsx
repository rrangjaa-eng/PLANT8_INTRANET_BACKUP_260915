"use client";
/** 승인 양식 안에 둔다: 증빙을 올리는 중이거나 바뀐 뒤면 브라우저가 이유를 띄우고 보내지 않는다(lib/filesHold) */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { filesHold } from "@/lib/filesHold";

export function FilesHold() {
  const box = useRef<HTMLInputElement>(null);
  const msg = useSyncExternalStore(filesHold.on, filesHold.get, () => "");
  useEffect(() => box.current?.setCustomValidity(msg), [msg]);
  return <input ref={box} type="checkbox" className="pf-hold" tabIndex={-1} aria-label="증빙 확인" checked={false} onChange={() => {}} />;
}
