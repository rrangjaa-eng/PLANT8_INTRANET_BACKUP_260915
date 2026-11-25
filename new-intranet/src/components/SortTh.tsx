import Link from "next/link";
import type { ThHTMLAttributes } from "react";
import { qs } from "@/lib/form";
import { nextSort, sortParams, type Sort } from "@/lib/sort";

/** 정렬 머리글이 주소를 만드는 데 쓰는 것: 지금 화면 주소와 검색 조건, 지금 정렬 */
export type SortCtx = { base: string; params: Record<string, string | number | undefined | null>; sort: Sort | undefined };

/**
 * 누르면 정렬되는 표 머리글. 한 번 오름차순(▲), 두 번 내림차순(▼), 세 번 원래 순서.
 * 정렬을 바꾸면 첫 쪽부터 다시 보여 준다(params 에 page 를 넣지 않는다).
 */
export function SortTh({ k, ctx, children, className, title, ...th }: { k: string; ctx: SortCtx } & ThHTMLAttributes<HTMLTableCellElement>) {
  const on = ctx.sort?.key === k ? ctx.sort.dir : undefined;
  const next = nextSort(ctx.sort, k);
  const href = ctx.base + qs({ ...ctx.params, sort: undefined, dir: undefined, ...sortParams(next) });
  const hint = on === "asc" ? "오름차순으로 정렬됨. 누르면 내림차순" : on === "desc" ? "내림차순으로 정렬됨. 누르면 원래 순서" : "누르면 오름차순 정렬";
  return (
    <th {...th} className={["sortable", on ? "sorted" : "", className ?? ""].filter(Boolean).join(" ")} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : undefined}>
      <Link href={href} scroll={false} title={title ? `${title} (${hint})` : hint}>
        {children}
        <span className="arr" aria-hidden="true">{on === "desc" ? "▼" : "▲"}</span>
      </Link>
    </th>
  );
}
