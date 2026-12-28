"use client";
import { useEffect, useState } from "react";

/** 업체명 칸이 list 로 가리키는 고르기 목록의 id */
export const PARTNER_LIST = "partner-names";

/**
 * 업체명 칸의 고르기 목록. 화면에 하나만 두고, list="partner-names" 인 칸에 글자를 적으면 그 글자가 든 업체만 서버에서 받아 채운다.
 * 예전에는 화면을 열 때마다 업체 이름을 5,000곳까지 한꺼번에 받아, 업체가 늘면 입력 화면이 무거워졌다.
 * 답이 늦게 온 앞 글자의 목록이 뒤 글자의 목록을 덮지 않게, 새 글자를 적으면 앞 요청을 버린다.
 */
export function PartnerNames() {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let asked = "", ctl: AbortController | null = null;
    const look = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.getAttribute("list") !== PARTNER_LIST) return;
      const q = el.value.trim();
      if (q === asked) return;
      asked = q;
      ctl?.abort();
      if (!q) return setNames([]);
      ctl = new AbortController();
      fetch(`/partners/names?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? r.json() : []))
        .then((list: string[]) => { if (asked === q) setNames(list); })
        // 목록을 못 받아도 이름은 직접 적을 수 있다. 같은 글자를 다시 적으면 다시 묻는다
        .catch(() => { if (asked === q) asked = ""; });
    };
    document.addEventListener("input", look);
    document.addEventListener("focusin", look);
    return () => {
      ctl?.abort();
      document.removeEventListener("input", look);
      document.removeEventListener("focusin", look);
    };
  }, []);
  return <datalist id={PARTNER_LIST}>{names.map((n) => <option key={n} value={n} />)}</datalist>;
}
