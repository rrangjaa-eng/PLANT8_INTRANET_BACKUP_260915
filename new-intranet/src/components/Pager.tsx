import Link from "next/link";
import { qs } from "@/lib/form";

export function Pager({ base, page, total, per, params }: { base: string; page: number; total: number; per: number; params: Record<string, string> }) {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages <= 1) return null;
  const block = Math.floor((page - 1) / 10);
  const start = block * 10 + 1;
  const end = Math.min(pages, start + 9);
  const href = (p: number) => base + qs({ ...params, page: p });
  const items: React.ReactNode[] = [];
  if (start > 1) items.push(<Link key="prev" href={href(start - 1)}>‹</Link>);
  for (let p = start; p <= end; p++)
    items.push(p === page ? <span key={p} className="cur">{p}</span> : <Link key={p} href={href(p)}>{p}</Link>);
  if (end < pages) items.push(<Link key="next" href={href(end + 1)}>›</Link>);
  return <nav className="pager" aria-label="쪽 이동">{items}</nav>;
}
