"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setSureHost, type SureAsk } from "@/lib/sure";
import { AskDialog } from "./AskDialog";

/** 확인 창(lib/sure)이 그려지는 곳. 화면마다 하나(app/layout.tsx). 앞 창이 떠 있는데 또 물으면 앞의 것은 취소한 것으로 본다 */
export function SureHost() {
  const [now, setNow] = useState<{ ask: SureAsk; done: (ok: boolean) => void; n: number } | null>(null);
  const last = useRef<typeof now>(null), yes = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    setSureHost((ask, done) => {
      last.current?.done(false);
      last.current = { ask, done, n: (last.current?.n ?? 0) + 1 };
      setNow(last.current);
    });
    return () => setSureHost(null);
  }, []);
  useEffect(() => { if (now) yes.current?.focus(); }, [now]); // 브라우저 창처럼 Enter 로 바로 답할 수 있게
  if (!now) return null;
  const { ask, n } = now;
  const end = (ok: boolean) => {
    const was = last.current;
    if (!was || was.n !== n) return;
    last.current = null;
    setNow(null);
    was.done(ok);
  };
  const name = ask.yes ?? ask.title;
  return (
    <AskDialog key={n} title={ask.title} busy={false} onClose={() => end(false)} no={name.includes("취소") ? "닫기" : undefined}
      actions={
        // 단추를 연 Enter 를 누르고 있으면 그 되풀이가 이 단추까지 누른다: 처음 누른 것만 받는다
        <button ref={yes} type="button" data-yes className={`btn ${ask.danger ? "danger-fill" : "primary"}`} onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }} onClick={() => end(true)}>{name}</button>
      }>
      {ask.body}
      {ask.text?.split("\n").filter(Boolean).map((t, i) => <p key={i}>{t}</p>)}
    </AskDialog>
  );
}
