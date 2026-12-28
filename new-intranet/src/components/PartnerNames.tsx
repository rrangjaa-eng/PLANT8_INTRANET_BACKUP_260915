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
    const look = (e: Pick<Event, "target">) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.getAttribute("list") !== PARTNER_LIST) return;
      const q = el.value.trim();
      if (q === asked) return;
      asked = q;
      ctl?.abort();
      if (!q) return setNames([]);
      ctl = new AbortController();
      fetch(`/partners/names?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => {
          if (!r.ok || !r.headers.get("content-type")?.includes("json")) throw new Error("업체 목록을 받지 못함");
          return r.json();
        })
        .then((list: string[]) => { if (asked === q) setNames(list); })
        // 목록을 못 받아도(연결 끊김·서버 오류) 이름은 직접 적을 수 있다. 같은 글자를 다시 적거나 칸을 다시 누르면 다시 묻는다
        .catch(() => { if (asked === q) asked = ""; });
    };
    // 다른 탭에서 업체를 등록하고 돌아왔을 수 있다: 같은 글자도 다시 묻고, 커서가 업체명 칸에 있으면 바로 묻는다
    const back = () => {
      asked = "";
      if (document.activeElement) look({ target: document.activeElement });
    };
    document.addEventListener("input", look);
    document.addEventListener("focusin", look);
    window.addEventListener("focus", back);
    return () => {
      ctl?.abort();
      document.removeEventListener("input", look);
      document.removeEventListener("focusin", look);
      window.removeEventListener("focus", back);
    };
  }, []);
  return <datalist id={PARTNER_LIST}>{names.map((n) => <option key={n} value={n} />)}</datalist>;
}

/**
 * 「업체등록에 없는 업체명」 안내. 새 탭에서 업체를 등록하고 이 탭으로 돌아오면 그 이름만 다시 물어 등록된 것을 뺀다.
 * 화면 전체를 새로 받지 않으므로 표에 적던 내용은 그대로다.
 */
export function UnknownPartners({ names }: { names: string[] }) {
  const [left, setLeft] = useState(names);
  const key = JSON.stringify(names);
  useEffect(() => {
    let gone = false;
    const all = JSON.parse(key) as string[];
    setLeft(all);
    if (!all.length) return;
    const ask = async () => {
      try {
        const r = await fetch("/partners/names", { method: "POST", headers: { "Content-Type": "application/json" }, body: key });
        if (r.ok && r.headers.get("content-type")?.includes("json") && !gone) setLeft(await r.json());
      } catch { /* 못 물었으면 안내를 그대로 둔다. 다음에 돌아올 때 다시 묻는다 */ }
    };
    window.addEventListener("focus", ask);
    return () => { gone = true; window.removeEventListener("focus", ask); };
  }, [key]);
  if (!left.length) return null;
  return (
    <div className="flash warn long-names" role="note">
      업체 등록에 없는 업체명이 있습니다. 등록해야 페이먼트를 올릴 수 있습니다(은행·계좌번호·예금주를 업체 등록에서 가져옵니다). 이미 등록한 업체면 이름을 똑같이 고쳐 주세요.{" "}
      {left.map((n) => <a key={n} className="btn small" href={`/partners?new=${encodeURIComponent(n)}`} target="_blank" rel="noopener">「{n}」 업체 등록</a>)}
    </div>
  );
}
