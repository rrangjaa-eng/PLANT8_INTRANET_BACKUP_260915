import Link from "next/link";
import { Children, isValidElement, type ReactElement, type ReactNode, type ThHTMLAttributes } from "react";
import { qs } from "@/lib/form";
import { SortPick, type SortItem } from "./SortPick";
import { nextSort, sortParams, type Sort } from "@/lib/sort";

/** 정렬 머리글이 주소를 만드는 데 쓰는 것: 지금 화면 주소와 검색 조건, 지금 정렬 */
export type SortCtx = { base: string; params: Record<string, string | number | undefined | null>; sort: Sort | undefined };

/**
 * 누르면 정렬되는 표 머리글. 한 번 오름차순(▲), 두 번 내림차순(▼), 세 번 원래 순서.
 * 정렬을 바꾸면 첫 쪽부터 다시 보여 준다(params 에 page 를 넣지 않는다).
 */
type SortThProps = { k: string; ctx: SortCtx; /** 아래 작은 줄에 적힌 다른 값(팀 칸의 등록자)으로도 정렬한다 */ sub?: { k: string; label: string } } & ThHTMLAttributes<HTMLTableCellElement>;
const sortHref = (ctx: SortCtx, s: Sort | undefined) => ctx.base + qs({ ...ctx.params, sort: undefined, dir: undefined, ...sortParams(s) });
export function SortTh({ k, ctx, sub, children, className, title, ...th }: SortThProps) {
  const at = sub && ctx.sort?.key === sub.k ? sub.k : k;
  const on = ctx.sort?.key === at ? ctx.sort.dir : undefined;
  const href = sortHref(ctx, nextSort(ctx.sort, k));
  const hint = on === "asc" ? "오름차순으로 정렬됨. 누르면 내림차순" : on === "desc" ? "내림차순으로 정렬됨. 누르면 원래 순서" : "누르면 오름차순 정렬";
  return (
    <th {...th} className={["sortable", on ? "sorted" : "", className ?? ""].filter(Boolean).join(" ")} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : undefined}>
      <Link href={href} scroll={false} title={title ? `${title} (${hint})` : hint}>
        {children}
        <span className="arr" aria-hidden="true">{on === "desc" ? "▼" : "▲"}</span>
      </Link>
      {sub && <Link className="sub" href={sortHref(ctx, nextSort(ctx.sort, sub.k))} scroll={false} title={`누르면 ${sub.label} 순서로 정렬`}>{sub.label}</Link>}
    </th>
  );
}

/** 머리글에 적힌 이름. 작은 줄(.sub)은 빼고, 두 줄 머리글의 위 줄 이름(.grp-of)은 함께 읽는다 */
function wordsOf(n: ReactNode): string {
  return Children.toArray(n).map((x) => {
    if (typeof x === "string" || typeof x === "number") return String(x);
    if (!isValidElement(x)) return "";
    const p = (x as ReactElement<{ className?: string; children?: ReactNode }>).props;
    return p.className === "sub" ? "" : wordsOf(p.children);
  }).join("");
}
function itemsOf(n: ReactNode): SortItem[] {
  return Children.toArray(n).flatMap((x) => {
    if (!isValidElement(x)) return [];
    const p = x.props as SortThProps;
    if (x.type !== SortTh) return itemsOf(p.children);
    const to = (k: string) => ({ k, asc: sortHref(p.ctx, { key: k, dir: "asc" }), desc: sortHref(p.ctx, { key: k, dir: "desc" }) });
    return [{ label: wordsOf(p.children).trim(), ...to(p.k) }, ...(p.sub ? [{ label: p.sub.label, ...to(p.sub.k) }] : [])];
  });
}
/**
 * 정렬하는 표의 머리(<thead> 대신). 휴대폰에서는 머리글이 없는 카드가 되므로 그 안의 SortTh 를 모아 「정렬」 고르는 칸 하나로 보인다.
 * 이름과 순서를 머리글에서 읽으므로 칸을 더하거나 빼도 따로 고칠 것이 없다. SortTh 를 다른 부품으로 감싸면 찾지 못한다.
 */
export function SortHead({ ctx, children }: { ctx: SortCtx; children: ReactNode }) {
  const items = itemsOf(children), on = items.find((x) => x.k === ctx.sort?.key);
  return <thead>{children}<tr className="sort-row"><td colSpan={99}><SortPick items={items} now={on?.k ?? ""} dir={on ? ctx.sort!.dir : "asc"} none={sortHref(ctx, undefined)} /></td></tr></thead>;
}
