"use client";
/**
 * 승인 양식 안에 둔다: 증빙을 올리는 중이거나 바뀐 뒤면 브라우저가 이유를 띄우고 보내지 않는다(lib/filesHold).
 * 내용을 보고 정하는 것이 아닌 동작(free 양식, data-files-free 단추: 반려·요청 취소·삭제·지급예정일 저장)은 올리던 파일을 잃을 때만 막는다. 
 * num·seen(그 양식이 보내는 결재 지문): 바로 보기에서 본 뒤 내용이 바뀌었으면 다시 보게 한다(lib/viewed). 목록·결재 대기에도 둔다. 막을 까닭이 있는 동안에만 칸을 둔다(화면 읽기가 까닭 없는 빈 칸을 읽지 않게).
 */
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { filesHold, holdLabel } from "@/lib/filesHold";
import { viewed } from "@/lib/viewed";

export function FilesHold({ free, num, seen }: { free?: boolean; num?: number; seen?: string }) {
  const box = useRef<HTMLInputElement>(null);
  const all = useSyncExternalStore(filesHold.on, filesHold.get, () => "");
  const lose = useSyncExternalStore(filesHold.on, filesHold.getLose, () => "");
  const look = useSyncExternalStore(viewed.on, () => viewed.block(num, seen), () => "");
  const msg = free ? lose : all || look;
  // 칸이 생기는 그 순간 막는다(그리기 전)
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.setCustomValidity(msg);
    // 누른 단추를 보고 정한다. 칸에서 Enter 를 쳐도 브라우저가 첫 단추의 click 을 낸다.
    // 내려가는 길(capture)에서 정해야 단추의 onClick(ConfirmButton 이 양식을 확인한다)보다 먼저다
    const which = (e: Event) => {
      const b = (e.target as Element).closest?.("button");
      if (b && b.form === el.form) el.setCustomValidity(b.hasAttribute("data-files-free") ? lose : msg);
    };
    document.addEventListener("click", which, true);
    return () => document.removeEventListener("click", which, true);
  }, [msg, lose]);
  if (!msg) return null;
  return <input ref={box} type="checkbox" className="sr pf-hold" tabIndex={-1} aria-label={holdLabel(msg)} checked={false} onChange={() => {}} />;
}
