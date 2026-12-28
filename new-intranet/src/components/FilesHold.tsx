"use client";
/** 승인 양식 안에 둔다: 증빙을 올리는 중이거나 바뀐 뒤면 브라우저가 이유를 띄우고 보내지 않는다(lib/filesHold). 같은 양식의 다른 단추(지급예정일 저장, data-files-free)는 막지 않는다 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { filesHold } from "@/lib/filesHold";

export function FilesHold() {
  const box = useRef<HTMLInputElement>(null);
  const msg = useSyncExternalStore(filesHold.on, filesHold.get, () => "");
  useEffect(() => {
    const el = box.current, form = el?.form;
    if (!el || !form) return;
    el.setCustomValidity(msg);
    // 누른 단추를 보고 정한다. 칸에서 Enter 를 쳐도 브라우저가 첫 단추의 click 을 낸다
    const which = (e: Event) => {
      const b = (e.target as Element).closest("button");
      if (b) el.setCustomValidity(b.hasAttribute("data-files-free") ? "" : msg);
    };
    form.addEventListener("click", which, true);
    return () => form.removeEventListener("click", which, true);
  }, [msg]);
  return <input ref={box} type="checkbox" className="pf-hold" tabIndex={-1} aria-label="증빙 확인" checked={false} onChange={() => {}} />;
}
