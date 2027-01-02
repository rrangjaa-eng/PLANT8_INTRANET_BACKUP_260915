"use client";
import { useLayoutEffect, useRef } from "react";
import { Icon } from "./Icon";
import { BREAKPOINTS, RAIL_FOLD_QUERY } from "@/lib/breakpoints";

/**
 * 이 폭보다 좁은 PC 화면(휴대폰 폭 760px 초과)에서는, 메뉴를 직접 고른 적 없는 사람에게 왼쪽 메뉴를 아이콘만 남기고 접는다.
 * 기준은 사용자가 고른 값이다(2027-01-02): 노트북에서는 메뉴 이름보다 행사명이 한 줄로 길게 보이는 쪽. 표가 들어가는지만 보고 낮추지 않는다.
 * 메뉴를 직접 펼쳐 둔 사람도 목록 표가 옆으로 밀리지 않는지는 tests/list-cols-1229.test.ts 가 1200px 창부터 본다.
 */
export const RAIL_FOLD_BELOW = BREAKPOINTS.railFoldBelow;

/** 옛 인트라넷의 ☰ 단추: 왼쪽 메뉴를 아이콘만 남기고 접거나 다시 편다. 고른 상태는 쿠키에 남아 다음 화면에서도 그대로다. */
export function RailToggle({ chosen }: { chosen: boolean }) {
  // 직접 고른 선택(쿠키, 또는 이 화면에서 방금 누른 것)이 자동 접힘보다 먼저다.
  const picked = useRef(chosen);
  // 처음 연 화면은 그리기 전에 layout 의 스크립트가 먼저 접는다. 여기는 로그인 뒤처럼 화면만 갈아 끼운 때와 창 크기를 바꾼 때
  useLayoutEffect(() => {
    if (picked.current) return;
    const mq = window.matchMedia(RAIL_FOLD_QUERY);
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
      <Icon of="menu" />
    </button>
  );
}
