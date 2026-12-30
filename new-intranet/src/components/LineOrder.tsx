"use client";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyLine, moveLine } from "@/app/(app)/projects/lineActions";
import { lineAnchor } from "@/lib/lineAnchor";
import { dropAt, edgeScroll, scrollEnds, type Drop } from "@/lib/lineDrag";
import { moveNote } from "@/lib/lineNotes";
import { pageZoom } from "@/lib/pageZoom";
import { LineBoard } from "./LineCells";
import { useRowAct } from "./RowToasts";
import { sendDone, sendToken } from "./sendOnce";

/** 끄는 동안 보이는 것: 놓일 자리의 선과 「몇 번째로」. 표 상자(@container)와 「크게 보기」(zoom) 안에서는 화면 좌표가 어긋나므로 body 바로 아래에 그린다 */
type Drag = { drop: Drop | null; x: number; y: number; line?: { top: number; left: number; width: number } };
/** 「몇 번째로」 표시(폭 320·높이 27px까지)의 자리: 마우스 오른쪽 아래, 창 아래 끝에서는 위. 표시에는 배율이 걸려 있어 나눠 적는다 */
function tipAt(x: number, y: number) {
  const z = pageZoom(), h = window.innerHeight;
  const top = y + 44 * z > h ? y - 38 * z : y + 14;
  return { top: Math.max(0, Math.min(top, h - 30 * z)) / z, left: Math.max(0, Math.min(x + 14, window.innerWidth - 330 * z)) / z };
}

/**
 * 항목이 보이는 자리. 표가 옆으로 넘치면 창이 아니라 표 틀이 굴러간다(ScrollCue 의 data-head="inner").
 * 붙은 머리글 뒤나 틀 밖에 가려진 줄에는 놓이지 않게, 보이는 위·아래 끝을 함께 돌려준다
 */
function view(grip: HTMLElement) {
  const box = grip.closest<HTMLElement>(".tbl-wrap");
  const r = box?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const head = grip.closest("table")?.tHead?.getBoundingClientRect().bottom ?? 0;
  const hi = Math.min(window.innerHeight, r.bottom);
  return { inner: box?.dataset.head === "inner" ? box : null, r, lo: Math.min(Math.max(0, head), hi), hi };
}

/** 끄는 손을 따라 굴린다. 표 틀이 먼저 굴러가고, 틀이 끝까지 갔는데 창 밖에 남은 부분이 있으면 창이 굴러간다 */
function follow(grip: HTMLElement, y: number) {
  const { inner, r, lo, hi } = view(grip);
  const by = edgeScroll(y, ...scrollEnds(!!inner, { lo, hi }, window.innerHeight));
  if (!by) return;
  if (inner) {
    const was = inner.scrollTop;
    inner.scrollTop += by;
    if (inner.scrollTop !== was || (by < 0 ? r.top >= 0 : r.bottom <= window.innerHeight)) return;
  }
  window.scrollBy(0, by);
}

/**
 * 손잡이를 잡아 끌어 옮기기. 끄는 동안 표의 줄은 그대로 두고 놓일 자리만 선으로 보인다(적던 칸이 움직이지 않는다).
 * 놓을 때까지 아무것도 저장하지 않는다. Esc 를 누르거나 제자리에 놓으면 그만둔다. 화면 위·아래 끝에 대고 있으면 화면이 따라 움직인다.
 */
function useDrag(num: number, off: boolean, onDrop: (d: Drop) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const down = (e: React.PointerEvent<HTMLElement>) => {
    // 맥의 Ctrl+누르기는 오른쪽 메뉴를 연다
    if (off || e.button !== 0 || e.ctrlKey || !e.isPrimary || stop.current) return;
    const grip = e.currentTarget, id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, on = false, frame = 0;
    // 줄은 그때그때 다시 잰다: 끄는 사이 화면이 굴러가거나 다른 저장의 결과로 줄이 바뀔 수 있다
    const look = () => {
      const rows = [...(grip.closest("tbody")?.querySelectorAll<HTMLElement>(".line-grip") ?? [])].map((g) => {
        const r = g.closest("tr")!.getBoundingClientRect();
        return { num: Number(g.dataset.num), top: r.top, bottom: r.bottom, left: r.left, width: r.width };
      });
      const { r, lo, hi } = view(grip);
      const drop = dropAt(rows, rows.findIndex((x) => x.num === num), Math.min(Math.max(y, lo), hi));
      const at = drop && rows.find((x) => x.num === drop.beside);
      if (!at) return { drop };
      const left = Math.max(at.left, r.left);
      return { drop, line: { top: Math.min(Math.max(drop.by < 0 ? at.top : at.bottom, lo), hi), left, width: Math.min(at.left + at.width, r.right) - left } };
    };
    const step = () => {
      follow(grip, y);
      setDrag({ ...look(), x, y });
      frame = requestAnimationFrame(step);
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      // 떼는 사건을 놓쳤다(오른쪽 메뉴가 뜬 때 등): 누르지 않고 움직이는 손을 따라가지 않는다
      if (!(m.buttons & 1)) return end();
      x = m.clientX; y = m.clientY;
      // 누르기만 한 손의 떨림은 끌기로 보지 않는다
      if (on || Math.hypot(x - x0, y - y0) < 5) return;
      on = true;
      step();
    };
    const end = () => {
      cancelAnimationFrame(frame);
      for (const [t, f] of watch) window.removeEventListener(t, f as EventListener, true);
      stop.current = null;
      setDrag(null);
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== id) return;
      y = u.clientY;
      // 끄는 사이 「일괄 저장」이 나갔으면(표가 잠김) 옮기지 않는다
      const drop = on && grip.isConnected && !grip.closest("[inert]") ? look().drop : null;
      end();
      if (drop) onDrop(drop);
    };
    const cancel = (c: PointerEvent) => { if (c.pointerId === id) end(); };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      end();
    };
    const watch = [["pointermove", move], ["pointerup", up], ["pointercancel", cancel], ["keydown", key], ["blur", (b: Event) => { if (b.target === window) end(); }]] as const;
    for (const [t, f] of watch) window.addEventListener(t, f as EventListener, true);
    stop.current = end;
    // 손잡이 밖·창 밖으로 나가도 계속 받는다
    grip.setPointerCapture(id);
  };
  return { drag, down };
}

