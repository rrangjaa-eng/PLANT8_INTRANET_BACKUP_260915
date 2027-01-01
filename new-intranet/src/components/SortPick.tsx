"use client";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import type { SortDir } from "@/lib/sort";

export type SortItem = { k: string; label: string; asc: string; desc: string };
/** 휴대폰의 「정렬」 칸: 고르면 오름차순, 옆 단추로 차례를 뒤집는다. 표 머리글의 정렬처럼 뒤로 가기 기록에 남기지 않는다(InputGuard).
 *  위에 「검색 조건」 단추(FilterFold)가 있으면 그 옆으로 옮겨 한 줄에 놓는다. 표가 둘인 화면에서는 첫 표만 옮긴다 */
export function SortPick({ items, now, dir, none }: { items: SortItem[]; now: string; dir: SortDir; none: string }) {
  const router = useRouter();
  const [busy, go] = useTransition();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>(".ff-sort:not([data-used])");
    if (!el) return;
    el.dataset.used = "1";
    setSlot(el);
    return () => { delete el.dataset.used; };
  }, []);
  const at = items.find((x) => x.k === now);
  const to = (href: string) => go(() => router.replace(href, { scroll: false }));
  const pick = (
    <span className="m-sort" data-sorting={busy || undefined} aria-busy={busy || undefined}>
      <label>정렬
        <select key={now} defaultValue={now} onChange={(e) => to(items.find((x) => x.k === e.target.value)?.asc ?? none)}>
          <option value="">기본 순서</option>
          {items.map((x) => <option key={x.k} value={x.k}>{x.label}</option>)}
        </select>
      </label>
      {at && <button type="button" className="btn" onClick={() => to(dir === "asc" ? at.desc : at.asc)}>{dir === "asc" ? "▲ 오름차순" : "▼ 내림차순"}</button>}
    </span>
  );
  return slot ? createPortal(pick, slot) : pick;
}
