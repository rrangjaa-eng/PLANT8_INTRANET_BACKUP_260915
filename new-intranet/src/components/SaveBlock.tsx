"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/** 열어 둔 화면이 다시 묻는 간격. 보이지 않는 탭은 묻지 않는다 */
export const SAVE_BLOCK_EVERY_MS = 60_000;

/**
 * 저장이 막힌 때 모든 화면 맨 위에 그 까닭을 띄우는 띠. 문구는 저장을 거절할 때와 같은 한 곳(lib/cutover savesBlocked)이다.
 * 틀(layout)은 메뉴로 화면을 옮겨도 서버에서 다시 그려지지 않는다. 처음 값만 쓰면 막히기 전에 연 사람은 계속 못 보고, 풀린 뒤에도 띠가 남는다.
 * 그래서 화면을 옮길 때·탭으로 돌아올 때·보고 있는 동안 1분마다 다시 묻는다. 못 물었으면(연결 끊김·로그인 만료) 있던 대로 둔다.
 */
export function SaveBlock({ initial }: { initial: string | null }) {
  const pathname = usePathname();
  const [blocked, setBlocked] = useState(initial);
  // 저장 뒤 등 서버가 틀을 다시 그려 준 새 값
  const [given, setGiven] = useState(initial);
  if (given !== initial) {
    setGiven(initial);
    setBlocked(initial);
  }
  const turn = useRef(0);
  // 서버가 새 값을 준 뒤에 도착한 앞 물음의 답은 버린다: 예약 전에 물은 답이 막 뜬 안내를 지우지 않게
  useEffect(() => void turn.current++, [initial]);
  const firstPath = useRef(true);

  useEffect(() => {
    let off = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const mine = ++turn.current;
      try {
        const r = await fetch("/save-block", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { blocked: string | null };
        // 늦게 온 앞 답이 새 답을 덮지 않게
        if (!off && mine === turn.current) setBlocked(j.blocked);
      } catch {
        /* 못 물었으면 있던 대로 둔다. 저장은 서버가 늘 따로 막는다 */
      }
    };
    // 처음 연 화면은 서버가 막 준 값이 있다
    if (!firstPath.current) void ask();
    firstPath.current = false;
    const t = setInterval(ask, SAVE_BLOCK_EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    return () => {
      off = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("focus", ask);
    };
  }, [pathname]);

  return blocked ? <div className="flash block-note" role="status" data-save-block>{blocked}</div> : null;
}
