"use client";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Reply } from "@/lib/action";
import { nextToast, NO_TOAST, type Toast } from "@/lib/lineNotes";
import { keepBefore } from "./keepDirect";
import { REFILLED } from "./ActionForm";
import { FORM_SAVED } from "./keepGroup";

/**
 * 실행가 화면의 결과 안내는 모두 여기 하나에 뜬다(항목 이동·복사·수정·등록·한 번에 더할 수 있는 수).
 * 예전엔 줄마다 안내를 따로 들고 같은 자리에 띄워, 앞 안내가 뒤 안내를 가리거나 줄이 화면에서 빠지면 거절 까닭까지 함께 사라졌다.
 * 화면 아래 자리(dock)에 선택 합계(PickSum)와 세로로 쌓이고, 문서 안에 자리를 차지하므로 맨 아래 단추를 가리지 않는다.
 */
type Lost = { key: string; label: string; text: string; bulk: boolean };
type State = { toast: Toast; lost: Lost[]; flying: number };
const START: State = { toast: NO_TOAST, lost: [], flying: 0 };
let state = START;
/** 지금 떠 있는 실행가 화면의 프로젝트 번호. 화면을 떠나면 null */
let shown: number | null = null;
let must = "";
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
const use = <T,>(pick: (s: State) => T) => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => pick(state), () => pick(START));

export const tell = (r: Parameters<typeof nextToast>[1], rest = false) => set({ toast: nextToast(state.toast, r, must, rest) });
/** 결과 한 줄을 치운다(꼭 볼 안내는 남는다). only 를 주면 그 말일 때만 */
export const hush = (only?: string) => { if (only === undefined || state.toast.msg === only) set({ toast: { ...NO_TOAST, notes: state.toast.notes } }); };

const bulkBusy = (form: string) => document.getElementById(form)?.dataset.busy === "1";
/**
 * 적던 줄이 화면을 새로 받으면서 빠질 때 부른다(「안 올린 것만」에서 페이먼트가 생김, 다른 사람이 승인·삭제). 적던 내용을 아래 자리에 남긴다.
 * 화면 전체를 떠나는 것이면(shown 이 다름) 남기지 않는다: 떠나기 전에 이미 물었다.
 */
export function lostRow(pro: number, form: string, x: Omit<Lost, "bulk">) {
  const bulk = bulkBusy(form);
  queueMicrotask(() => {
    if (shown === pro && x.text && !dropped.has(x.key)) set({ lost: [...state.lost.filter((o) => o.key !== x.key), { ...x, bulk }] });
  });
}
/** 내가 삭제를 누른 줄: 적던 내용을 남길 까닭이 없다 */
const dropped = new Set<string>();

/**
 * 로그인이 풀려 로그인 화면으로 옮겨 가는 중인가. Next 는 서버가 다른 화면으로 보내면 답 대신 이 오류를 던진다(화면은 이미 옮겨 간다).
 * 연결이 끊긴 것으로 잘못 보면 보관한 내용을 치워, 다시 로그인해도 적던 것이 돌아오지 않는다.
 */
const leaving = (e: unknown) => String((e as { digest?: unknown } | null)?.digest ?? "").startsWith("NEXT_REDIRECT");

/**
 * 줄에서 바로 하는 저장(이동·복사·수정·등록) 하나를 보낸다. 화면을 옮기지 않으므로 다른 줄에 적던 내용이 남는다.
 * 로그인이 풀렸으면 로그인 화면으로 옮겨 가므로, 보내기 전에 적던 내용을 보관한다(keepBefore).
 * 거절만으로는 화면을 새로 받지 않는다. 새로 받아야 하는 거절은 서버가 stale 로 알린다.
 */
export function useRowAct() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const run = (act: () => Promise<Reply>, o: { done?: (r: Reply) => void; say?: (r: Reply) => Parameters<typeof tell>[0]; rest?: boolean } = {}) => {
    if (busy) return;
    hush();
    const back = keepBefore();
    set({ flying: state.flying + 1 });
    start(async () => {
      let r: Reply | undefined;
      try {
        r = await act();
      } catch (e) {
        if (leaving(e)) return;
        back();
        return tell({ ok: false, msg: "응답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 저장됐어도 두 번 저장되지 않습니다." });
      } finally {
        set({ flying: Math.max(0, state.flying - 1) });
      }
      if (!r) return; // 로그인이 풀려 로그인 화면으로 옮겨 가는 중: 보관한 것을 그대로 둔다
      back();
      tell(o.say?.(r) ?? r, o.rest);
      // 화면에 남아 있던 이전 안내(「삭제했습니다」·빨간 오류)를 치운다
      if (r.ok) window.dispatchEvent(new Event("p8:saved"));
      o.done?.(r);
      if (r.ok || r.stale) router.refresh();
    });
  };
  return { busy, run };
}

