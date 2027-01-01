"use client";
import { useState } from "react";
import { GoneOption } from "./GoneOption";
import { REASON_ETC, REASON_MORE, reasonOf, type Reason } from "@/lib/reasons";
import { FieldName } from "./FieldName";

/**
 * 등록된 사유에서 고르는 칸. 「기타(직접 입력)」을 고르면 적는 칸이 나온다.
 * moreName: 어느 사유를 골라도 몇 마디 덧붙이는 칸(안 적어도 된다). 저장할 때 사유 뒤에 이어 한 줄이 된다(readReason)
 * 목록에 없는 값(옛 자료의 자유 문장, 목록에서 뺀 사유)이 저장돼 있으면 기타로 열어 그 글을 보여 준다.
 */
export function ReasonPick(props: {
  name: string; textName: string; options: readonly string[]; value?: string; required?: boolean;
  label: string; textLabel: string; maxLength: number; moreName?: string; onKind?: (etc: boolean) => void;
  /** 값을 바깥(다른 칸과 한 덩어리로 쥐는 부품)이 쥘 때 */
  held?: { v: Reason; set: (v: Reason) => void };
}) {
  const [mine, setMine] = useState(() => reasonOf(props.value ?? "", props.options));
  const { v: { pick, typed }, set } = props.held ?? { v: mine, set: setMine };
  return (
    <>
      <label><FieldName req={props.required}>{props.label}</FieldName>
        <select name={props.name} value={pick} required={props.required} onChange={(e) => { set({ pick: e.target.value, typed }); props.onKind?.(e.target.value === REASON_ETC); }}>
          <option value="">선택</option>
          <GoneOption value={pick} list={[...props.options, REASON_ETC]} name={pick} />
          {props.options.map((o) => <option key={o}>{o}</option>)}
          <option>{REASON_ETC}</option>
        </select>
      </label>
      {pick === REASON_ETC && (
        <label><FieldName req>{props.textLabel}</FieldName>
          <input name={props.textName} value={typed} required maxLength={props.maxLength} onChange={(e) => set({ pick, typed: e.target.value })} />
        </label>
      )}
      {props.moreName && <label>{REASON_MORE}<input name={props.moreName} maxLength={props.maxLength} /></label>}
    </>
  );
}
