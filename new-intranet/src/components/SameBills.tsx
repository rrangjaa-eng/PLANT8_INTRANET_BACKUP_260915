"use client";
import { useEffect, useRef, useState } from "react";
import { REFILLED } from "./ActionForm";
import { showDate } from "@/lib/dates";
import { won } from "@/lib/money";
import { SAME_LABEL, SAME_OK, sameBills, sameMark, type SameAt, type SameBill } from "@/lib/reserveRules";

/** 관련된 계산서 목록과 체크 칸. 계산서마다 그 화면을 새 창으로 열어 볼 수 있다(적던 내용이 남게) */
export function SameBillBox({ hits, label, children }: { hits: SameBill[]; label: string; children: React.ReactNode }) {
  return (
    <div className="wide note-box same-bills" role="status">
      <b>이미 등록된 리저브 계산서 {hits.length}건</b>
      <ul>
        {hits.map((b) => (
          <li key={b.id}>
            <a href={`/reserve/bill/${b.id}`} target="_blank" rel="noopener">{showDate(b.date)}</a> · {b.client} · 계산서 {won(b.total)}원 · {b.from}
            {b.reserves.map((r, i) => <span key={i} className="muted"> · {r.po || "(PO 없음)"} {won(r.amount)}원</span>)}
          </li>
        ))}
      </ul>
      <label className="inline">{children} {label}</label>
    </div>
  );
}

/** 「계산서 등록」·「계산서 수정」 폼 안에서 고른 클라이언트·발행일·프로젝트를 보고 관련된 계산서를 보인다. 규칙은 reserveRules.sameBills 하나이고, 저장할 때 서버(repo/reserve.askSame)가 다시 본다 */
export function SameBillAsk({ list, was, self }: { list: SameBill[]; was?: SameAt; self?: number }) {
  const spot = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<SameAt>({ date: "", pros: [] });
  useEffect(() => {
    const form = spot.current?.closest("form");
    if (!form) return;
    const again = () => {
      const v = (n: string) => { const e = form.elements.namedItem(n); return e instanceof HTMLInputElement || e instanceof HTMLSelectElement ? e.value : ""; };
      const next = { client_num: Number(v("client_num")), date: v("issue_date"), pros: [Number(v("moved_from")), Number(v("from_pro_num"))].filter(Boolean) };
      setAt((o) => (JSON.stringify(o) === JSON.stringify(next) ? o : next));
    };
    again();
    // 날짜 칸은 고른 값을 화면이 받은 뒤에 읽는다(입력 알림 때는 아직 앞의 값일 수 있다)
    const late = () => { again(); setTimeout(again, 0); };
    window.addEventListener(REFILLED, late);
    for (const e of ["input", "change"]) form.addEventListener(e, late);
    return () => {
      window.removeEventListener(REFILLED, late);
      for (const e of ["input", "change"]) form.removeEventListener(e, late);
    };
  }, []);
  const hits = at.client_num || at.pros.length ? sameBills(list, at, was, self) : [];
  const mark = sameMark(hits);
  return (
    <>
      <span ref={spot} hidden />
      {hits.length > 0 && (
        <SameBillBox hits={hits} label={SAME_LABEL.bill}>{/* 관련된 계산서가 바뀌면 다시 체크하게 새 칸으로 그린다 */}<input key={mark} type="checkbox" name={SAME_OK} value={mark} required /></SameBillBox>
      )}
    </>
  );
}
