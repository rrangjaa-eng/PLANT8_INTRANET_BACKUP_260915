"use client";
import { useEffect, useRef, useState } from "react";
import { noteLoopSec } from "@/lib/siteNotesText";

/**
 * 모든 화면 위의 안내 띠(시험 기간·관리팀 공지). 글자가 왼쪽으로 흐르고, 마우스를 올리거나 초점이 가면 멈춘다. 오른쪽 단추로 멈춘 채 전체를 펼친다(흐르는 글을 못 읽는 사람·긴 공지).
 * 같은 글을 두 번 이어 끊김 없이 돌린다. 뒤의 것은 화면 읽기에는 숨긴다. 움직임 줄이기를 켠 기기는 globals.css 가 처음부터 펼친 모양으로 보인다.
 * 빠르기는 글 길이와 폭에 상관없이 같아야 읽히므로 한 바퀴 거리를 재서 시간을 정한다
 */
export function NoteBand({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const one = useRef<HTMLSpanElement>(null);
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const el = one.current;
    if (open || !el) return;
    const ro = new ResizeObserver(() => setSec(noteLoopSec(el.offsetWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, text]);
  return (
    <div className="flash site-note" role="status" data-open={open || undefined}>
      <b>{label}</b>
      <div className="note-flow">
        {/* 재기 전(sec 0)에는 멈춰 있다 */}
        <div className="note-run" style={sec ? { animationDuration: `${sec}s` } : undefined}>
          <span ref={one}>{text}</span>
          {!open && <span aria-hidden="true">{text}</span>}
        </div>
      </div>
      <button type="button" className="note-more" aria-expanded={open} aria-label={`${label} 전체 보기`} onClick={() => setOpen(!open)} />
    </div>
  );
}
