"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Reply } from "@/lib/action";
import { saveLabel } from "@/lib/canDo";
import { clearBad, markBad } from "./fieldNote";
import { nextToast, NO_TOAST, type Toast } from "@/lib/lineNotes";
import { asking, movedAway, staleNotice } from "./FormKeeper";
import { useNoticeLife } from "./useNoticeLife";
import { useUnsavedCount } from "./unsavedRows";

/**
 * 실행가 화면의 결과 안내는 모두 여기 하나에 뜬다(항목 이동·수정·등록·한 번에 더할 수 있는 수).
 * 예전엔 줄마다 안내를 따로 들고 같은 자리에 띄워, 앞 안내가 뒤 안내를 가리거나 줄이 화면에서 빠지면 거절 까닭까지 함께 사라졌다.
 * 적던 줄이 화면에서 빠졌을 때 남기는 글은 모든 화면이 함께 쓰는 leftOver 가 맡는다.
 * 화면 아래 자리(dock)에 선택 합계(PickSum)와 세로로 쌓이고, 문서 안에 자리를 차지하므로 맨 아래 단추를 가리지 않는다.
 */
/** home: 맨 아래 단추 줄의 「일괄 저장」 자리가 화면에 보이는가 */
type State = { toast: Toast; flying: number; home: boolean };
const START: State = { toast: NO_TOAST, flying: 0, home: false };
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
 * 줄에서 바로 하는 저장(이동·수정·등록) 하나를 보낸다. 화면을 옮기지 않으므로 다른 줄에 적던 내용이 남는다.
 * 로그인이 풀렸거나 프로젝트가 지워졌으면 다른 화면으로 옮겨 간다: 적던 것은 FormKeeper 가 되채우거나 글로 남긴다.
 * job: 어느 일인가. 답이 끊긴 뒤 같은 일의 답을 받아야 저장된 것을 안다(FormKeeper.asking).
 * who: 응답이 끊겼을 때 어느 항목인지 안내 앞에 적을 이름(등록된 항목의 거절에는 서버가 이름을 적는다. 새 항목의 거절에는 say 로 적는다).
 * row: 그 줄. 거절에 틀린 칸이 있으면 그 줄의 칸에 표시하고 첫 칸으로 간다.
 * 거절만으로는 화면을 새로 받지 않는다. 새로 받아야 하는 거절은 서버가 stale 로 알린다.
 */
export function useRowAct() {
  const router = useRouter();
  const [busy, start] = useTransition();
  /** 틀린 칸을 표시하는 일. 보내는 동안 줄이 잠겨(inert) 초점을 옮길 수 없으므로, 풀린 화면이 그려진 다음 한다 */
  const marks = useRef<(() => void) | null>(null);
  useEffect(() => {
    const mark = marks.current;
    if (busy || !mark) return;
    marks.current = null;
    setTimeout(mark);
  }, [busy]);
  const run = (act: () => Promise<Reply>, o: { job: string; done?: (r: Reply) => void; /** 답을 받지 못했다: 서버에는 저장됐을 수 있다 */ lost?: () => void; say?: (r: Reply) => Parameters<typeof tell>[0]; rest?: boolean; who?: string; row?: () => Element | null | undefined }) => {
    if (busy) return;
    hush();
    clearBad();
    set({ flying: state.flying + 1 });
    start(async () => {
      let r: Reply | undefined;
      try {
        r = await asking(act, o.job);
      } catch (e) {
        if (movedAway(e)) return;
        o.lost?.();
        return tell({ ok: false, msg: staleNotice(e) || (o.who ?? "") + "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 저장됐어도 두 번 저장되지 않습니다." });
      } finally {
        set({ flying: Math.max(0, state.flying - 1) });
      }
      if (!r) return;
      tell(o.say?.(r) ?? r, o.rest);
      // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
      if (r.ok) window.dispatchEvent(new Event("p8:saved"));
      o.done?.(r);
      const bad = r.ok ? undefined : r.bad;
      if (bad) marks.current = () => {
        const tr = o.row?.(), at = document.activeElement;
        markBad(tr?.querySelectorAll("input, select, textarea") ?? [], bad, !at || at === document.body || !!tr?.contains(at));
      };
      if (r.ok || r.stale) router.refresh();
    });
  };
  return { busy, run };
}

