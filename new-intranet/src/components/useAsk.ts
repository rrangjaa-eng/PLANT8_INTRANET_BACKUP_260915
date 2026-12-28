"use client";
import { useRef, useState, useTransition } from "react";
import type { Reply } from "@/lib/action";

/** 응답만 끊겼을 때의 안내: 서버는 이미 처리했을 수 있다. 같은 한 번용 표로 다시 보내므로 두 번 만들어지지 않는다 */
const LOST = "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 처리됐으면 한 번만 들어갑니다.";
/** 창이 열릴 때마다, 거절된 뒤마다 새 표. 응답이 끊긴 때와 같은 내용이면 그대로 쓴다 */
const uuid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/** 작은 창(AskDialog)에서 서버 동작을 부르고 답을 기다리는 일. 값은 칸 이름 → 글자, 한 번용 표(_once)는 여기서 붙인다 */
export function useAsk(action: (fd: FormData) => Promise<Reply>, done: (r: Reply) => void) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const once = useRef({ token: "", sent: "" });
  return {
    open, error, busy,
    show: () => { once.current = { token: uuid(), sent: "" }; setError(null); setOpen(true); },
    close: () => { if (!busy) setOpen(false); },
    send: (values: Record<string, string>) => {
      if (busy) return;
      const key = JSON.stringify(values);
      if (once.current.sent && once.current.sent !== key) once.current.token = uuid();
      once.current.sent = key;
      const fd = new FormData();
      for (const [k, v] of Object.entries(values)) fd.set(k, v);
      fd.set("_once", once.current.token);
      setError(null);
      start(async () => {
        let r: Reply | undefined;
        try {
          r = await action(fd);
        } catch {
          return setError(LOST);
        }
        if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중
        if (!r.ok) {
          once.current = { token: uuid(), sent: "" };
          return setError(r.msg);
        }
        setOpen(false);
        done(r);
      });
    },
  };
}
