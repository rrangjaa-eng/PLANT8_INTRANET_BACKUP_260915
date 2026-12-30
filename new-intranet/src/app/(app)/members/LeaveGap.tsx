"use client";
import { useEffect, useRef, useState } from "react";

/** 로그인을 「차단」으로 고르면 앞으로 쉴 연차·휴가 신청(repo/leave.futureLeaves)을 보인다. 자동으로 취소하지 않으므로 관리팀이 신청을 열어 직접 취소한다(12-31 사용자 결정) */
export function LeaveGap({ list }: { list: { id: number; what: string }[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const f = ref.current?.closest("form");
    if (!f) return;
    const look = () => setBlocked(new FormData(f).get("neo_auth") === "0");
    look();
    f.addEventListener("change", look);
    return () => f.removeEventListener("change", look);
  }, []);
  return (
    <>
      <span ref={ref} hidden />
      {blocked && (
        <div className="full flash block-note" role="status">
          <p className="m0">남은 연차·휴가 신청 {list.length}건은 자동으로 취소되지 않습니다.</p>
          <ul>{list.map((x) => <li key={x.id}><a href={`/leave/${x.id}`} target="_blank" rel="noopener">{x.what}</a></li>)}</ul>
        </div>
      )}
    </>
  );
}
