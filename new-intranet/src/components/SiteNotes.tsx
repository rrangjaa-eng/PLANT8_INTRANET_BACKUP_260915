"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { withoutFlash } from "@/lib/flashParams";
import { leaveIfOther } from "./DataEpoch";
import type { SiteNotes as Notes } from "@/lib/siteNotesText";

/** 열어 둔 화면이 다시 묻는 간격. 보이지 않는 탭은 묻지 않는다 */
export const SITE_NOTES_EVERY_MS = 60_000;

/**
 * 모든 화면의 안내: 위에 저장 막힘·시험 기간·관리팀 공지, 아래에 예전 인트라넷 자료 시각. 글은 서버 한 곳(lib/siteNotes)이 정한다.
 * 틀(layout)은 메뉴로 화면을 옮겨도 서버에서 다시 그려지지 않는다. 처음 값만 쓰면 바뀌기 전에 연 사람은 계속 못 보고, 풀린 뒤에도 띠가 남는다.
 * 다른 탭에서 다른 직원으로 로그인한 것도 이 답(who)으로 안다: 새 직원이 앞 직원의 화면에 적기 전에 새로 연다(DataEpoch.leaveIfOther).
 * 그래서 화면을 옮길 때·탭으로 돌아올 때·보고 있는 동안 1분마다 다시 묻는다. 못 물었으면(연결 끊김·로그인 만료) 있던 대로 둔다.
 */
export function SiteNotes({ initial, children }: { initial: Notes; children: React.ReactNode }) {
  const pathname = usePathname();
  // 검색·쪽·「보기」만 바꿔도 화면을 옮긴 것이다. 저장 결과 안내(msg·error)만 붙고 지워진 것은 같은 화면이라 다시 묻지 않는다
  const query = withoutFlash(useSearchParams().toString());
  const [notes, setNotes] = useState(initial);
  // 저장 뒤 등 서버가 틀을 다시 그려 준 새 값
  const [given, setGiven] = useState(JSON.stringify(initial));
  if (given !== JSON.stringify(initial)) {
    setGiven(JSON.stringify(initial));
    setNotes(initial);
  }
  const turn = useRef(0);
  // 서버가 새 값을 준 뒤에 도착한 앞 물음의 답은 버린다: 예약 전에 물은 답이 막 뜬 안내를 지우지 않게
  useEffect(() => void turn.current++, [given]);
  const firstPath = useRef(true);

  useEffect(() => {
    let off = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const mine = ++turn.current;
      try {
        const r = await fetch("/site-notes", { cache: "no-store" });
        if (!r.ok) return;
        const { who, ...j } = (await r.json()) as Notes & { who: string };
        if (off) return;
        leaveIfOther(who);
        // 늦게 온 앞 답이 새 답을 덮지 않게
        if (mine === turn.current) setNotes(j);
      } catch {
        /* 못 물었으면 있던 대로 둔다. 저장은 서버가 늘 따로 막는다 */
      }
    };
    // 처음 연 화면은 서버가 막 준 값이 있다
    if (!firstPath.current) void ask();
    firstPath.current = false;
    const t = setInterval(ask, SITE_NOTES_EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    return () => {
      off = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("focus", ask);
    };
  }, [pathname, query]);

  return (
    <>
      {notes.blocked && <div className="flash block-note" role="status" data-save-block>{notes.blocked}</div>}
      {notes.trial && <div className="flash site-note trial" role="note">{notes.trial}</div>}
      {notes.notice && <div className="flash site-note notice" role="status"><b>공지</b> <span className="prewrap">{notes.notice}</span></div>}
      {children}
      {notes.source && <p className={notes.source.bad ? "source-note bad noprint" : "source-note noprint"} role="status">{notes.source.text}</p>}
    </>
  );
}
