"use client";
import { useState } from "react";

/**
 * 법인카드 사용 구분 (구버전 인트라넷과 같은 세 가지).
 * 「행사관련 사용내역」일 때만 행사·분류 칸(children)이 보이고 필수가 된다.
 * 일반관리비·접대비는 행사 없이 등록하므로 그 칸을 통째로 끈다(꺼진 칸은 전송·검사에서 빠진다).
 */
export const CARD_KINDS = [
  { value: "", label: "행사관련 사용내역" },
  { value: "야근식대(일반관리비)", label: "야근식대(일반관리비)" },
  { value: "접대비", label: "접대비" },
] as const;

export function CardKind({ defaultValue, fixed, children }: { defaultValue: string; fixed?: boolean; children: React.ReactNode }) {
  const [kind, setKind] = useState(defaultValue);
  const general = kind !== "";
  return (
    <>
      <label>구분 *
        {/* 수정할 때는 구분을 바꿀 수 없다(행사 실행가에 붙은 줄이 어긋나지 않게). 꺼진 칸은 전송되지 않으므로 값은 숨은 칸으로 보낸다 */}
        <select name={fixed ? undefined : "gubun"} value={kind} onChange={(e) => setKind(e.target.value)} disabled={fixed}>
          {CARD_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        {fixed && <input type="hidden" name="gubun" value={kind} />}
        {general && <small className="muted">행사 없이 등록됩니다. 프로젝트 실행가에는 들어가지 않습니다.</small>}
        {fixed && <small className="muted">구분은 수정에서 바꿀 수 없습니다. 바꾸려면 삭제하고 다시 등록해 주세요.</small>}
      </label>
      <fieldset className="wide form-grid event-only" disabled={general} hidden={general}>{children}</fieldset>
    </>
  );
}
