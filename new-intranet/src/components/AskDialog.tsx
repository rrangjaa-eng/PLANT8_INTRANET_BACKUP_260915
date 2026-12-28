"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 몇 가지만 적어 바로 처리하는 작은 창. 브라우저 대화창(dialog, showModal)이라 초점이 창 안으로 가고, 뒤 화면은 눌리지 않으며,
 * Esc·바깥 누르기로 닫히고, 닫으면 초점이 연 단추로 돌아온다.
 * 몸(body) 바로 아래에 그린다: 적던 폼 안에서 열어도 그 폼의 칸이 되지 않아(폼 전송·떠날까요 보호와 섞이지 않음) 적던 내용이 그대로다.
 * 처리하는 동안(busy)은 닫히지 않는다.
 */
export function AskDialog({ title, busy, error, onClose, children, actions }: {
  title: string; busy: boolean; error?: string | null; onClose: () => void; children: ReactNode; actions: ReactNode;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dlg.current;
    if (d && !d.open) d.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dlg}
      className="ask-dialog noprint"
      aria-label={title}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="ask-body">
        <h2>{title}</h2>
        {children}
        {error && <p className="flash error" role="alert">{error}</p>}
        <div className="actions">{actions}<button type="button" className="btn" disabled={busy} onClick={onClose}>취소</button></div>
      </div>
    </dialog>,
    document.body,
  );
}
