"use client";
import { useEffect } from "react";

/** 옛 인트라넷의 ☰ 단추: 왼쪽 메뉴를 아이콘만 남기고 접거나 다시 편다. 고른 상태는 쿠키에 남아 다음 화면에서도 그대로다. */
export function RailToggle({ chosen }: { chosen: boolean }) {
  // 한 번도 고르지 않은 사람은 화면이 좁을 때(1300px 미만) 접힌 상태로 시작한다. 직접 고른 뒤에는 그 선택을 따른다.
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>(".shell");
    if (!chosen && shell && window.innerWidth < 1300 && window.innerWidth > 760) shell.dataset.rail = "mini";
  }, [chosen]);
  function toggle() {
    const shell = document.querySelector<HTMLElement>(".shell");
    if (!shell) return;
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
