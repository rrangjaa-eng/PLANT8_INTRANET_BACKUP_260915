"use client";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { tableLocked, watchLock } from "@/lib/rowKeep";

/**
 * 페이먼트 표에서 보낸 저장(일괄 저장·항목 하나 저장·등록·삭제)의 답을 기다리는 동안 표와 저장·항목 추가 단추(data-table-lock)를 잠근다.
 * 그사이 더 적은 것은 저장에 들지 않는데 저장이 끝나면 표가 새로 그려져 사라지고, 다른 저장을 또 보내면 무엇이 저장됐는지 가를 수 없다(lib/rowKeep.ts).
 * inert 로 잠근다: 칸을 disabled 로 바꾸면 보내는 값에서 빠지지만 inert 는 값을 그대로 보낸다.
 */
export function TableLock() {
  const on = useSyncExternalStore(watchLock, tableLocked, () => false);
  useLayoutEffect(() => {
    if (!on) return;
    const at = document.activeElement;
    const parts = document.querySelectorAll<HTMLElement>("[data-table-lock]");
    parts.forEach((el) => (el.inert = true));
    return () => {
      parts.forEach((el) => (el.inert = false));
      // 잠그면 있던 자리를 잃는다: 그 칸이 아직 있으면 돌려놓는다
      if (document.activeElement === document.body && at instanceof HTMLElement && at.isConnected) at.focus({ preventScroll: true });
    };
  }, [on]);
  return on ? <div className="row-toast flash msg table-lock" role="status">저장하고 있습니다. 끝날 때까지 표를 고칠 수 없습니다.</div> : null;
}
