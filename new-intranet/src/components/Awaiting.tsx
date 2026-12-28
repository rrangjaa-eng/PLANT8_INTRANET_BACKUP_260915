"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const Count = createContext(0);

/**
 * 메뉴의 결재 대기 건수(여러 명이 쓸 때 보고서 1번). 메뉴 틀은 화면을 옮겨도 다시 그려지지 않으므로, 화면이 바뀌거나(승인 뒤 돌아온 것 포함)
 * 이 탭으로 돌아올 때 건수만 다시 묻는다. 왼쪽 메뉴와 휴대폰 아래쪽 메뉴가 한 번 물은 값을 같이 쓴다. 못 읽으면 앞의 값을 그대로 둔다.
 */
export function AwaitingCount({ children }: { children: ReactNode }) {
  const [n, setN] = useState(0);
  const at = usePathname() + "?" + useSearchParams().toString();
  useEffect(() => {
    const stop = new AbortController();
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/inbox/count", { signal: stop.signal, cache: "no-store", redirect: "manual" });
        if (r.ok) setN(Number(((await r.json()) as { n: number }).n) || 0);
      } catch {
        /* 화면을 옮겨 그만둔 것이거나 잠깐 끊긴 것: 다음 화면에서 다시 묻는다 */
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      stop.abort();
      document.removeEventListener("visibilitychange", ask);
    };
  }, [at]);
  return <Count.Provider value={n}>{children}</Count.Provider>;
}

/** 메뉴 이름 옆의 건수. 없으면 아무것도 그리지 않는다 */
export function AwaitingBadge() {
  const n = useContext(Count);
  return n ? <span className="menu-n">{n > 99 ? "99+" : n}<span className="sr">건</span></span> : null;
}
