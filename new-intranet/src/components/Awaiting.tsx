"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const Count = createContext({ n: 0, moved: false });
/** 주소가 그대로인 채 결재가 바뀌었을 수 있을 때(팝업을 닫음) 보내는 알림 */
export const AWAITING_CHANGED = "p8:awaiting";

/**
 * 메뉴의 결재 대기 건수(여러 명이 쓸 때 보고서 1번). 메뉴 틀은 화면을 옮겨도 다시 그려지지 않으므로, 화면이 바뀌거나(승인 뒤 돌아온 것 포함)
 * 팝업을 닫거나(AWAITING_CHANGED) 이 창으로 돌아올 때 건수만 다시 묻는다. 왼쪽 메뉴와 휴대폰 아래쪽 메뉴가 한 번 물은 값을 같이 쓴다. 못 읽으면 앞의 값을 그대로 둔다.
 */
export function AwaitingCount({ children }: { children: ReactNode }) {
  const [c, setC] = useState({ n: 0, moved: false }); // moved: 보던 건수가 바뀌었는가(처음 읽은 것은 아님)
  const at = usePathname() + "?" + useSearchParams().toString();
  useEffect(() => {
    let stop = new AbortController();
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      stop.abort(); // 앞에 물은 늦은 답이 새 값을 덮지 않게
      stop = new AbortController();
      try {
        const r = await fetch("/inbox/count", { signal: stop.signal, cache: "no-store", redirect: "manual" });
        if (!r.ok) return;
        const n = Number(((await r.json()) as { n: number }).n) || 0;
        setC((was) => (was.n === n ? was : { n, moved: was.n > 0 }));
      } catch {
        /* 그만둔 것이거나 잠깐 끊긴 것: 다음에 다시 묻는다 */
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    window.addEventListener(AWAITING_CHANGED, ask);
    return () => {
      stop.abort();
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("focus", ask);
      window.removeEventListener(AWAITING_CHANGED, ask);
    };
  }, [at]);
  return <Count.Provider value={c}>{children}</Count.Provider>;
}

/** 메뉴 이름 옆의 건수. 없으면 아무것도 그리지 않는다. 건수가 바뀌면 한 번 톡 커진다 */
export function AwaitingBadge() {
  const { n, moved } = useContext(Count);
  return n ? <span key={n} className={moved ? "menu-n tick" : "menu-n"}>{n > 99 ? "99+" : n}<span className="sr">건</span></span> : null;
}
