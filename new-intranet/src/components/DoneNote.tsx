"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useNoticeLife } from "./useNoticeLife";

/**
 * 화면 위 완료 안내 한 줄. 잠시 뒤 스스로 사라지고, × 로 바로 닫는다. 다음 입력을 시작하면 InputGuard 가 치운다(data-flash).
 * 스스로 사라질 때는 글과 색만 거두고 자리는 남긴다: 아래 표가 그 순간 위로 밀려, 누르려던 것과 다른 단추(승인·삭제)를 누르지 않게.
 * 같은 글이 연달아 와도 다시 보이게, 주소에 안내가 새로 붙을 때마다 새로 만든다(주소의 안내는 FlashUrl 이 뗀다).
 */
export function DoneNote({ text }: { text: string }) {
  const query = useSearchParams().toString();
  const [n, setN] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current && new URLSearchParams(query).has("msg")) setN((x) => x + 1);
    first.current = false;
  }, [query]);
  return <Line key={`${n} ${text}`} text={text} />;
}

function Line({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [life, setLife] = useState<"on" | "past" | "closed">("on");
  useNoticeLife(box, text, null, () => setLife("past"));
  if (life === "closed") return null;
  return (
    <div ref={box} className={`flash msg done-note${life === "past" ? " past" : ""}`} role="status" data-flash="msg">
      <span>{text}</span>
      <button type="button" className="row-toast-x" onClick={() => setLife("closed")} aria-label="안내 닫기">×</button>
    </div>
  );
}
