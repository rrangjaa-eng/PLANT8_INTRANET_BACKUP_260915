"use client";
import { Why } from "./Why";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { holdEmpty, holdPage, markStale, PRINT_BLOCKED, PRINT_STALE, printBlock, UNSAVED_EVENT } from "@/lib/unsaved";

/** 지금 인쇄를 막는 까닭(없으면 빈 글자)을 따라간다 */
function usePrintBlock(): string {
  const [why, setWhy] = useState("");
  useEffect(() => {
    const read = () => setWhy(printBlock());
    read();
    window.addEventListener(UNSAVED_EVENT, read);
    return () => window.removeEventListener(UNSAVED_EVENT, read);
  }, []);
  return why;
}

/**
 * 인쇄 단추. 저장하지 않은 고침이 있으면 「저장 뒤 인쇄」로 막힌다(lib/unsaved).
 * off: 찍을 것이 없을 때 그 까닭. 주면 단추를 흐리게 하고 까닭을 옆 표시(Why)로 보인다(0건 대조표가 빈 표 한 장으로 나갔다)
 * 단추와 까닭 표시는 조작용이라 함께 인쇄에서 뺀다(noprint): 까닭 표시(button.why)는 다른 곳에서는 인쇄에 남는다
 */
export function PrintButton({ label = "인쇄", off }: { label?: string; off?: string }) {
  const block = usePrintBlock();
  useEffect(() => (off ? holdEmpty(off) : undefined), [off]);
  const why = off || block;
  return (
    <span className="print-act noprint">
      <button type="button" className="btn" disabled={!!why} title={why || undefined} onClick={() => window.print()}>
        {off ? label : block === PRINT_STALE ? "새로 불러오는 중" : block ? "저장 뒤 인쇄" : label}
      </button>
      {why && why !== PRINT_STALE && <Why className="muted" text={why}>인쇄 안 되는 원인</Why>}
    </span>
  );
}

/** 뒤로·앞으로 가기로 화면이 바뀌었는가. 인쇄 화면이 다시 그려질 때 읽고 지운다 */
let travelled = false;
if (typeof window !== "undefined") window.addEventListener("popstate", () => (travelled = true));

/**
 * 뒤로·앞으로 가서 되살아난 인쇄 화면은 떠날 때의 옛 내용이다. 새로 받고, 다 받을 때까지 인쇄를 막는다.
 * 되살아나는 길은 둘: 브라우저가 문서째 되살림(pageshow persisted), Next 가 갖고 있던 화면을 다시 그림(popstate 뒤 새로 붙음).
 */
function useFreshPage() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const asked = useRef(false);
  useLayoutEffect(() => {
    let timer = 0;
    const renew = () => {
      asked.current = true;
      markStale(true);
      // 한 박자 뒤에 새로 받는다: Next 도 되살아날 때 갖고 있던 화면을 다시 놓는데, 그보다 먼저 부르면 새로 받기가 버려진다
      timer = window.setTimeout(() => start(() => router.refresh()));
    };
    const onShow = (e: PageTransitionEvent) => e.persisted && renew();
    if (travelled) renew();
    travelled = false;
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pageshow", onShow);
      window.clearTimeout(timer);
      if (asked.current) travelled = true; // 다 받기 전에 떨어졌으면 다시 붙을 때 새로 받는다
      markStale(false);
    };
  }, [router]);
  // 새로 받기를 시작하면 pending 이 켜졌다가, 새 내용이 화면에 놓이면 꺼진다
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !pending && asked.current) {
      asked.current = false;
      markStale(false);
    }
    was.current = pending;
  }, [pending]);
}

/**
 * 인쇄가 막혔을 때 브라우저 인쇄(Ctrl+P)를 하면 인쇄 문서 대신 찍히는 안내. 인쇄 단추나 인쇄 문서(.print-doc)가 있는 화면마다 함께 둔다.
 * 옛 모습으로 되살아난 화면을 새로 받는 일(useFreshPage)도 여기서 한다: 인쇄 화면마다 반드시 있는 부품이라 빠지는 화면이 없다
 */
export function PrintUnsaved() {
  useFreshPage();
  return <p className="print-doc print-unsaved" aria-hidden="true">{usePrintBlock() || PRINT_BLOCKED}</p>;
}

/** 서버가 새 값으로 다시 채워 보낸 화면(저장 전)이라는 표시. 떠 있는 동안 인쇄를 막는다 */
export function UnsavedPage({ when }: { when: boolean }) {
  useEffect(() => (when ? holdPage() : undefined), [when]);
  return null;
}
