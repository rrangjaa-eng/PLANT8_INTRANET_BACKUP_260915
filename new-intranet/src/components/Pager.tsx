import Link from "next/link";
import { qs } from "@/lib/form";
import { LinkWait } from "./LinkWait";

/** 휴대폰 폭에서 보이는 쪽 번호 수: 현재 쪽 둘레 다섯 개만 한 줄에 (열 개는 두 줄로 갈라졌다, 균형-21) */
export const PHONE_PAGES = 5;

/** 휴대폰에서 보일 쪽 번호의 처음과 끝: 현재 쪽을 가운데에 두고 PHONE_PAGES 개 */
export function phoneWindow(page: number, pages: number): [number, number] {
  const lo = Math.max(1, Math.min(page - Math.floor(PHONE_PAGES / 2), pages - PHONE_PAGES + 1));
  return [lo, Math.min(pages, lo + PHONE_PAGES - 1)];
}

/**
 * 쪽 이동. PC 폭은 열 쪽씩 묶어 보이고 ‹ › 는 앞뒤 묶음으로 간다.
 * 휴대폰 폭은 현재 쪽 둘레 다섯 쪽만 보이고 ‹ › 는 그 앞뒤 쪽으로 간다(.far·.pc 는 휴대폰에서, .mo 는 PC에서 CSS가 숨긴다).
 */
export function Pager({ base, page, total, per, params }: { base: string; page: number; total: number; per: number; params: Record<string, string> }) {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages <= 1) return null;
  const block = Math.floor((page - 1) / 10);
  const start = block * 10 + 1;
  const end = Math.min(pages, start + 9);
  const [lo, hi] = phoneWindow(page, pages);
  const href = (p: number) => base + qs({ ...params, page: p });
  const items: React.ReactNode[] = [];
  if (start > 1) items.push(<Link key="prev" className="pc" href={href(start - 1)} aria-label={`${start - 1}페이지`}>‹<LinkWait /></Link>);
  if (lo > 1) items.push(<Link key="mprev" className="mo" href={href(lo - 1)} aria-label={`${lo - 1}페이지`}>‹<LinkWait /></Link>);
  // PC 묶음과 휴대폰 창을 함께 담는다(휴대폰 창이 PC 묶음 밖으로 걸칠 때도 그 번호가 있어야 한다)
  for (let p = Math.min(start, lo); p <= Math.max(end, hi); p++) {
    const cls = [p < start || p > end ? "mo" : "", p < lo || p > hi ? "far" : ""].filter(Boolean).join(" ") || undefined;
    items.push(p === page ? <span key={p} className={cls ? `cur ${cls}` : "cur"} aria-current="page">{p}</span> : <Link key={p} className={cls} href={href(p)}>{p}<LinkWait /></Link>);
  }
  if (hi < pages) items.push(<Link key="mnext" className="mo" href={href(hi + 1)} aria-label={`${hi + 1}페이지`}>›<LinkWait /></Link>);
  if (end < pages) items.push(<Link key="next" className="pc" href={href(end + 1)} aria-label={`${end + 1}페이지`}>›<LinkWait /></Link>);
  return <nav className="pager" aria-label="페이지 이동">{items}</nav>;
}
