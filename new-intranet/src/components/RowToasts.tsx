"use client";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Reply } from "@/lib/action";
import { nextToast, NO_TOAST, type Toast } from "@/lib/lineNotes";
import { asking, movedAway, staleNotice, tellOwn } from "./FormKeeper";
import { rowAt } from "./rowArrival";

/**
 * 실행가 화면의 결과 안내는 모두 여기 하나에 뜬다(항목 이동·복사·수정·등록·한 번에 더할 수 있는 수).
 * 예전엔 줄마다 안내를 따로 들고 같은 자리에 띄워, 앞 안내가 뒤 안내를 가리거나 줄이 화면에서 빠지면 거절 까닭까지 함께 사라졌다.
 * 적던 줄이 화면에서 빠졌을 때 남기는 글은 모든 화면이 함께 쓰는 leftOver 가 맡는다.
 * 화면 아래 자리(dock)에 선택 합계(PickSum)와 세로로 쌓이고, 문서 안에 자리를 차지하므로 맨 아래 단추를 가리지 않는다.
 */
type State = { toast: Toast; flying: number };
const START: State = { toast: NO_TOAST, flying: 0 };
let state = START;
let must = "";
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
const use = <T,>(pick: (s: State) => T) => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => pick(state), () => pick(START));

export const tell = (r: Parameters<typeof nextToast>[1], rest = false) => set({ toast: nextToast(state.toast, r, must, rest) });
/** 결과 한 줄을 치운다(꼭 볼 안내는 남는다). only 를 주면 그 말일 때만 */
export const hush = (only?: string) => { if (only === undefined || state.toast.msg === only) set({ toast: { ...NO_TOAST, notes: state.toast.notes } }); };

/** 안내 앞에 적은 새 항목의 이름(「새 2번째 항목: 」)이 바뀌었으면 따라 고치고, 그 항목이 빠졌으면(to 가 null) 그 안내를 치운다 */
export const renameToast = (from: string, to: string | null) => {
  const { toast } = state;
  if (!toast.msg.startsWith(from)) return;
  if (to === null) hush();
  else set({ toast: { ...toast, msg: to + toast.msg.slice(from.length) } });
};

/**
 * 줄에서 바로 하는 저장(이동·복사·수정·등록) 하나를 보낸다. 화면을 옮기지 않으므로 다른 줄에 적던 내용이 남는다.
 * 로그인이 풀렸거나 프로젝트가 지워졌으면 다른 화면으로 옮겨 간다: 적던 것은 FormKeeper 가 되채우거나 글로 남긴다.
 * job: 어느 일인가. 답이 끊긴 뒤 같은 일의 답을 받아야 저장된 것을 안다(FormKeeper.asking).
 * who: 응답이 끊겼을 때 어느 항목인지 안내 앞에 적을 이름(등록된 항목의 거절에는 서버가 이름을 적는다. 새 항목의 거절에는 say 로 적는다).
 * 거절만으로는 화면을 새로 받지 않는다. 새로 받아야 하는 거절은 서버가 stale 로 알린다.
 */
export function useRowAct() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const run = (act: () => Promise<Reply>, o: { job: string; done?: (r: Reply) => void; say?: (r: Reply) => Parameters<typeof tell>[0]; rest?: boolean; who?: string }) => {
    if (busy) return;
    hush();
    set({ flying: state.flying + 1 });
    start(async () => {
      let r: Reply | undefined;
      try {
        r = await asking(act, o.job);
      } catch (e) {
        if (movedAway(e)) return;
        return tell({ ok: false, msg: staleNotice(e) || (o.who ?? "") + "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 저장됐어도 두 번 저장되지 않습니다." });
      } finally {
        set({ flying: Math.max(0, state.flying - 1) });
      }
      if (!r) return;
      tell(o.say?.(r) ?? r, o.rest);
      // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
      if (r.ok) window.dispatchEvent(new Event("p8:saved"));
      o.done?.(r);
      if (!tellOwn(r.own) && (r.ok || r.stale)) router.refresh(); // 알렸으면 PopBridge 가 새로 읽는다
    });
  };
  return { busy, run };
}

/** 「일괄 저장」 단추. 줄 하나를 저장·등록하는 동안에는 막는다: 같은 새 항목이 두 길로 두 번 등록되던 것 */
export function BulkSave({ form }: { form: string }) {
  const busy = use((s) => s.flying > 0);
  return <button className="btn primary" type="submit" form={form} disabled={busy} title="표에서 고친 항목과 새로 적은 항목을 모두 저장합니다">일괄 저장</button>;
}

/** 화면 아래 자리. reopen: 닫을 때까지 남길 안내 문장(팀장 승인을 풂). children: 선택 합계 */
export function RowToasts({ reopen, children }: { reopen: string; children?: React.ReactNode }) {
  const toast = use((s) => s.toast);
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    must = reopen;
    return () => set(START);
  }, [reopen]);

  useEffect(() => {
    // 폼으로 보내는 저장의 결과는 표 위 안내로 나온다. 앞 결과를 남겨 두지 않는다
    const sent = () => hush();
    // 아래 자리의 높이만큼, 키보드로 옮겨 간 칸이 가려지지 않게(CSS scroll-padding) 하고 다른 안내(.toasts)를 그 위로 올린다
    const html = document.documentElement;
    const size = new ResizeObserver(() => html.style.setProperty("--dock-h", `${dock.current?.offsetHeight ?? 0}px`));
    if (dock.current) size.observe(dock.current);
    window.addEventListener("submit", sent, true);
    return () => {
      size.disconnect();
      html.style.removeProperty("--dock-h");
      window.removeEventListener("submit", sent, true);
    };
  }, []);

  // 잘된 결과 한 줄은 잠시 뒤 스스로 사라진다. 오류와 꼭 볼 안내는 닫을 때까지 남는다
  useEffect(() => {
    if (!toast.ok || !toast.msg) return;
    const { href } = toast;
    let t: ReturnType<typeof setTimeout>;
    // 링크가 가리키는 줄이 아직 화면에 없으면(새 내용을 받는 중) 링크를 치우지 않고 더 기다린다
    // 휴대폰 「전체」 메뉴 같은 대화창이 열려 있으면 안내가 그 뒤에 가려 있다: 닫힌 뒤부터 다시 잰다
    const hidden = () => (href && !rowAt(href)) || document.querySelector("dialog[open]");
    const wait = () => {
      clearTimeout(t);
      t = setTimeout(() => (hidden() ? wait() : hush()), toast.msg.length > 20 || href ? 12000 : 2500);
    };
    wait();
    document.addEventListener("close", wait, true); // 대화창의 close 는 위로 올라오지 않아 내려가는 길에서 듣는다
    return () => {
      clearTimeout(t);
      document.removeEventListener("close", wait, true);
    };
  }, [toast]);

  const line = toast.quiet ? "" : toast.msg;
  return (
    <div className="line-dock" ref={dock}>
      <span className="sr" role="status">{toast.quiet ? toast.msg : ""}</span>
      <div aria-live="polite">
        {(line || toast.notes.length > 0) && (
          <div className={`row-toast flash ${toast.ok || !line ? "msg" : "error"}`} role={toast.ok || !line ? undefined : "alert"}>
            <span>
              {line}
              {line && toast.href && <> <a href={toast.href}>복사한 항목 보기</a></>}
              {toast.notes.map((n) => <span key={n} className="row-toast-note">{n}</span>)}
            </span>
            <button type="button" className="row-toast-x" onClick={() => set({ toast: NO_TOAST })} aria-label="안내 닫기">×</button>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
