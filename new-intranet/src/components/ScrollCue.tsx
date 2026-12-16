"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const TEXT = "표를 옆으로 밀면 나머지 칸이 보입니다 →";

/**
 * 휴대폰 폭에서 옆으로 넘치는 표 위에 「옆으로 밀면 더 보입니다」를 붙인다 (U-05).
 * 카드로 바뀌는 표는 넘치지 않으므로 붙지 않는다. 한 번 밀면 사라진다. 글은 CSS(.scroll-cue)가 휴대폰 폭에서만 보여 준다.
 */
export function ScrollCue() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  useEffect(() => {
    const mark = () => {
      document.querySelectorAll<HTMLElement>(".tbl-wrap, .taxrules").forEach((w) => {
        // 카드로 바뀐 표(휴대폰 목록)는 밀 것이 없다
        const tbl = w.querySelector("table");
        const cards = !!tbl && getComputedStyle(tbl).display !== "table";
        const over = !cards && w.scrollWidth > w.clientWidth + 8;
        const prev = w.previousElementSibling;
        let cue = prev instanceof HTMLElement && prev.classList.contains("scroll-cue") ? prev : null;
        if (!cue) {
          if (!over) return;
          cue = document.createElement("p");
          cue.className = "scroll-cue";
          cue.textContent = TEXT;
          w.before(cue);
          const made = cue;
          w.addEventListener("scroll", () => {
            if (w.scrollLeft <= 24) return;
            made.dataset.moved = "1";
            made.hidden = true;
          }, { passive: true });
        }
        cue.hidden = !over || cue.dataset.moved === "1";
      });
    };
    const timers = [setTimeout(mark, 50), setTimeout(mark, 600)];
    window.addEventListener("resize", mark);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", mark);
    };
  }, [pathname, query]);
  return null;
}