/** 「일괄 저장」 단추. 줄 하나를 저장·등록하는 동안에는 막는다: 같은 새 항목이 두 길로 두 번 등록되던 것 */
export function BulkSave({ form }: { form: string }) {
  const busy = use((s) => s.flying > 0);
  return <button className="btn primary" type="submit" form={form} disabled={busy} title="표에서 고친 항목과 새로 적은 항목을 모두 저장합니다">일괄 저장</button>;
}

/** 화면 아래 자리. reopen: 닫을 때까지 남길 안내 문장(팀장 승인을 풂). bulk·table: 일괄 저장 폼과 표를 감싼 폼의 id. children: 선택 합계 */
export function RowToasts({ pro, reopen, bulk, table, children }: { pro: number; reopen: string; bulk: string; table: string; children?: React.ReactNode }) {
  const toast = use((s) => s.toast), lost = use((s) => s.lost);
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    shown = pro;
    must = reopen;
    return () => { shown = null; dropped.clear(); set(START); };
  }, [pro, reopen]);

  useEffect(() => {
    const form = document.getElementById(bulk), tbl = document.getElementById(table);
    // 일괄 저장이 가는 동안 표를 잠근다: 그사이 적은 값이 저장 성공과 함께 사라지거나, 줄의 「등록」으로 같은 항목이 두 번 등록되지 않게
    const lock = () => { tbl?.toggleAttribute("inert", bulkBusy(bulk)); };
    const seen = new MutationObserver(lock);
    if (form) seen.observe(form, { attributes: true, attributeFilter: ["data-busy"] });
    // 일괄 저장으로 저장된 줄이 거르개에서 빠진 것은 잃은 내용이 아니다
    const saved = (e: Event) => (e as CustomEvent<HTMLFormElement>).detail === form && set({ lost: state.lost.filter((x) => !x.bulk) });
    const drop = (e: Event) => {
      const n = /^delc?-(\d+)$/.exec((e.target as Element).getAttribute("id") ?? "");
      if (n) dropped.add(n[1]);
      hush(); // 폼으로 보내는 저장의 결과는 표 위 안내로 나온다. 앞 결과를 남겨 두지 않는다
    };
    // 아래 자리의 높이만큼, 키보드로 옮겨 간 칸이 가려지지 않게 한다(CSS scroll-padding)
    const html = document.documentElement;
    const size = new ResizeObserver(() => html.style.setProperty("--dock-h", `${dock.current?.offsetHeight ?? 0}px`));
    if (dock.current) size.observe(dock.current);
    window.addEventListener(FORM_SAVED, saved);
    window.addEventListener("submit", drop, true);
    return () => {
      seen.disconnect();
      size.disconnect();
      html.style.removeProperty("--dock-h");
      window.removeEventListener(FORM_SAVED, saved);
      window.removeEventListener("submit", drop, true);
    };
  }, [bulk, table]);

  // 잘된 결과 한 줄은 잠시 뒤 스스로 사라진다. 오류와 꼭 볼 안내는 닫을 때까지 남는다
  useEffect(() => {
    if (!toast.ok || !toast.msg) return;
    const t = setTimeout(() => hush(), toast.msg.length > 20 || toast.href ? 12000 : 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // 남긴 내용도 아직 저장되지 않은 것이라 「떠날까요?」 물음(InputGuard)을 다시 걸고, 닫으면 푼다
  useEffect(() => {
    const form = document.getElementById(bulk);
    if (lost.length) window.dispatchEvent(new CustomEvent(REFILLED, { detail: form }));
    else window.dispatchEvent(new CustomEvent("p8:rowclean", { detail: bulk }));
  }, [lost.length, bulk]);

  const line = toast.quiet ? "" : toast.msg;
  return (
    <div className="line-dock" ref={dock}>
      <span className="sr-only" role="status">{toast.quiet ? toast.msg : ""}</span>
      {lost.length > 0 && (
        <div className="lost-rows flash warn" role="alert" data-unsaved={bulk}>
          <b>적던 항목이 화면에서 빠졌거나 더 고칠 수 없게 되었습니다.</b> 아래 내용은 저장되지 않았습니다. 필요하면 옮겨 적어 주세요.
          <button type="button" className="row-toast-x" onClick={() => set({ lost: [] })} aria-label="적던 내용 닫기">×</button>
          <ul>{lost.map((x) => <li key={x.key}><b>{x.label}</b>: {x.text}</li>)}</ul>
        </div>
      )}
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
