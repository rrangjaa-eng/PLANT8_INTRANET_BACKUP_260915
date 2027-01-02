"use client";
import { useLayoutEffect, useRef } from "react";
import { Icon } from "./Icon";
import { RAIL_FOLD_QUERY, RAIL_FOLD_QUERY_BIG, railFor } from "@/lib/breakpoints";

/**
 * 옛 인트라넷의 ☰ 단추: 왼쪽 메뉴를 아이콘만 남기고 접거나 다시 편다. 고른 상태는 쿠키에 남아 다음 화면에서도 그대로다.
 * 고른 적 없는 사람의 메뉴는 좁은 창에서 접는다. 기준은 breakpoints.ts 의 railFoldBelow(「크게 보기」는 railFoldBelowBig).
 * 메뉴를 펼쳐 두어도 목록 표가 옆으로 밀리지 않는지는 tests/list-cols-1229.test.ts 가 1200px 창부터 본다.
 */
export function RailToggle({ chosen }: { chosen: boolean }) {
  // 직접 고른 선택(쿠키, 또는 이 화면에서 방금 누른 것)이 자동 접힘보다 먼저다.
  const picked = useRef(chosen);
  // 처음 연 화면은 그리기 전에 layout 의 스크립트가 먼저 접는다. 여기는 로그인 뒤처럼 화면만 갈아 끼운 때와 창 크기를 바꾼 때
  useLayoutEffect(() => {
    if (picked.current) return;
    const shell = document.querySelector<HTMLElement>(".shell");
    if (!shell) return;
    const normal = window.matchMedia(RAIL_FOLD_QUERY), big = window.matchMedia(RAIL_FOLD_QUERY_BIG);
    const apply = () => {
      if (!picked.current) shell.dataset.rail = railFor(!!shell.dataset.big, (q) => window.matchMedia(q).matches);
    };
    apply();
    // 창 크기·확대 비율을 바꾸거나 「크게 보기」를 켜고 꺼도 따라간다(처음 연 순간만 보면 그 뒤에 표가 좁아진다).
    normal.addEventListener("change", apply);
    big.addEventListener("change", apply);
    const seen = new MutationObserver(apply);
    seen.observe(shell, { attributeFilter: ["data-big"] });
    return () => {
      normal.removeEventListener("change", apply);
      big.removeEventListener("change", apply);
      seen.disconnect();
    };
  }, []);
  function toggle() {
    const shell = document.querySelector<HTMLElement>(".shell");
    if (!shell) return;
    picked.current = true;
    const mini = shell.dataset.rail !== "mini";
    shell.dataset.rail = mini ? "mini" : "wide";
    document.cookie = `rail=${mini ? "mini" : "wide"}; path=/; max-age=31536000; samesite=lax`;
  }
  return (
    <button type="button" className="rail-toggle" onClick={toggle} aria-label="왼쪽 메뉴 접기/펴기" title="메뉴 접기/펴기">
      <Icon of="menu" />
    </button>
  );
}
