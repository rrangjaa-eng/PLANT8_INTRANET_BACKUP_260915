"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { closeDialog, openDialog } from "@/lib/browser";

/**
 * 주소로 여는 작은 창(캘린더의 일정 추가·보기). 저장 폼은 서버가 그리므로 화면 안에 두고, 닫기는 창 안의 닫기 링크([data-close])를 누르는 것 하나다:
 * Esc·바깥 누르기도 그 링크를 눌러 적던 내용이 있으면 「떠날까요」(InputGuard)를 묻는다. 저장을 보내는 동안에는 닫지 않는다.
 */
export function CalDialog({ title, children }: { title: string; children: ReactNode }) {
  const dlg = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = dlg.current, from = document.activeElement as HTMLElement | null;
    openDialog(d);
    return () => {
      closeDialog(d);
      if (from?.isConnected) from.focus(); // 닫으면 누르던 자리로: 창이 화면에서 통째로 빠져 브라우저가 되돌리지 못한다
    };
  }, []);
  const shut = () => {
    const d = dlg.current;
    if (d && !d.querySelector("form[data-busy]")) d.querySelector<HTMLElement>("a[data-close]")?.click();
  };
  return (
    <dialog
      ref={dlg}
      className="ask-dialog cal-dialog noprint"
      aria-label={title}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); shut(); } }}
      // Esc 를 거푸 누르면 브라우저가 묻지 않고 닫는다: 화면이 아직 이 창이면 다시 열고 닫기 링크로 닫는다
      onClose={(e) => { if (e.target === e.currentTarget && !e.currentTarget.hasAttribute("open")) { openDialog(e.currentTarget); shut(); } }}
      onClick={(e) => { if (e.target === e.currentTarget) shut(); }}
    >
      <div className="ask-body">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
