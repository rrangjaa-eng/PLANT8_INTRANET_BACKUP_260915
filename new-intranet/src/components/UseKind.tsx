"use client";
import { useState, type ReactNode } from "react";
import { USE_KINDS, type UseKind as Kind } from "@/lib/reserveRules";

/**
 * 리저브 「사용 내역 등록」의 종류. 「사용」일 때만 프로젝트·예정·확정 칸(children)이 보인다.
 * 환불·조정에는 프로젝트가 없어 그 칸을 통째로 끈다(꺼진 칸은 전송되지 않는다. CardKind 와 같은 방식). 예전엔 칸이 그대로 남아 있어 고른 프로젝트가 말없이 버려졌다.
 * money: 종류 옆에 늘 보이는 금액 칸
 */
export function UseKind({ start, money, children }: { start: Kind; money: ReactNode; children: ReactNode }) {
  const [kind, setKind] = useState<string>(start);
  const off = kind !== "사용";
  return (
    <>
      <label>종류
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{USE_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
      </label>
      {money}
      {/* 묶음의 테두리 없이 종류·금액과 같은 줄에 선다 */}
      <fieldset className="fields event-only" disabled={off} hidden={off} style={off ? undefined : { display: "contents" }}>{children}</fieldset>
    </>
  );
}
