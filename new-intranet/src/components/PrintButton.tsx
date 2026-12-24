"use client";
import { useEffect, useState } from "react";
import { holdPage, PRINT_BLOCKED, UNSAVED_ATTR, UNSAVED_EVENT } from "@/lib/unsaved";

/**
 * 인쇄 단추. 저장하지 않은 고침이 있으면 「저장 뒤 인쇄」로 막힌다(lib/unsaved).
 * off: 찍을 것이 없을 때 그 까닭. 주면 단추를 흐리게 하고 까닭을 단추 풍선 글에 보인다(0건 대조표가 빈 표 한 장으로 나갔다)
 */
export function PrintButton({ label = "인쇄", off }: { label?: string; off?: string }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const read = () => setBlocked(document.documentElement.hasAttribute(UNSAVED_ATTR));
    read();
    window.addEventListener(UNSAVED_EVENT, read);
    return () => window.removeEventListener(UNSAVED_EVENT, read);
  }, []);
  return (
    <button type="button" className="btn" disabled={blocked || !!off} title={off ?? (blocked ? PRINT_BLOCKED : undefined)} onClick={() => window.print()}>
      {blocked ? "저장 뒤 인쇄" : label}
    </button>
  );
}

/** 저장 전에 브라우저 인쇄(Ctrl+P)를 하면 인쇄 문서 대신 찍히는 안내. 인쇄 문서(.print-doc)가 있는 화면마다 함께 둔다 */
export function PrintUnsaved() {
  return <p className="print-doc print-unsaved" aria-hidden="true">{PRINT_BLOCKED}</p>;
}

/** 서버가 새 값으로 다시 채워 보낸 화면(저장 전)이라는 표시. 떠 있는 동안 인쇄를 막는다 */
export function UnsavedPage({ when }: { when: boolean }) {
  useEffect(() => (when ? holdPage() : undefined), [when]);
  return null;
}
