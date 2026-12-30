"use client";
/**
 * 내려받기 단추. 먼저 서버에 받을 수 있는지 묻고(check=1), 안 되면 단추 곁에 까닭을 띄운다:
 * 링크로 바로 열면 실패했을 때 글자만 있는 화면이 인트라넷을 덮는다.
 * download 를 단 진짜 링크라, 입력 화면 보호(InputGuard)가 화면을 떠나는 것으로 보지 않는다.
 */
import { useRef, useState } from "react";
import { callFiles } from "@/lib/fileClient";

/** 받을 수 있는지 묻는 주소 */
export const checkUrl = (href: string) => `${href}${href.includes("?") ? "&" : "?"}check=1`;

export function Download({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const asking = useRef(false);

  const get = async (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    setMsg("");
    const r = await callFiles(checkUrl(href));
    asking.current = false;
    setBusy(false);
    if (!r.ok) return setMsg(r.msg || "내려받지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
    const a = document.createElement("a");
    a.href = href;
    a.download = ""; // 이름은 서버가 정한다
    document.body.append(a);
    a.click();
    a.remove();
  };
  return (
    <>
      <a href={href} download className={className} aria-disabled={busy || undefined} data-wait={busy ? "준비 중" : undefined} onClick={get}>{children}</a>
      {msg && <span className="dl-msg" role="alert">{msg}</span>}
    </>
  );
}
