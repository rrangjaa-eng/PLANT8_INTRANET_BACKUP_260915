"use client";
/** 서버 동작 전에 확인을 받는 버튼 (옛 화면의 confirm 창과 같은 역할) */
export function ConfirmButton({
  message, className = "btn small", form, name, value, title, formAction, formNoValidate, children,
}: {
  message: string; className?: string; form?: string; name?: string; value?: string; title?: string;
  /** 같은 폼 안에서 다른 서버 동작으로 보낼 때 (예: 프로젝트 수정 화면의 「내년으로 이월」) */
  formAction?: (fd: FormData) => void | Promise<void>; formNoValidate?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      form={form}
      name={name}
      value={value}
      formAction={formAction}
      formNoValidate={formNoValidate}
      className={className}
      title={title}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
