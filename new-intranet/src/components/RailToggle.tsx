"use client";
import { useEffect, useRef } from "react";
import { BREAKPOINTS, PC_MIN_QUERY } from "@/lib/breakpoints";

/**
 * 이 폭보다 좁은 PC 화면(휴대폰 폭 760px 초과)에서는, 메뉴를 직접 고른 적 없는 사람에게 왼쪽 메뉴를 아이콘만 남기고 접는다.
 * 기준은 가장 넓은 표인 프로젝트 목록(「삭제」 칸까지)이 펼친 메뉴(168px) 옆에서도 승인 네 칸까지 여유 있게 들어가는 폭이다(가장 좁게는 1395px).
 * 칸 폭은 globals.css 「목록 칸 폭」이 정하고, 그 합이 이 기준에 드는지 tests/list-cols-1229.test.ts 가 본다.
 * (예전엔 「삭제」 칸 없는 17칸으로, 그때 자료로만 재서 지울 줄이 있거나 합계가 큰 해에는 1440px 에서 17~33px 넘쳤다)
 */
export const RAIL_FOLD_BELOW = BREAKPOINTS.railFoldBelow;
const FOLD_QUERY = `${PC_MIN_QUERY} and (max-width: ${RAIL_FOLD_BELOW - 1}px)`;

/** 옛 인트라넷의 ☰ 단추: 왼쪽 메뉴를 아이콘만 남기고 접거나 다시 편다. 고른 상태는 쿠키에 남아 다음 화면에서도 그대로다. */
export function RailToggle({ chosen }: { chosen: boolean }) {
  // 직접 고른 선택(쿠키, 또는 이 화면에서 방금 누른 것)이 자동 접힘보다 먼저다.
  const picked = useRef(chosen);
  useEffect(() => {
    if (picked.current) return;
    const mq = window.matchMedia(FOLD_QUERY);
    const apply = () => {
      const shell = document.querySelector<HTMLElement>(".shell");
      if (!picked.current && shell) shell.dataset.rail = mq.matches ? "mini" : "wide";
    };
    apply();
    // 창 크기를 바꾸거나 확대 비율을 바꿔도 따라간다(처음 연 순간만 보던 예전 방식은 창을 줄이면 표가 밀렸다).
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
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
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" /></svg>
    </button>
  );
}
