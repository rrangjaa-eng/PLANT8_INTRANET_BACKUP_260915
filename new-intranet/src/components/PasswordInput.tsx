"use client";
import { useEffect, useRef, useState } from "react";

/** 비밀번호 칸과 「보기」 단추. 적은 비밀번호를 눈으로 확인한다. 보낼 때 다시 가린다(브라우저가 일반 글자 칸으로 기억하지 않게, 화면에 남지 않게) */
export function PasswordInput({ id, name }: { id: string; name: string }) {
  const [show, setShow] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = box.current?.form;
    const hide = () => setShow(false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);
  return (
    // data-keep-own: 입력 보관(FormKeeper)이 이 칸을 적어 두지 않는다. 「보기」로 글자 칸이 된 동안에도 비밀번호가 브라우저 보관함에 남지 않게
    <span className="pass-box" data-keep-own="">
      <input ref={box} id={id} name={name} type={show ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} required />
      <button type="button" className="pass-show" aria-pressed={show} aria-controls={id} aria-label="비밀번호 보기" onClick={() => setShow((v) => !v)}>{show ? "숨기기" : "보기"}</button>
    </span>
  );
}
