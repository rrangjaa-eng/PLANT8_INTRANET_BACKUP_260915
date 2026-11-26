"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ICON } from "./NavLinks";

type Item = { href: string; label: string; icon: keyof typeof ICON };

/**
 * 휴대폰 폭(760px 이하)에서만 보이는 아래쪽 메뉴. 자주 쓰는 화면(tabs)은 바로, 나머지(more)는 「전체」를 눌러 연다.
 * PC 폭에서는 CSS가 통째로 숨기고 왼쪽 메뉴를 그대로 쓴다.
 */
export function TabBar({ tabs, more }: { tabs: Item[]; more: Item[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  // 다른 화면으로 넘어가면 「전체」 창을 닫는다
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const cur = [...tabs, ...more]
    .filter((i) => path === i.href || path.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const inMore = more.some((i) => i.href === cur);
  return (
    <>
      {open && (
        <div className="tab-sheet" role="dialog" aria-label="전체 메뉴">
          <button type="button" className="tab-dim" aria-label="전체 메뉴 닫기" onClick={() => setOpen(false)} />
          <ul>
            {more.map((i) => (
              <li key={i.href} className={i.href === cur ? "on" : undefined}>
                <Link href={i.href} aria-current={i.href === cur ? "page" : undefined}>
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d={ICON[i.icon]} /></svg>
                  {i.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <nav className="tabbar" aria-label="아래쪽 메뉴">
        {tabs.map((i) => (
          <Link key={i.href} href={i.href} className={!open && i.href === cur ? "on" : undefined} aria-current={i.href === cur ? "page" : undefined}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={ICON[i.icon]} /></svg>
            <span>{i.label}</span>
          </Link>
        ))}
        {more.length > 0 && (
          <button type="button" className={open || inMore ? "on" : undefined} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={ICON.menu} /></svg>
            <span>전체</span>
          </button>
        )}
      </nav>
    </>
  );
}
