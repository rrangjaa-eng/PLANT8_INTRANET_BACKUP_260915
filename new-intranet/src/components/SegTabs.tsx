"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * 화면 위 탭(전체/내 등록, 결재 대기/캘린더 …)의 틀. 고른 탭으로 미끄러지는 흰 조각(.seg-ind)의 자리를 재어 CSS 이름(--x·--w)으로 넘긴다.
 * 목록의 「전체/내 등록」은 조건이 바뀌어 화면을 새로 연다(InputGuard): 떠날 때 조각 자리를 적어 두고 새 화면에서 그 자리부터 미끄러진다.
 * 자리를 재기 전에는(처음 그려질 때, 스크립트가 꺼진 때) 고른 탭이 스스로 흰 바탕을 갖는다(globals.css 「탭」).
 */
const KEY = "p8-seg";
const FRESH = 10_000; // 떠난 지 오래면(다른 일을 하다 다시 옴) 움직이지 않는다
type Spot = { at: string; x: string; w: string; t: number };
function takeSpot(): Spot | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Spot | null;
    sessionStorage.removeItem(KEY);
    return s && s.at === location.pathname && Date.now() - s.t < FRESH ? s : null;
  } catch {
    return null; // 저장소를 막아 둔 브라우저
  }
}

export function SegTabs({ children }: { children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!on || !on.offsetWidth) return void delete el.dataset.on;
      const put = (x: string, w: string) => {
        el.style.setProperty("--x", x);
        el.style.setProperty("--w", w);
      };
      const x = `${on.offsetLeft}px`, w = `${on.offsetWidth}px`;
      if (!el.dataset.on) {
        const from = takeSpot();
        put(from?.x ?? x, from?.w ?? w);
        el.dataset.on = "still"; // 처음 자리를 잡을 때는 왼쪽 끝에서 날아오지 않게
        void el.offsetWidth;
        el.dataset.on = "slide";
      }
      put(x, w);
    };
    place();
    const ro = new ResizeObserver(place); // 폭이 바뀌거나 글꼴이 늦게 들어올 때
    for (const a of el.children) ro.observe(a);
    return () => ro.disconnect();
  }, [children]);
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el) return;
    const at = location.pathname;
    const keepSpot = () => {
      if (!el.dataset.on) return;
      const spot: Spot = { at, x: el.style.getPropertyValue("--x"), w: el.style.getPropertyValue("--w"), t: Date.now() };
      try {
        sessionStorage.setItem(KEY, JSON.stringify(spot));
      } catch {}
    };
    addEventListener("pagehide", keepSpot);
    return () => {
      removeEventListener("pagehide", keepSpot);
      keepSpot(); // 「결재 대기 ↔ 캘린더」처럼 화면 틀이 통째로 바뀌는 탭
    };
  }, []);
  return <nav ref={nav} className="seg-tabs" aria-label="보기"><i className="seg-ind" aria-hidden="true" />{children}</nav>;
}
