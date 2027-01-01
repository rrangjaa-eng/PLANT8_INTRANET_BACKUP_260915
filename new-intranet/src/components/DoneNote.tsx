"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { noticeMs } from "@/lib/noticeLife";
import { useNoticeLife } from "./useNoticeLife";

/**
 * 화면 위 완료 안내 한 줄. 잠시 뒤 스스로 사라지고, × 로 바로 닫는다. 다음 입력을 시작하면 InputGuard 가 치운다(data-flash).
 * 스스로 사라질 때는 글과 색만 거두고 자리는 남긴다: 아래 표가 그 순간 위로 밀려, 누르려던 것과 다른 단추(승인·삭제)를 누르지 않게.
 * 더 할 일이 있다는 등 놓치면 안 되는 안내(noticeMs 가 null)는 다음 입력을 시작하거나 화면을 새로 받아도 남는다: 닫거나, 다음 결과가 오거나, 다른 화면으로 갈 때까지.
 * 누를 단추(act, 「되돌리기」)가 붙은 안내도 스스로 사라지지 않고 다음 입력이 치우지도 않는다: 누르려는데 없어지지 않게.
 * 같은 글이 연달아 와도 다시 보이게, 주소에 안내가 새로 붙을 때마다 새로 만든다(주소의 안내는 FlashUrl 이 뗀다).
 */
export function DoneNote({ text, failed = false, act, stick }: { text: string; act?: ReactNode; /** 화면을 내려도 위에 붙어 보인다(Flash) */ stick?: boolean; /** 이번 결과가 오류: 앞 결과의 안내를 함께 남기지 않는다 */ failed?: boolean }) {
  const path = usePathname();
  const query = useSearchParams().toString();
  const [n, setN] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current && new URLSearchParams(query).has("msg")) setN((x) => x + 1);
    first.current = false;
  }, [query]);
  const [last, setLast] = useState({ path, text });
  if (last.path !== path || ((text || failed) && last.text !== text)) setLast({ path, text });
  const shown = text || (last.path === path && noticeMs(last.text) === null ? last.text : "");
  return shown ? <Line key={`${n} ${shown}`} text={shown} act={text ? act : undefined} stick={stick} /> : null;
}

function Line({ text, act, stick }: { text: string; act?: ReactNode; stick?: boolean }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [life, setLife] = useState<"on" | "past" | "closed">("on");
  useNoticeLife(box, life === "on" && !act ? text : "", null, () => setLife("past"));
  if (life === "closed") return null;
  return (
    <div ref={setBox} className={`flash msg done-note${stick ? " flash-stick" : ""}${life === "past" ? " past" : ""}`} role="status" data-flash={act || noticeMs(text) === null ? undefined : "msg"}>
      <span>{text}</span>
      {act}
      <button type="button" className="row-toast-x" onClick={() => setLife("closed")} aria-label="안내 닫기">×</button>
    </div>
  );
}
