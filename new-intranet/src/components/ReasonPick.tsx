"use client";
import { useState } from "react";
import { REASON_ETC } from "@/lib/reasons";

/**
 * 등록된 사유에서 고르는 칸. 「기타(직접 입력)」을 고르면 적는 칸이 나온다.
 * 목록에 없는 값(옛 자료의 자유 문장, 목록에서 뺀 사유)이 저장돼 있으면 기타로 열어 그 글을 보여 준다.
 */
export function ReasonPick(props: {
  name: string; textName: string; options: readonly string[]; value?: string; required?: boolean;
  label: string; textLabel: string; maxLength: number; onKind?: (etc: boolean) => void;
}) {
  const saved = (props.value ?? "").trim();
  const known = props.options.includes(saved);
  const [pick, setPick] = useState(known ? saved : saved ? REASON_ETC : "");
  const [typed, setTyped] = useState(known ? "" : saved);
  return (
    <>
      <label>{props.label}{props.required ? " *" : ""}
        <select name={props.name} value={pick} required={props.required} onChange={(e) => { setPick(e.target.value); props.onKind?.(e.target.value === REASON_ETC); }}>
          <option value="">고르기</option>
          {props.options.map((o) => <option key={o}>{o}</option>)}
          <option>{REASON_ETC}</option>
        </select>
      </label>
      {pick === REASON_ETC && (
        <label>{props.textLabel} *
          <input name={props.textName} value={typed} required maxLength={props.maxLength} onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
    </>
  );
}
