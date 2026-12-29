"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { closeDialog, openDialog } from "@/lib/browser";

/**
 * 몇 가지만 적어 바로 처리하는 작은 창. 브라우저 대화창(dialog, showModal)이라 초점이 창 안으로 가고, 뒤 화면은 눌리지 않으며,
 * Esc·바깥 누르기로 닫히고, 닫으면 초점이 연 단추로 돌아온다.
 * 몸(body) 바로 아래에 그린다: 적던 폼 안에서 열어도 그 폼의 칸이 되지 않아(폼 전송·떠날까요 보호와 섞이지 않음) 적던 내용이 그대로다.
 * 초점은 브라우저가 dialog.close() 때 돌려주므로, 어떤 길로 닫히든(취소·바깥·성공) 창이 지워지기 앞에 여기서 close 한다.
 * 처리하는 동안(busy)은 닫히지 않고 칸도 잠긴다: 보낸 뒤 고친 값은 저장되지 않는데 화면에만 남아 저장된 것으로 보였다.
 */
export function AskDialog({ title, busy, error, onClose, children, actions }: {
  title: string; busy: boolean; error?: string | null; onClose: () => void; children: ReactNode; actions: ReactNode;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = dlg.current;
    if (!d) return;
    openDialog(d);
    return () => closeDialog(d);
  }, []);
  // 처리하느라 잠갔던 칸이 다시 열리면(거절·끊김) 초점을 창 안으로 돌려놓는다
  useEffect(() => {
    const d = dlg.current;
    if (!busy && error && d && (!d.contains(document.activeElement) || d === document.activeElement)) d.querySelector<HTMLElement>("fieldset :is(input, select, textarea)")?.focus();
  }, [busy, error]);
  return createPortal(
    <dialog
      ref={dlg}
      className="ask-dialog noprint"
      aria-label={title}
      aria-busy={busy}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClose={(e) => { if (!e.currentTarget.hasAttribute("open")) onClose(); }} // 닫힘 알림은 늦게 온다: 그사이 다시 열렸으면 앞 것의 알림이다
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="ask-body">
        <h2>{title}</h2>
        <fieldset className="ask-lock" disabled={busy}>{children}</fieldset>
        {error && <p className="flash error" role="alert">{error}</p>}
        <div className="actions">{actions}<button type="button" className="btn" disabled={busy} onClick={onClose}>취소</button></div>
      </div>
    </dialog>,
    document.body,
  );
}
