"use client";
import { useState, useTransition } from "react";
import type { Reply } from "@/lib/action";
import { keepBefore, leaving } from "./keepDirect";
import { sendDone, sendToken } from "./sendOnce";
import { readTab, whoNow, writeTab } from "./tabStore";

/** 응답만 끊겼을 때의 안내: 서버는 이미 처리했을 수 있다. 같은 한 번용 표로 다시 보내므로 두 번 만들어지지 않는다 */
const LOST = "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 처리됐으면 한 번만 들어갑니다.";

type Values = Record<string, string>;
/** 답을 받지 못한 전송의 내용(끊김, 로그인 만료). 창을 다시 열면 채운다 */
type Draft = { kind: string; values: Values; who: string; at: number };
const DRAFT = "p8ask";
const DRAFT_AGE = 2 * 60 * 60 * 1000;
function draftOf(kind: string): Values | null {
  const d = readTab(DRAFT) as Draft | null;
  return d && d.kind === kind && d.who === whoNow() && Date.now() - d.at < DRAFT_AGE ? d.values : null;
}

/**
 * 작은 창(AskDialog)에서 서버 동작을 부르고 답을 기다리는 일. 값은 칸 이름 → 글자, 한 번용 표(_once)는 여기서 붙인다.
 * kind: 어떤 일인가(원본이 있으면 그 번호까지). 답을 못 받은 전송은 창을 닫거나 화면을 떠났다 와도 kind 로 이어진다:
 * 같은 내용이면 같은 표를 쓰고(sendOnce), show 가 적었던 값을 돌려준다.
 */
export function useAsk<R extends Reply>(kind: string, action: (fd: FormData) => Promise<R>, done: (r: R) => void, refused?: (r: R) => void) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return {
    open, error, busy,
    /** 창을 연다. 답을 못 받은 전송이 있으면 그 값을 돌려준다 */
    show: (): Values | null => { setError(null); setOpen(true); return draftOf(kind); },
    close: () => { if (!busy) setOpen(false); },
    send: (values: Values) => {
      if (busy) return;
      const fd = new FormData();
      for (const [k, v] of Object.entries(values)) fd.set(k, v);
      fd.set("_once", sendToken(kind, JSON.stringify(values)));
      setError(null);
      writeTab(DRAFT, { kind, values, who: whoNow(), at: Date.now() } satisfies Draft);
      const answered = keepBefore();
      start(async () => {
        let r: R | undefined;
        try {
          r = await action(fd);
        } catch (e) {
          if (leaving(e)) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중: 보관한 것을 두고 간다
          answered();
          return setError(LOST);
        }
        if (!r) return;
        answered();
        writeTab(DRAFT, null);
        if (!r.ok) {
          setError(r.msg);
          return refused?.(r);
        }
        sendDone(kind);
        setOpen(false);
        done(r);
      });
    },
  };
}
