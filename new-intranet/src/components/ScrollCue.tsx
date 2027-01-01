"use client";
import { useEffect } from "react";

const TEXT = "표를 옆으로 밀면 나머지 칸이 표시됩니다 →";
const WRAPS = ".tbl-wrap, .taxrules";

/** 표 틀 하나를 보고 안내를 붙이거나 숨긴다 */
function mark(w: HTMLElement) {
  // 카드로 바뀐 표(휴대폰 목록)는 밀 것이 없다
  const tbl = w.querySelector("table");
  const cards = !!tbl && getComputedStyle(tbl).display !== "table";
  const over = !cards && w.scrollWidth > w.clientWidth + 8;
  // 머리글 붙이기(불편-85): 옆으로 넘치지 않는 표는 창을 내릴 때, 넘치는 표는 표 틀 안을 내릴 때 머리글이 위에 붙는다(globals.css 「표 머리글 붙이기」)
  if (w.classList.contains("tbl-wrap")) {
    w.dataset.head = cards ? "none" : w.scrollWidth > w.clientWidth + 1 ? "inner" : "page";
    w.style.setProperty("--head-h", `${tbl?.tHead?.offsetHeight ?? 0}px`);
  }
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
}

/**
 * 표 틀(.tbl-wrap)의 폭을 보고 하는 일 둘: 머리글을 어디에 붙일지와 그 높이를 적고(data-head·--head-h), 휴대폰 폭에서 옆으로 넘치는 표 위에 「옆으로 밀면 더 보입니다」를 붙인다.
 * 카드로 바뀌는 표는 넘치지 않으므로 붙지 않는다. 한 번 밀면 사라진다. 글은 CSS(.scroll-cue)가 휴대폰 폭에서만 보여 준다.
 * 언제 잴지 시간을 두고 짐작하지 않는다: 표 틀과 표의 크기가 바뀔 때마다(처음 그려질 때·폭이 바뀔 때·칸이 늦게 채워질 때)
 * ResizeObserver 가 알려 주고, 새로 생긴 표 틀은 MutationObserver 가 찾아 지켜보며, 화면에서 빠진 표는 그만 지켜본다.
 */
export function ScrollCue() {
  useEffect(() => {
    /** 위에 붙는 안내의 높이: 표 머리글이 그 아래에 붙는다(globals.css --stick-h) */
    const stick = () => document.documentElement.style.setProperty("--stick-h", `${Math.max(0, ...[...document.querySelectorAll<HTMLElement>(".flash-stick:not(.past)")].map((x) => x.offsetHeight))}px`);
    const ro = new ResizeObserver((entries) => {
      stick();
      const wraps = new Set<HTMLElement>();
      for (const e of entries) {
        const w = (e.target as HTMLElement).closest<HTMLElement>(WRAPS);
        if (w) wraps.add(w);
      }
      wraps.forEach(mark);
    });
    const watched = new Set<Element>();
    const scan = () => {
      // 화면에서 빠진 표는 그만 지켜본다(지켜보는 동안은 지난 화면의 표가 메모리에 남는다)
      for (const el of watched) {
        if (!el.isConnected) {
          ro.unobserve(el);
          watched.delete(el);
        }
      }
      stick();
      document.querySelectorAll(".flash-stick").forEach((el) => { if (!watched.has(el)) { watched.add(el); ro.observe(el); } });
      document.querySelectorAll<HTMLElement>(WRAPS).forEach((w) => {
        const tbl = w.querySelector("table");
        for (const el of [w, tbl]) {
          if (el && !watched.has(el)) {
            watched.add(el);
            ro.observe(el); // 지켜보기 시작할 때 한 번 알려 준다
          }
        }
      });
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  return null;
}
