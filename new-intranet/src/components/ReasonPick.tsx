"use client";
import { useState } from "react";
import { REASON_ETC } from "@/lib/reasons";

export type Reason = { pick: string; typed: string };
/** 저장된 사유 한 줄 → 고르는 칸·적는 칸. 목록에 없는 글은 기타로 */
export function reasonOf(saved: string, options: readonly string[]): Reason {
  const s = saved.trim();
  return options.includes(s) ? { pick: s, typed: "" } : { pick: s ? REASON_ETC : "", typed: s };
}
/** 고른 것을 사람이 읽는 한 줄로 */
export const reasonShown = (r: Reason) => (r.pick === REASON_ETC ? r.typed : r.pick);

/**
 * 등록된 사유에서 고르는 칸. 「기타(직접 입력)」을 고르면 적는 칸이 나온다.
 * 목록에 없는 값(옛 자료의 자유 문장, 목록에서 뺀 사유)이 저장돼 있으면 기타로 열어 그 글을 보여 준다.
 */
export function ReasonPick(props: {
  name: string; textName: string; options: readonly string[]; value?: string; required?: boolean;
  label: string; textLabel: string; maxLength: number; onKind?: (etc: boolean) => void;
  /** 값을 바깥(다른 칸과 한 덩어리로 쥐는 부품)이 쥘 때 */
  held?: { v: Reason; set: (v: Reason) => void };
}) {
  const [mine, setMine] = useState(() => reasonOf(props.value ?? "", props.options));
  const { v: { pick, typed }, set } = props.held ?? { v: mine, set: setMine };
  return (
    <>
      <label>{props.label}{props.required ? " *" : ""}
        <select name={props.name} value={pick} required={props.required} onChange={(e) => { set({ pick: e.target.value, typed }); props.onKind?.(e.target.value === REASON_ETC); }}>
          <option value="">고르기</option>
          {props.options.map((o) => <option key={o}>{o}</option>)}
          <option>{REASON_ETC}</option>
        </select>
      </label>
      {pick === REASON_ETC && (
        <label>{props.textLabel} *
          <input name={props.textName} value={typed} required maxLength={props.maxLength} onChange={(e) => set({ pick, typed: e.target.value })} />
        </label>
      )}
    </>
  );
}
