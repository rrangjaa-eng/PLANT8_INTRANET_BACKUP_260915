import { ConfirmButton, type Asked } from "./Confirm";

/** 삭제는 옛 인트라넷처럼 작은 휴지통 표시만. 누르면 확인을 받는다. */
export function DelButton({ message, ask, form, label = false, what, off }: { message: string | (() => string); /** 함께 바뀌는 것을 먼저 묻는 서버 동작(ConfirmButton) */ ask?: (fd: FormData) => Promise<Asked>; form?: string; label?: boolean; /** 무엇을 지우는 단추인지 (화면 읽기 프로그램용: 「홍길동 삭제」) */ what?: string; /** 쓰이는 곳이 있어 지울 수 없음(서버와 같은 규칙으로 센 것) */ off?: boolean }) {
  return (
    <ConfirmButton message={message} ask={ask} className="del" form={form} off={off} title="삭제" danger ariaLabel={what ? `${what} 삭제` : undefined}>
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M6 2h4l.5 1H13v1.3H3V3h2.5L6 2zm-2 3.3h8l-.6 8.2c0 .3-.3.5-.6.5H5.2c-.3 0-.6-.2-.6-.5L4 5.3zm2.2 1.4.3 5.6h1l-.2-5.6H6.2zm2.6 0-.2 5.6h1l.3-5.6H8.8z" fill="currentColor" />
      </svg>
      <span className={label ? undefined : "sr"}>삭제</span>
    </ConfirmButton>
  );
}
