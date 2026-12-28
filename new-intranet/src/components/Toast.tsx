"use client";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 화면 아래에 뜨는 안내. 띄우는 곳이 여럿(줄 저장 결과·새 줄·못 채운 내용)이라 저마다 같은 자리에 고정하면 서로 가린다(5차 검토 65).
 * 자리는 이 상자(.toasts) 하나고, 안내는 그 안에 차례로 쌓인다. 안내를 띄우는 부품은 모두 이것을 쓴다(row-toast 를 직접 그리지 않는다).
 * tone: msg 는 잘됨(읽어 주기만 함), error 는 알아야 할 것(바로 읽어 줌)
 */
export function Toast({ tone, className = "", onClose, children }: { tone: "msg" | "error"; className?: string; /** 있으면 × 단추 */ onClose?: () => void; children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(hostOf()), []);
  if (!host) return null;
  return createPortal(
    <div className={`row-toast flash ${tone} ${className}`.trim()} role={tone === "error" ? "alert" : "status"}>
      {children}
      {onClose && <button type="button" className="row-toast-x" onClick={onClose} aria-label="안내 닫기">×</button>}
    </div>,
    host,
  );
}

function hostOf(): HTMLElement {
  const was = document.querySelector<HTMLElement>("body > .toasts");
  if (was) return was;
  const el = document.createElement("div");
  el.className = "toasts";
  document.body.append(el);
  return el;
}
