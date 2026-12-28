"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { copyLine, moveLine } from "@/app/(app)/projects/lineActions";
import type { Reply } from "@/lib/action";
import { newOnceToken } from "@/lib/onceToken";


/** 항목 하나에 바로 하는 일(옮기기·복사). 화면을 옮기지 않으므로 다른 항목에 적던 내용이 남는다 */
function useRowAct() {
  const router = useRouter();
  const [note, setNote] = useState<Reply | null>(null);
  const [busy, start] = useTransition();
  const run = (act: () => Promise<Reply>, after?: (r: Reply) => void) => {
    if (busy) return;
    setNote(null);
    start(async () => {
      let r: Reply | undefined;
      try {
        r = await act();
      } catch {
        return setNote({ ok: false, msg: "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요." });
      }
      if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중
      after?.(r);
      if (r.msg) setNote(r);
      if (r.ok) window.dispatchEvent(new Event("p8:saved"));
      router.refresh();
    });
  };
  const toast = note && (
    <span className={`row-toast flash ${note.ok ? "msg" : "error"}`} role={note.ok ? "status" : "alert"}>
      {note.msg}
      <button type="button" className="row-toast-x" onClick={() => setNote(null)} aria-label="안내 닫기">×</button>
    </span>
  );
  return { busy, run, toast };
}

/** 항목을 한 칸 위·아래로. 바꾼 순서는 견적서·완료보고서 화면과 인쇄에도 그대로 쓰인다 */
export function LineMove({ pro, num, label, first, last }: { pro: number; num: number; label: string; first: boolean; last: boolean }) {
  const { busy, run, toast } = useRowAct();
  const up = useRef<HTMLButtonElement>(null), down = useRef<HTMLButtonElement>(null);
  const back = useRef<-1 | 1 | 0>(0);
  // 줄이 옮겨지면 초점이 풀린다: 누른 단추로 되돌려 이어서 누를 수 있게 한다(맨 끝에 닿았으면 반대쪽 단추)
  useEffect(() => {
    if (busy || !back.current) return;
    const [a, b] = back.current < 0 ? [up.current, down.current] : [down.current, up.current];
    back.current = 0;
    // 기다리는 동안 다른 칸으로 옮겨 적고 있으면 그 커서를 빼앗지 않는다: 초점이 풀렸을 때만 되돌린다
    if (document.activeElement && document.activeElement !== document.body) return;
    (a?.disabled ? b : a)?.focus({ preventScroll: true });
  }, [busy]);
  const go = (by: -1 | 1) => () => {
    back.current = by;
    run(() => moveLine({ pro_num: pro, num, by }));
  };
  return (
    <span className="line-move">
      <button ref={up} type="button" onClick={go(-1)} disabled={first || busy} aria-label={`${label} 항목 위로`} title="위로">▲</button>
      <button ref={down} type="button" onClick={go(1)} disabled={last || busy} aria-label={`${label} 항목 아래로`} title="아래로">▼</button>
      {toast}
    </span>
  );
}

/** 저장된 내용 그대로 바로 아래에 복사 */
export function LineCopy({ pro, num, label }: { pro: number; num: number; label: string }) {
  const { busy, run, toast } = useRowAct();
  // 응답이 끊기면 같은 표로 다시 보내 두 번 복사되지 않게 하고, 답을 받으면 새 표로 바꾼다
  const once = useRef("");
  return (
    <>
      <button type="button" className="btn small" disabled={busy} aria-label={`${label} 항목 복사`} title="저장된 내용 그대로 바로 아래에 복사합니다"
        onClick={() => { once.current ||= newOnceToken(); run(() => copyLine({ pro_num: pro, num, once: once.current }), () => { once.current = ""; }); }}>
        {busy ? "복사 중" : "복사"}
      </button>
      {toast}
    </>
  );
}
