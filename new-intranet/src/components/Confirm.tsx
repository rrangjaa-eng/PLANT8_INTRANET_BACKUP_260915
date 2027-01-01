"use client";
import { useRef, useState } from "react";
import type { Reply } from "@/lib/action";
import { submitForm } from "@/lib/browser";
import { movedAway, staleNotice } from "./FormKeeper";

/** 저장하기 전에 함께 바뀌는 것을 묻는 서버 동작의 답. text: 확인 창의 글(바뀌는 것이 없으면 빈 글), key: 그 내용의 지문 */
export type Asked = Reply & { text?: string; key?: string };
const UNREAD = "바뀌는 내용을 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.";

/**
 * 서버 동작 전에 확인을 받는 버튼 (옛 화면의 confirm 창과 같은 역할)
 * ask: 누르면 먼저 서버에 폼의 값을 보내, 함께 바뀌는 것이 있으면 그 글로 확인받는다. 본 내용의 지문은 _effect 로 함께 보내 저장이 다시 견준다(그사이 달라졌으면 저장하지 않는다).
 *   바뀌는 것이 없으면 message 로 묻고, message 도 없으면 바로 보낸다. when: 폼의 이 칸이 이 값일 때만 묻는다
 */
export function ConfirmButton({
  message, ask, when, className = "btn small", form, name, value, title, ariaLabel, off, children,
}: {
  /** 누를 때 정하는 글이면 함수(그 폼을 받는다). "" 이면 묻지 않고 보낸다 */ message?: string | ((form: HTMLFormElement | null) => string); ask?: (fd: FormData) => Promise<Asked>; when?: [name: string, value: string]; className?: string; form?: string; name?: string; value?: string; title?: string; ariaLabel?: string; /** 지금 누를 수 없음: 서버가 거절할 것을 화면이 이미 안다 */ off?: boolean;
  children: React.ReactNode;
}) {
  /** 확인을 마치고 보내는 중: 옛 브라우저는 단추를 다시 눌러 보낸다(lib/browser.submitForm) */
  const key = useRef<HTMLInputElement>(null), sure = useRef(false), [busy, setBusy] = useState(false);
  const say = (f: HTMLFormElement | null) => (typeof message === "function" ? message(f) : message);
  const look = async (b: HTMLButtonElement, f: HTMLFormElement) => {
    setBusy(true);
    try {
      const r = await ask!(new FormData(f));
      if (!r.ok) return window.alert(r.msg);
      const text = r.text || say(f);
      if (!b.isConnected || (text && !window.confirm(text))) return;
      key.current!.value = r.key ?? "";
      sure.current = true;
      submitForm(f, b);
    } catch (e) {
      if (!movedAway(e)) window.alert(staleNotice(e) || UNREAD);
    } finally {
      sure.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      {ask && <input ref={key} type="hidden" name="_effect" form={form} defaultValue="" />}
      <button
        type="submit"
        form={form}
        disabled={off}
        aria-busy={busy || undefined}
        name={name}
        value={value}
        className={className}
        title={title}
        aria-label={ariaLabel}
        onClick={(e) => {
          if (sure.current) return;
          // 빈 칸·막힌 까닭을 먼저 알린다: 「하시겠습니까?」에 답한 뒤에 거절당하지 않게. 다른 칸 검사와 같이 브라우저가 까닭을 띄운다
          const b = e.currentTarget, f = b.form;
          const bad = !!f && !f.noValidate && !b.formNoValidate && !f.reportValidity();
          if (bad || busy) return e.preventDefault();
          if (ask && f && (!when || new FormData(f).get(when[0]) === when[1])) {
            e.preventDefault();
            void look(b, f);
            return;
          }
          const text = say(f);
          if (text && !window.confirm(text)) e.preventDefault();
        }}
      >
        {children}
      </button>
    </>
  );
}
