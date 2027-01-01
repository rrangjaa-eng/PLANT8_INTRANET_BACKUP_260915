"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { withoutFlash } from "@/lib/flashParams";

const KEY = "p8list:";
/** 보던 검색 조건·쪽을 기억하는 목록 (FormKeeper가 목록 화면을 열 때마다 주소를 적어 둔다) */
export const LISTS = ["/projects", "/payments", "/cards"];

export function rememberList(pathname: string, query: string) {
  if (!LISTS.includes(pathname)) return;
  const s = withoutFlash(query);
  try {
    sessionStorage.setItem(KEY + pathname, pathname + (s ? `?${s}` : ""));
  } catch {
    /* 저장 공간을 못 쓰는 브라우저에서는 조건 없는 목록으로 간다 */
  }
}

/** 기억해 둔 목록 주소. 없으면(주소를 바로 열었을 때) "" */
const listOf = (base: string) => {
  try {
    const saved = sessionStorage.getItem(KEY + base);
    return saved && (saved === base || saved.startsWith(base + "?")) ? saved : "";
  } catch {
    return "";
  }
};

/** 저장한 뒤에도 보던 목록으로 돌아가게 폼에 담는 숨은 칸(서버는 form.backTo 로 읽는다) */
export function ListBack({ base }: { base: string }) {
  const [back, setBack] = useState("");
  useEffect(() => setBack(listOf(base)), [base]);
  return <input type="hidden" name="back" value={back} />;
}

/**
 * 「목록」 단추: 방금 보던 목록의 연도·검색·쪽으로 돌아간다 (예전에는 늘 올해 1쪽으로 갔다).
 * 기억해 둔 주소가 없으면(주소를 바로 열었을 때) 조건 없는 목록으로 간다.
 */
export function ListLink({ base, className, children }: { base: string; className?: string; children: React.ReactNode }) {
  const [href, setHref] = useState(base);
  useEffect(() => setHref(listOf(base) || base), [base]);
  return <Link className={className} href={href}>{children}</Link>;
}
