"use client";
import { useRef, type PointerEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ICON } from "@/lib/icons";
import { Icon } from "./Icon";
import { LinkWait } from "./LinkWait";
import { AwaitingBadge } from "./Awaiting";


/** 옛 인트라넷 왼쪽 메뉴와 같은 순서·모양. 지금 화면의 메뉴는 밝게 표시한다. */
export function NavLinks({ items }: { items: { href: string; label: string; icon: keyof typeof ICON }[] }) {
  const path = usePathname();
  const cur = items
    .filter((i) => path === i.href || path.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  // 마우스를 올린 메뉴로 미끄러지는 연한 바탕(.glide). 고른 메뉴 위에서는 이미 바탕이 있어 감춘다
  const glide = useRef<HTMLLIElement>(null);
  const over = (e: PointerEvent) => {
    const g = glide.current;
    const li = (e.target as Element).closest("li");
    if (!g || !li || e.pointerType !== "mouse") return;
    if (li.classList.contains("on")) return g.classList.remove("show", "slide");
    g.classList.toggle("slide", g.classList.contains("show")); // 처음 나타날 때는 앞 자리에서 날아오지 않게
    g.style.setProperty("--y", `${li.offsetTop}px`);
    g.style.setProperty("--h", `${li.offsetHeight}px`);
    g.classList.add("show");
  };
  return (
    <ul className="menu" onPointerOver={over} onPointerLeave={() => glide.current?.classList.remove("show", "slide")}>
      <li ref={glide} className="glide" role="presentation" />
      {items.map((i) => (
        <li key={i.href} className={i.href === cur ? "on" : undefined}>
          <Link href={i.href} aria-current={i.href === cur ? "page" : undefined}>
            <Icon of={i.icon} />
            <span className="label">{i.label}</span>
            {i.href === "/inbox" ? <AwaitingBadge /> : null}
            <LinkWait />
          </Link>
        </li>
      ))}
    </ul>
  );
}
