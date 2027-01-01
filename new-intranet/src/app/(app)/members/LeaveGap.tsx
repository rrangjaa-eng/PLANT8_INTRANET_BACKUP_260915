"use client";
import { useEffect, useRef, useState } from "react";
import { isMgmt, roleTeam, sameName } from "@/lib/roles";

/**
 * 저장하면 이 직원이 이어서 처리할 수 없게 되는 것을 저장하기 전에 보인다.
 * list: 로그인을 「차단」으로 고르면 앞으로 쉴 연차·휴가 신청(repo/leave.futureLeaves). 자동으로 취소하지 않으므로 관리팀이 신청을 열어 직접 취소한다(12-31 사용자 결정).
 * left: 「차단」이나 다른 팀을 고르면 등록해 둔 반려·승인요청 전 건(repo/todo.leftText). 관리팀·대표 팀으로 옮기면 모든 건을 계속 보므로 알리지 않는다. team: 지금 팀
 */
export function LeaveGap({ list, left, team }: { list: { id: number; what: string }[]; left: string; team: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState({ blocked: false, moved: false });
  useEffect(() => {
    const f = ref.current?.closest("form");
    if (!f) return;
    const look = () => {
      const fd = new FormData(f), to = String(fd.get("neo_subteam") ?? "");
      setNow({ blocked: fd.get("neo_auth") === "0", moved: !!to && !sameName(roleTeam(to), roleTeam(team)) && !isMgmt({ neo_subteam: to, neo_manager: null }) });
    };
    look();
    f.addEventListener("change", look);
    return () => f.removeEventListener("change", look);
  }, [team]);
  return (
    <>
      <span ref={ref} hidden />
      {left && (now.blocked || now.moved) && (
        <div className="full flash block-note" role="status">
          <p className="m0">이 직원이 등록한 {left}이 남아 있습니다. 저장하면 담당 팀 팀장과 관리팀의 「결재·일정」에 표시됩니다.</p>
        </div>
      )}
      {list.length > 0 && now.blocked && (
        <div className="full flash block-note" role="status">
          <p className="m0">남은 연차·휴가 신청 {list.length}건은 자동으로 취소되지 않습니다.</p>
          <ul>{list.map((x) => <li key={x.id}><a href={`/leave/${x.id}`} target="_blank" rel="noopener">{x.what}</a></li>)}</ul>
        </div>
      )}
    </>
  );
}