/**
 * 항목 순서 바꾸기(사용자 결정 2026-12-29 「PC는 끌기, 휴대폰은 화살표」). 바꾼 순서는 견적서·완료보고서 화면과 인쇄에도 그대로 쓰인다.
 * 마우스를 쓰는 PC 폭에서는 손잡이로 끌고(▲▼ 는 키보드로 골랐을 때만 보인다), 휴대폰과 손가락으로 쓰는 태블릿에서는 ▲▼. 어느 쪽을 보일지는 globals.css 가 정한다.
 * above·below: 화면에서 바로 위·아래에 보이는 항목 번호(맨 끝이면 없음). 옆 항목을 함께 보내므로 응답이 끊겨 다시 보내도 한 번만 옮긴다
 */
export function LineMove({ pro, num, label, pos, above, below }: { pro: number; num: number; label: string; pos: number; above?: number; below?: number }) {
  const { busy, run } = useRowAct();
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
  // 옮겨진 줄이 화면 밖으로 나갔으면 다시 보이게 한다(보이는 줄이면 화면을 움직이지 않는다)
  const was = useRef(pos);
  useEffect(() => {
    if (was.current === pos) return;
    was.current = pos;
    if (up.current?.parentElement?.contains(document.activeElement)) up.current.closest("tr")?.scrollIntoView({ block: "nearest" });
  }, [pos]);
  const send = ({ by, beside, to }: Drop) => {
    run(() => moveLine({ pro_num: pro, num, by, beside, to }), { job: `line-move:${num}`, say: (r) => moveNote(label, r) });
  };
  const go = (by: -1 | 1) => {
    const beside = by < 0 ? above : below;
    if (beside === undefined || busy) return;
    back.current = by;
    send({ by, beside, to: pos + by });
  };
  const { drag, down: hold } = useDrag(num, busy, send);
  return (
    <span className="line-move">
      <button ref={up} type="button" onClick={() => go(-1)} disabled={above === undefined || busy} aria-label={`${label} 항목 위로`} title="위로">▲</button>
      <button ref={down} type="button" onClick={() => go(1)} disabled={below === undefined || busy} aria-label={`${label} 항목 아래로`} title="아래로">▼</button>
      {/* 초점을 받지 않는다: 끈 뒤 화면을 내리려고 누른 ↑·↓ 가 항목을 옮기지 않게. 키보드·화면 읽기 프로그램은 위의 ▲▼ 를 쓴다 */}
      <span className="line-grip" data-num={num} data-on={drag || busy ? "" : undefined} onPointerDown={hold} aria-hidden="true" title="끌어서 순서를 바꿉니다">
        <svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true"><path d="M2 2h2v2H2zM6 2h2v2H6zM2 7h2v2H2zM6 7h2v2H6zM2 12h2v2H2zM6 12h2v2H6z" fill="currentColor" /></svg>
      </span>
      {drag && createPortal(
        <>
          {drag.line && <span className="line-drop" style={drag.line} />}
          <span className="line-drag" style={tipAt(drag.x, drag.y)}>{drag.drop ? `${drag.drop.to}번째로` : "제자리"} · {label}</span>
        </>, document.body)}
    </span>
  );
}

/** 저장된 내용을 바로 아래에 복사. sorted: 표를 정렬해 보는 중(복사본이 바로 아래에 보이지 않을 수 있다) */
export function LineCopy({ pro, num, label, sorted }: { pro: number; num: number; label: string; sorted: boolean }) {
  const { busy, run } = useRowAct();
  // 검색해 보는 중이면 복사본이 조건에 맞지 않을 수 있다: 방금 등록한 새 항목처럼 보이게 둔다
  const { show } = useContext(LineBoard);
  // 저장이 확인될 때까지 같은 표로 보낸다: 저장됐는데 응답만 끊긴 뒤 다시 누르거나, 화면을 떠났다 와서 눌러도 두 번 복사되지 않는다
  const kind = `line-copy:${pro}:${num}`;
  return (
    <button type="button" className="btn small" disabled={busy} data-wait={busy ? "복사 중" : undefined} aria-label={`${label} 항목 복사`}
      title={(sorted ? "저장된 내용을 복사합니다. 기본 순서에서는 원본 바로 아래에 놓입니다." : "저장된 내용을 바로 아래에 복사합니다.") + " 사용 중지한 업체는 업체명을 비웁니다"}
      onClick={() => {
        const once = sendToken(kind);
        run(() => copyLine({ pro_num: pro, num, once, sorted }), {
          job: kind,
          done: (r) => { sendDone(once, r); if (r.num) show(r.num); },
          say: (r) => (r.ok && r.num ? { ...r, href: `#${lineAnchor(r.num)}` } : { ok: r.ok, msg: r.msg }),
        });
      }}>
      복사
    </button>
  );
}
