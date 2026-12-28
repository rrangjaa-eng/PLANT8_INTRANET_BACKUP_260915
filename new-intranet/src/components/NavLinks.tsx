"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AwaitingBadge } from "./Awaiting";

export const ICON: Record<string, string> = {
  check: "M3 10.5l4.5 4.5L17 5.5",
  menu: "M3 5h14M3 10h14M3 15h14",
  folder: "M2 4h5l2 2h9v10H2z",
  pen: "M3 15l1-4 8-8 3 3-8 8zM11 4l3 3",
  card: "M2 5h16v10H2zM2 8h16",
  plus: "M3 3h14v14H3zM10 6v8M6 10h8",
  user: "M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 17c0-3 3-5 6-5s6 2 6 5",
  building: "M5 2h10v16H5zM8 5h1M11 5h1M8 8h1M11 8h1M8 11h1M11 11h1M9 18v-3h2v3",
  // 접힌 메뉴에서는 그림만 보이므로 메뉴마다 그림이 달라야 한다
  forward: "M3 10h10M9 6l4 4-4 4M17 4v12",
  table: "M3 4h14v12H3zM3 8h14M3 12h14M8 4v12",
  wallet: "M2 5h14v11H2zM2 8h16v5h-5a2.5 2.5 0 0 1 0-5",
  users: "M7 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2 16c0-2.5 2.2-4 5-4s5 1.5 5 4M13 9a2.3 2.3 0 1 0 0-4.6M14.5 12.2c2 .4 3.5 1.8 3.5 3.8",
  clock: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 6v4l3 2",
  idcard: "M2 4h16v12H2zM7 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4.5 13.2c0-1.4 1.1-2.2 2.5-2.2s2.5.8 2.5 2.2M12 8h4M12 11h4",
  gear: "M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM10 2v3M10 15v3M2 10h3M15 10h3M4 4l2 2M14 14l2 2M4 16l2-2M14 6l2-2",
};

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
          </Link>
        </li>
      ))}
    </ul>
  );
}