/**
 * 「일괄 저장」 단추. 줄 하나를 저장·등록하는 동안에는 막는다: 같은 새 항목이 두 길로 두 번 등록되던 것. 저장할 항목이 없어도 막고, 있으면 그 수를 함께 적는다.
 * 저장하지 않은 항목이 있는데 맨 아래 단추 줄이 화면 밖이면 화면 아래 자리(dock)에 붙어 다니고, 단추 줄에는 빈 자리만 남긴다: 항목이 많으면 저장하러 끝까지 내려가야 했다.
 * 단추 줄이 보이면 옮기지 않는다: 바로 위로 조금 옮겨 가며 빈 구멍만 남겼다.
 * reopens: 저장하면 팀장 승인이 풀리는가(canDo.saveReopens)
 */
export function BulkSave({ form, reopens, dock }: { form: string; reopens: boolean; dock?: boolean }) {
  const busy = use((s) => s.flying > 0);
  const home = use((s) => s.home);
  const n = useUnsavedCount();
  const [seat, setSeat] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (dock || !seat) return;
    // 아래 자리의 단추가 사라지면 문서가 그만큼 짧아져 이 자리가 위로 온다: 보였다 안 보였다를 되풀이하지 않는다
    const tabs = document.querySelector<HTMLElement>(".tabbar")?.offsetHeight ?? 0; // 휴대폰 아래쪽 메뉴에 가린 것은 보이는 것이 아니다
    const seen = new IntersectionObserver((es) => set({ home: es[es.length - 1].intersectionRatio > 0.9 }), { threshold: [0, 0.9, 1], rootMargin: `0px 0px -${tabs}px 0px` });
    seen.observe(seat);
    return () => seen.disconnect();
  }, [dock, seat]);
  const label = saveLabel(reopens, n ? `일괄 저장 ${n}건` : "일괄 저장");
  const away = n > 0 && !home;
  if (dock ? !away : away) return dock ? null : <span ref={setSeat} className="btn primary bulk-save seat" aria-hidden="true">{label}</span>;
  const btn = <button ref={dock ? undefined : setSeat} className="btn primary bulk-save" type="submit" form={form} disabled={busy || !n} title="표에서 수정한 항목과 새로 입력한 항목을 모두 저장합니다">{label}</button>;
  return dock ? <div className="dock-save">{btn}</div> : btn;
}

/** 화면 아래 자리. reopen: 닫을 때까지 남길 안내 문장(팀장 승인을 풂). children: 「일괄 저장」과 선택 합계 */
export function RowToasts({ reopen, children }: { reopen: string; children?: React.ReactNode }) {
  const toast = use((s) => s.toast);
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    must = reopen;
    return () => set({ ...START, home: state.home });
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

  // 잘된 결과 한 줄은 잠시 뒤 스스로 사라진다(다른 완료 안내와 같은 규칙). 오류와 꼭 볼 안내는 닫을 때까지 남는다.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useNoticeLife(box, toast.ok ? toast.msg : "", toast, () => hush());

  const line = toast.quiet ? "" : toast.msg;
  return (
    <div className="line-dock" ref={dock}>
      <span className="sr" role="status">{toast.quiet ? toast.msg : ""}</span>
      <div aria-live="polite">
        {(line || toast.notes.length > 0) && (
          <div ref={setBox} className={`row-toast flash ${toast.ok || !line ? "msg" : "error"}`} role={toast.ok || !line ? undefined : "alert"}>
            <span>
              {line}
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
