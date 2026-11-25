import { ConfirmButton } from "./Confirm";

/** 삭제는 옛 인트라넷처럼 작은 휴지통 표시만 (사용자 결정 2026-11-25). 누르면 확인을 받는다. */
export function DelButton({ message, form, label = false }: { message: string; form?: string; label?: boolean }) {
  return (
    <ConfirmButton message={message} className="del" form={form} title="삭제">
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M6 2h4l.5 1H13v1.3H3V3h2.5L6 2zm-2 3.3h8l-.6 8.2c0 .3-.3.5-.6.5H5.2c-.3 0-.6-.2-.6-.5L4 5.3zm2.2 1.4.3 5.6h1l-.2-5.6H6.2zm2.6 0-.2 5.6h1l.3-5.6H8.8z" fill="currentColor" />
      </svg>
      <span className={label ? undefined : "sr"}>삭제</span>
    </ConfirmButton>
  );
}
