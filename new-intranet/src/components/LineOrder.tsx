"use client";
import { useContext, useEffect, useRef } from "react";
import { copyLine, moveLine } from "@/app/(app)/projects/lineActions";
import { lineAnchor } from "@/lib/lineAnchor";
import { moveNote } from "@/lib/lineNotes";
import { LineBoard } from "./LineCells";
import { useRowAct } from "./RowToasts";
import { sendDone, sendToken } from "./sendOnce";

/**
 * 항목을 한 칸 위·아래로. 바꾼 순서는 견적서·완료보고서 화면과 인쇄에도 그대로 쓰인다.
 * above·below: 화면에서 바로 위·아래에 보이는 항목 번호(맨 끝이면 없음). 함께 보내므로 응답이 끊겨 다시 눌러도 한 칸만 옮긴다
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
  const go = (by: -1 | 1, beside?: number) => () => {
    if (beside === undefined) return;
    back.current = by;
    run(() => moveLine({ pro_num: pro, num, by, beside }), { job: `line-move:${num}`, say: (r) => moveNote(label, by, r) });
  };
  return (
    <span className="line-move">
      <button ref={up} type="button" onClick={go(-1, above)} disabled={above === undefined || busy} aria-label={`${label} 항목 위로`} title="위로">▲</button>
      <button ref={down} type="button" onClick={go(1, below)} disabled={below === undefined || busy} aria-label={`${label} 항목 아래로`} title="아래로">▼</button>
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
    <button type="button" className="btn small" disabled={busy} aria-label={`${label} 항목 복사`}
      title={(sorted ? "저장된 내용을 복사합니다. 기본 순서에서는 원본 바로 아래에 놓입니다." : "저장된 내용을 바로 아래에 복사합니다.") + " 사용 중지한 업체는 업체명을 비웁니다"}
      onClick={() => {
        const once = sendToken(kind);
        run(() => copyLine({ pro_num: pro, num, once, sorted }), {
          job: kind,
          done: (r) => { sendDone(once, r); if (r.num) show(r.num); },
          say: (r) => (r.ok && r.num ? { ...r, href: `#${lineAnchor(r.num)}` } : { ok: r.ok, msg: r.msg }),
        });
      }}>
      {busy ? "복사 중" : "복사"}
    </button>
  );
}
