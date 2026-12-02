"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

const KEY = "p8list:";
/** 보던 검색 조건·쪽을 기억하는 목록 (FormKeeper가 목록 화면을 열 때마다 주소를 적어 둔다) */
export const LISTS = ["/projects", "/payments", "/cards"];

export function rememberList(pathname: string, query: string) {
  if (!LISTS.includes(pathname)) return;
  const q = new URLSearchParams(query);
  q.delete("msg");
  q.delete("error");
  const s = q.toString();
  try {
    sessionStorage.setItem(KEY + pathname, pathname + (s ? `?${s}` : ""));
  } catch {
    /* 저장 공간을 못 쓰는 브라우저에서는 조건 없는 목록으로 간다 */
  }
}

/**
 * 「목록」 단추: 방금 보던 목록의 년도·검색·쪽으로 돌아간다 (U-09: 예전에는 늘 올해 1쪽으로 갔다).
 * 기억해 둔 주소가 없으면(주소를 바로 열었을 때) 조건 없는 목록으로 간다.
 */
export function ListLink({ base, className, children }: { base: string; className?: string; children: React.ReactNode }) {
  const [href, setHref] = useState(base);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(KEY + base);
      if (saved && (saved === base || saved.startsWith(base + "?"))) setHref(saved);
    } catch {
      /* 그대로 둔다 */
    }
  }, [base]);
  return <Link className={className} href={href}>{children}</Link>;
}
