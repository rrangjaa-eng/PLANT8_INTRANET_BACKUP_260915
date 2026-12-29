"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ICON } from "@/lib/icons";
import { LinkWait } from "./LinkWait";
import { AwaitingBadge } from "./Awaiting";


/** 옛 인트라넷 왼쪽 메뉴와 같은 순서·모양. 지금 화면의 메뉴는 밝게 표시한다. */
export function NavLinks({ items }: { items: { href: string; label: string; icon: keyof typeof ICON }[] }) {
  const path = usePathname();
  const cur = items
    .filter((i) => path === i.href || path.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <ul className="menu">
      {items.map((i) => (
        <li key={i.href} className={i.href === cur ? "on" : undefined}>
          <Link href={i.href} aria-current={i.href === cur ? "page" : undefined}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={ICON[i.icon]} /></svg>
            <span className="label">{i.label}</span>
            {i.href === "/inbox" ? <AwaitingBadge /> : null}
            <LinkWait />
          </Link>
        </li>
      ))}
    </ul>
  );
}
