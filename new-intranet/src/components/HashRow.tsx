"use client";
import { useEffect } from "react";

/**
 * 주소 끝의 #자리(항목 줄)로 왔을 때: 그 줄을 화면 가운데로 옮기고 첫 입력 칸에 초점을 둔다. 견적서의 항목 링크로 와서 바로 고칠 수 있게.
 * 고칠 수 없는 줄(칸이 없음)이면 옮기기만 한다. 온 줄은 잠깐이 아니라 떠날 때까지 옅게 칠해 어느 줄인지 보인다(.arrived).
 */
export function HashRow() {
  useEffect(() => {
    const go = () => {
      document.querySelectorAll("tr.arrived").forEach((x) => x.classList.remove("arrived"));
      const row = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (!row || row.tagName !== "TR") return;
      row.classList.add("arrived");
      row.scrollIntoView({ block: "center" });
      row.querySelector<HTMLElement>("select.cell, input.cell")?.focus({ preventScroll: true });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  return null;
}
