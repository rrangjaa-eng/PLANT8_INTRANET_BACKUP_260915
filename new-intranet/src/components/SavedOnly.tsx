"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { useUnsavedCount } from "./unsavedRows";

/** 표에 저장하지 않은 항목이 있는 동안 children 대신 막힌 단추(off)를 보인다. children 은 감추기만 한다: 창에 적던 사유가 남고, 열려 있던 창은 닫혀 저장한 뒤 저절로 다시 뜨지 않는다 */
export function SavedOnly({ off, children }: { off: ReactNode; children: ReactNode }) {
  const unsaved = useUnsavedCount() > 0;
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (unsaved) box.current?.querySelectorAll("details").forEach((d) => (d.open = false));
  }, [unsaved]);
  return <>{unsaved && off}<span ref={box} hidden={unsaved}>{children}</span></>;
}
