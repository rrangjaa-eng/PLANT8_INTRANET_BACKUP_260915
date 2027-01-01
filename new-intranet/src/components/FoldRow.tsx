"use client";
import { useState, type ReactNode } from "react";

/** 합계 줄. 휴대폰에서는 이름과 중요한 값만 한 줄로 보이고, 누르면 모든 값이 펼쳐진다. PC·인쇄는 늘 다 보인다(globals.css tr.fold) */
export function FoldRow({ label, more, span, className = "", children }: { label: string; /** 펼쳤을 때만 보이는 이름 뒤 설명 */ more?: string; span: number; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <tr className={["total", className, open ? "" : "fold"].filter(Boolean).join(" ")}>
      <td colSpan={span} className="l m-title">
        {label}{more && <span className="more">{more}</span>}
        <button type="button" className="fold-tap" aria-expanded={open} aria-label={`${label} 금액 ${open ? "접기" : "모두 보기"}`} onClick={() => setOpen(!open)} />
      </td>
      {children}
    </tr>
  );
}
