"use client";
/** 서버 동작 전에 확인을 받는 버튼 (옛 화면의 confirm 창과 같은 역할) */
export function ConfirmButton({
  message, className = "btn small", form, name, value, title, ariaLabel, children,
}: {
  message: string; className?: string; form?: string; name?: string; value?: string; title?: string; ariaLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      form={form}
      name={name}
      value={value}
      className={className}
      title={title}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
