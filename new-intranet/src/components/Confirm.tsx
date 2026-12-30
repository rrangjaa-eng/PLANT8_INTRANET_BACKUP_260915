"use client";
/** 서버 동작 전에 확인을 받는 버튼 (옛 화면의 confirm 창과 같은 역할) */
export function ConfirmButton({
  message, className = "btn small", form, name, value, title, ariaLabel, off, children,
}: {
  message: string | (() => string); className?: string; form?: string; name?: string; value?: string; title?: string; ariaLabel?: string; /** 지금 누를 수 없음: 서버가 거절할 것을 화면이 이미 안다 */ off?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      form={form}
      disabled={off}
      name={name}
      value={value}
      className={className}
      title={title}
      aria-label={ariaLabel}
      onClick={(e) => {
        // 빈 칸·막힌 까닭을 먼저 알린다: 「하시겠습니까?」에 답한 뒤에 거절당하지 않게. 다른 칸 검사와 같이 브라우저가 까닭을 띄운다
        const b = e.currentTarget, f = b.form;
        const bad = !!f && !f.noValidate && !b.formNoValidate && !f.reportValidity();
        if (bad || !window.confirm(typeof message === "string" ? message : message())) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
